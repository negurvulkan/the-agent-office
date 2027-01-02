#!/usr/bin/env node
/**
 * Universal Hook Bridge for The Agent Office.
 * Supports Claude Code (`Stop`, `Notification`, `PermissionRequest`, `UserPromptSubmit`),
 * Codex CLI (`hooks.json` stdin or legacy `notify` argv JSON),
 * and Antigravity fallbacks.
 *
 * Usage:
 *   node hooks/provider-hook.mjs --provider claude
 *   node hooks/provider-hook.mjs --provider codex [json_arg]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cut, trim } from '../anti-office-plugin/lib/redact.mjs';
import { formatBoardDigest } from '../host/board.mjs';
import {
  buildSubagentReportEvent,
  buildSubagentSpawnEvents,
  canonicalizeTool,
  drainInboxFile,
  readLiveWorld,
} from '../host/providers/base.mjs';
import { normalizeSessionId } from '../host/providers/registry.mjs';

function readStdin(timeoutMs = 300) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let out = '';
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.pause();
      process.stdin.unref?.();
      resolve(out);
    };
    const timer = setTimeout(done, timeoutMs);
    timer.unref?.();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { out += c; });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}

function loadSubagentState(worldDir, canonicalId) {
  const safeId = canonicalId.replace(/[^A-Za-z0-9_-]/g, '');
  const file = join(worldDir, 'subagents', `hook_${safeId}.json`);
  try {
    if (!existsSync(file)) return { file, pending: [], aliases: {}, reported: {} };
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    const cutoff = Date.now() - 3_600_000;
    const pending = Array.isArray(parsed?.pending) ? parsed.pending.filter((p) => p?.ts > cutoff) : [];
    const aliases = parsed?.aliases && typeof parsed.aliases === 'object' ? { ...parsed.aliases } : {};
    const reported = {};
    for (const [k, ts] of Object.entries(parsed?.reported ?? {})) {
      if (Number(ts) > cutoff) reported[k] = ts;
    }
    return { file, pending, aliases, reported };
  } catch {
    return { file, pending: [], aliases: {}, reported: {} };
  }
}

function saveSubagentState(worldDir, state) {
  try {
    mkdirSync(join(worldDir, 'subagents'), { recursive: true });
    writeFileSync(
      state.file,
      JSON.stringify({ pending: state.pending, aliases: state.aliases, reported: state.reported }),
      'utf8',
    );
  } catch {
    // Non-fatal state write
  }
}

async function main() {
  const args = process.argv.slice(2);
  let providerHint = 'claude';
  const extraArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--provider' && args[i + 1]) providerHint = args[++i];
    else extraArgs.push(args[i]);
  }

  const live = readLiveWorld();
  if (!live) return;

  let rawInput = extraArgs[0]?.trim() || '';
  if (!rawInput) rawInput = (await readStdin()).trim();
  let payload = {};
  if (rawInput) {
    try { payload = JSON.parse(rawInput); } catch { payload = {}; }
  }

  const rawId = payload.session_id || payload.sessionId || payload.thread_id || payload.conversationId || 'default';
  const { id, provider } = normalizeSessionId(rawId, providerHint);
  const evName = String(payload.hook_event_name || payload.hookEventName || payload.event || payload.type || '');
  const now = Date.now();
  const events = [];

  if (evName === 'UserPromptSubmit' || evName === 'SessionStart') {
    const prompt = payload.prompt || payload.input || '';
    if (prompt) {
      events.push({ t: now, e: 'prompt.submit', d: trim({ text: String(prompt), origin: { kind: 'composer' } }, 6000) });
    } else {
      events.push({ t: now, e: 'session.state', d: { status: evName === 'SessionStart' ? 'idle' : 'busy' } });
    }
  } else if (evName === 'PermissionRequest') {
    const rawTool = payload.tool_name || payload.tool;
    const [tool, normInput] = rawTool
      ? canonicalizeTool(rawTool, payload.tool_input)
      : [cut(String(payload.message || 'Permission required'), 120), {}];
    if (tool === 'Bash' && !normInput.command && payload.message) {
      normInput.command = cut(String(payload.message), 200);
    }
    events.push({ t: now, e: 'permission.ask', d: trim({ id: `perm_${now}`, tool, input: normInput }, 4000) });
  } else if (evName === 'Notification') {
    const msg = payload.message || payload.title || 'Waiting for input';
    events.push({ t: now, e: 'ask.open', d: { id: `note_${now}`, questions: [{ question: cut(String(msg), 240), header: provider.name, options: [{ label: 'In Terminal prüfen', description: 'Im Client antworten' }] }] } });
  } else if (evName === 'SubagentStart') {
    const aid = String(payload.agent_id || payload.agentId || `sub_${now}`);
    const agentType = String(payload.agent_type || payload.agentType || 'subagent');
    const explicitTid = payload.tool_use_id ? String(payload.tool_use_id) : '';
    const subState = loadSubagentState(live.dir, id);
    let matchedIdx = explicitTid
      ? subState.pending.findIndex((p) => p.toolUseId === explicitTid)
      : subState.pending.findIndex((p) => p.type === agentType && now - p.ts < 30_000);
    if (matchedIdx < 0 && !explicitTid) {
      matchedIdx = subState.pending.findIndex((p) => now - p.ts < 30_000);
    }
    if (matchedIdx >= 0) {
      const [matched] = subState.pending.splice(matchedIdx, 1);
      subState.aliases[aid] = matched.agentId;
      saveSubagentState(live.dir, subState);
    } else {
      const toolUseId = explicitTid || aid;
      const agentId = `sub_${toolUseId}`;
      subState.aliases[aid] = agentId;
      saveSubagentState(live.dir, subState);
      events.push(...buildSubagentSpawnEvents({
        t: now,
        toolUseId,
        agentId,
        name: payload.name || agentType,
        description: agentType,
        type: agentType,
      }));
    }
  } else if (evName === 'SubagentStop') {
    const aid = String(payload.agent_id || payload.agentId || '');
    if (aid) {
      const subState = loadSubagentState(live.dir, id);
      const agentId = (payload.tool_use_id ? `sub_${payload.tool_use_id}` : '')
        || subState.aliases[aid]
        || `sub_${aid}`;
      delete subState.aliases[aid];
      if (!subState.reported[agentId]) {
        subState.reported[agentId] = now;
        saveSubagentState(live.dir, subState);
        const rawStatus = String(payload.status || payload.reason || '').toLowerCase();
        const status = rawStatus === 'stopped' || rawStatus === 'killed' || payload.interrupted
          ? 'stopped'
          : payload.error || rawStatus === 'failed' || rawStatus === 'error'
            ? 'failed'
            : 'completed';
        events.push(buildSubagentReportEvent({
          t: now,
          agentId,
          status,
          text: payload.error || payload.last_assistant_message || payload.summary || '',
        }));
      } else {
        saveSubagentState(live.dir, subState);
      }
    }
  } else if (evName === 'PreToolUse') {
    const [tool, input] = canonicalizeTool(payload.tool_name || payload.tool, payload.tool_input);
    const tid = String(payload.tool_use_id || `t_${now}`);
    if (tool === 'Agent') {
      const agentId = `sub_${tid}`;
      const agentType = String(input.subagent_type || input.agent_type || 'subagent');
      const subState = loadSubagentState(live.dir, id);
      subState.pending.push({ toolUseId: tid, agentId, type: agentType, ts: now });
      const explicitAid = payload.agent_id || payload.agentId;
      if (explicitAid) subState.aliases[String(explicitAid)] = agentId;
      saveSubagentState(live.dir, subState);
      events.push(...buildSubagentSpawnEvents({
        t: now,
        toolUseId: tid,
        agentId,
        name: input.name || `${provider.name} Helper`,
        description: input.description || 'Subagent',
        prompt: input.prompt || '',
        type: agentType,
      }));
    }
  } else if (evName === 'PostToolUse') {
    const [tool, input] = canonicalizeTool(payload.tool_name || payload.tool, payload.tool_input);
    const tid = String(payload.tool_use_id || '');
    if (tool === 'Agent' && tid) {
      const agentId = `sub_${tid}`;
      const subState = loadSubagentState(live.dir, id);
      subState.pending = subState.pending.filter((p) => p.toolUseId !== tid);
      const resp = typeof payload.tool_response === 'string'
        ? payload.tool_response
        : payload.tool_response?.content || '';
      const bgMatch = /agentId:\s*([A-Za-z0-9_-]+)/i.exec(String(resp));
      if (!payload.error && input?.run_in_background) {
        if (bgMatch?.[1]) subState.aliases[bgMatch[1]] = agentId;
        saveSubagentState(live.dir, subState);
      } else if (!subState.reported[agentId]) {
        subState.reported[agentId] = now;
        saveSubagentState(live.dir, subState);
        events.push(buildSubagentReportEvent({
          t: now,
          agentId,
          status: payload.error ? 'failed' : 'completed',
          text: payload.error || resp,
        }));
      } else {
        saveSubagentState(live.dir, subState);
      }
    }
  } else if (evName === 'Stop' || evName === 'agent-turn-complete') {
    const answer = payload.last_assistant_message || payload['last-assistant-message'] || '';
    if (answer) events.push({ t: now, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(String(answer), 20000), files: [], made: [] }, 20000) });
    events.push({ t: now + 1, e: 'session.state', d: { status: 'idle' } });
  }

  if (evName === 'UserPromptSubmit') {
    const messages = drainInboxFile(live.dir, id).filter((item) => item?.text);
    const repoCwd = payload.cwd || process.cwd();
    const digest = await fetch(
      `http://127.0.0.1:${live.port}/board/digest?s=${encodeURIComponent(id)}&p=${encodeURIComponent(provider.id)}&repo=${encodeURIComponent(repoCwd)}&mark=1`,
      {
        headers: { 'x-key': live.key },
        signal: AbortSignal.timeout(600),
      },
    ).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const boardText = formatBoardDigest(digest);

    const parts = [];
    if (messages.length > 0) {
      parts.push(...messages.map((item) => `User message from The Agent Office smartphone: ${item.text}`));
    }
    if (boardText) {
      parts.push(boardText);
    }

    if (parts.length > 0) {
      const output = JSON.stringify({
        hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: parts.join('\n\n') },
      });
      await new Promise((resolve, reject) => {
        process.stdout.write(output, (error) => error ? reject(error) : resolve());
      });
      for (const item of messages) {
        events.push({ t: Date.now(), e: 'mail.end', d: { id: item.id, state: 'in' } });
      }
    }
  }

  if (events.length === 0) return;

  const url = `http://127.0.0.1:${live.port}/rows?s=${encodeURIComponent(id)}&p=${encodeURIComponent(provider.id)}`;
  await fetch(url, {
    method: 'POST',
    headers: { 'x-key': live.key, 'content-type': 'text/plain; charset=utf-8' },
    body: events.map((ev) => JSON.stringify(ev)).join('\n') + '\n',
    signal: AbortSignal.timeout(1500),
  }).catch(() => {});
}

main().catch(() => {});
