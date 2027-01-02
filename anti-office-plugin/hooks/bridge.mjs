#!/usr/bin/env node
/**
 * Antigravity Hook Bridge for Anti-Office.
 *
 * Reads Antigravity lifecycle hook payloads from stdin (`SessionStart`,
 * `PreInvocation`, `PostInvocation`, `PostToolUse`, `Stop`), translates them
 * into Anti-Office NDJSON events, redacts secrets, and posts them to the
 * local Anti-Office window (`~/.anti-office-world/live.json`) if running.
 *
 * Always fails open with valid JSON on stdout so it never blocks Antigravity.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import {
  buildEditResult,
  buildHistoryBundle,
  cleanUserInput,
  extractUsage,
  formatModelName,
  normalizeToolArgs,
  parseTranscriptLines,
} from '../lib/antigravity-mapper.mjs';
import { cut, trim } from '../lib/redact.mjs';

const WORLD_DIRS = ['.agent-office-world', '.anti-office-world'].map((d) => join(homedir(), d));

function sessionUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : null;
}

function normalizeConvId(raw) {
  const clean = String(raw ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '');
  return sessionUuid(clean) ?? (clean || 'default');
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

function readLive() {
  for (const dir of WORLD_DIRS) {
    const file = join(dir, 'live.json');
    try {
      if (!existsSync(file)) continue;
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (!Number.isInteger(raw?.port) || typeof raw?.key !== 'string' || typeof raw?.reply !== 'string') {
        continue;
      }
      return { ...raw, dir };
    } catch {
      // Try next world directory
    }
  }
  return null;
}

function drainInbox(conversationId, worldDir = WORLD_DIRS[0]) {
  const safeId = normalizeConvId(conversationId);
  if (!safeId) return [];
  const inboxDir = join(worldDir, 'inbox');
  for (const candidate of [`ag_${safeId}`, safeId]) {
    const file = join(inboxDir, `${candidate}.jsonl`);
    if (!existsSync(file)) continue;
    const tmp = `${file}.take-${process.pid}`;
    try {
      renameSync(file, tmp);
      let raw = '';
      try {
        raw = readFileSync(tmp, 'utf8');
      } finally {
        try {
          unlinkSync(tmp);
        } catch {
          // Ignore cleanup failure
        }
      }
      return raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }
  return [];
}

async function postEvents(live, sessionId, events) {
  const body = events.map((ev) => JSON.stringify(ev)).join('\n') + '\n';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`http://127.0.0.1:${live.port}/rows?s=${encodeURIComponent(sessionId)}`, {
      method: 'POST',
      headers: {
        'x-key': live.key,
        'content-type': 'text/plain; charset=utf-8',
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const reply = await res.json().catch(() => null);
    if (!reply || reply.k !== live.reply) return null;
    return reply;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBoardDigest(live, sessionId, root) {
  if (!live || !root) return '';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 600);
  try {
    const res = await fetch(
      `http://127.0.0.1:${live.port}/board/digest?s=${encodeURIComponent(sessionId)}&p=antigravity&repo=${encodeURIComponent(root)}&mark=1`,
      { headers: { 'x-key': live.key }, signal: controller.signal },
    );
    if (!res.ok) return '';
    const digest = await res.json().catch(() => null);
    if (!digest?.posts?.length) return '';
    const lines = digest.posts.slice(-5).map((p) => {
      const a = p.author ?? {};
      const who = [
        a.floor ? `${a.floor}. OG` : '',
        p.sourceRepoName && digest.projectId ? p.sourceRepoName : '',
        a.officeName || a.agentName || a.providerLabel || '',
      ].filter(Boolean).join(' · ') || 'Office';
      const target = p.targetFloor ? ` -> @${p.targetFloor}. OG` : '';
      const text = p.title && p.title !== p.body ? `${p.title}: ${p.body}` : p.body;
      return `- #${p.id} [${p.type}${target} | ${who}]: ${cut(text, 240)}`;
    });
    const boardTitle = digest.projectName || digest.repoName;
    return `[Shared Repo Bulletin Board (${boardTitle}) — ${digest.count} new update(s), ${digest.openCount} open]:\n${lines.join('\n')}`;
  } catch {
    return '';
  } finally {
    clearTimeout(timeout);
  }
}

function readTranscriptEntries(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  try {
    return parseTranscriptLines(readFileSync(transcriptPath, 'utf8'));
  } catch {
    return [];
  }
}

function drainSubagents(convId, worldDir = WORLD_DIRS[0]) {
  const file = join(worldDir, 'subagents', `${convId}.json`);
  if (!existsSync(file)) return [];
  try {
    const list = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, '[]', 'utf8');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function recordSubagents(ids, convId, worldDir = WORLD_DIRS[0]) {
  if (!ids.length) return;
  const dir = join(worldDir, 'subagents');
  const file = join(dir, `${convId}.json`);
  try {
    mkdirSync(dir, { recursive: true });
    let existing = [];
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) existing = parsed;
    }
    const merged = [...new Set([...existing, ...ids])];
    writeFileSync(file, JSON.stringify(merged), 'utf8');
  } catch {
    // Non-fatal state write
  }
}

function buildHookEvents(payload, liveDir = WORLD_DIRS[0]) {
  const now = Date.now();
  const eventName = payload?.hookEventName ?? '';
  const convId = normalizeConvId(payload?.conversationId);
  const root = Array.isArray(payload?.workspacePaths) && payload.workspacePaths[0] ? payload.workspacePaths[0] : payload?.cwd ?? '';
  const events = [];

  const model = formatModelName(payload?.modelName);
  if (model) {
    events.push({ t: now, e: 'session.model', d: { model } });
  }

  if (eventName === 'SessionStart') {
    const title = cleanUserInput(payload?.lastUserInput ?? '').slice(0, 60) || (root ? basename(root) : 'Antigravity');
    events.push({ t: now, e: 'session.title', d: { title } });
    events.push({ t: now, e: 'session.state', d: { status: 'idle' } });
    return events;
  }

  if (eventName === 'PreInvocation') {
    const inv = Number(payload?.invocationNum ?? 0);
    if (inv === 0 && payload?.lastUserInput) {
      const text = cleanUserInput(payload.lastUserInput);
      if (text) {
        events.push({
          t: now,
          e: 'prompt.submit',
          d: trim({ text, origin: { kind: 'composer' } }, 6000),
        });
      }
    }
    const turnId = `inv_${inv}`;
    events.push({ t: now, e: 'session.state', d: { status: 'busy' } });
    events.push({ t: now, e: 'step.open', d: { turnId, index: inv, agentId: null } });
    events.push({ t: now, e: 'step.block', d: { turnId, index: inv, at: 0, kind: 'thinking' } });
    return events;
  }

  if (eventName === 'PostToolUse') {
    const tc = payload?.toolCall ?? {};
    const stepIdx = Number(payload?.stepIdx ?? 0);
    const id = tc.id || `tc_${stepIdx}_${now}`;
    const rawName = tc.name || 'tool';
    const rawArgs = tc.args && typeof tc.args === 'object' ? tc.args : {};
    const normArgs = normalizeToolArgs(rawName, rawArgs);
    const mappedTool =
      rawName === 'update_steps'
        ? 'TodoWrite'
        : rawName === 'ask_question'
          ? 'AskUserQuestion'
          : rawName === 'invoke_subagent' || rawName === 'swarm'
            ? 'Agent'
            : rawName;

    const turnId = `step_${stepIdx}`;
    events.push({ t: now, e: 'step.open', d: { turnId, index: stepIdx, agentId: null } });
    events.push({ t: now, e: 'step.tool', d: { turnId, index: stepIdx, at: 1, id, name: mappedTool } });
    events.push({
      t: now,
      e: 'step.close',
      d: {
        turnId,
        index: stepIdx,
        agentId: null,
        stopReason: 'tool_use',
        usage: null,
        blocks: [{ at: 1, kind: 'tool', id, name: mappedTool, text: null, input: trim(normArgs, 8000) }],
      },
    });

    if (payload?.error) {
      events.push({
        t: now + 1,
        e: 'tool.failed',
        d: trim({ id, tool: mappedTool, input: normArgs, error: payload.error }, 8000),
      });
    } else {
      const result = buildEditResult(rawName, rawArgs);
      events.push({
        t: now + 1,
        e: 'tool.done',
        d: trim({ id, tool: mappedTool, input: normArgs, result }, 8000),
      });
      if (rawName === 'invoke_subagent' || rawName === 'swarm') {
        const count = rawName === 'swarm' && Array.isArray(rawArgs.tasks)
          ? Math.min(6, rawArgs.tasks.length)
          : rawName === 'swarm' && Number(rawArgs.n) > 1
            ? Math.min(6, Math.round(Number(rawArgs.n)))
            : 1;
        const spawnedIds = [];
        for (let wi = 0; wi < count; wi++) {
          const wid = count > 1 ? `${id}_${wi + 1}` : id;
          const agentId = `sub_${wid}`;
          const sliceLabel = Array.isArray(rawArgs.tasks) ? String(rawArgs.tasks[wi] ?? '') : count > 1 ? `#${wi + 1}` : '';
          const baseName = normArgs.name || normArgs.description || 'Helper';
          events.push({
            t: now + 1,
            e: 'agent.spawn',
            d: trim({
              toolUseId: wid,
              description: sliceLabel || normArgs.description || 'Subagent',
              prompt: cut(normArgs.prompt || '', 300),
              type: rawArgs.TypeName || 'subagent',
              name: sliceLabel ? `${baseName} (${sliceLabel})` : baseName,
            }),
          });
          events.push({
            t: now + 2,
            e: 'agent.spawned',
            d: { toolUseId: wid, agentId },
          });
          spawnedIds.push(agentId);
        }
        recordSubagents(spawnedIds, convId, liveDir);
      }
      if (rawName === 'ask_question') {
        events.push({ t: now + 2, e: 'ask.shut', d: { id, by: 'client', answers: {} } });
      }
    }
    return events;
  }

  if (eventName === 'PostInvocation') {
    const entries = readTranscriptEntries(payload?.transcriptPath);
    const lastPlanner = [...entries].reverse().find((e) => e?.type === 'PLANNER_RESPONSE');
    if (lastPlanner) {
      const plannerModel = formatModelName(lastPlanner.model);
      if (plannerModel) {
        events.push({ t: now, e: 'session.model', d: { model: plannerModel } });
      }
      const usage = extractUsage(lastPlanner);
      if (usage) {
        events.push({ t: now, e: 'session.measure', d: { context: usage.context } });
      }
      if (typeof lastPlanner.thinking === 'string' && lastPlanner.thinking.trim()) {
        events.push({
          t: now,
          e: 'step.close',
          d: {
            turnId: `inv_${payload?.invocationNum ?? 0}`,
            index: Number(payload?.invocationNum ?? 0),
            agentId: null,
            stopReason: 'end_turn',
            usage: usage?.usage ?? null,
            blocks: [{ at: 0, kind: 'thinking', id: null, name: null, text: cut(lastPlanner.thinking.trim(), 4000), input: null }],
          },
        });
      }
    }
    return events;
  }

  if (eventName === 'Stop') {
    const reason = payload?.terminationReason ?? 'NO_TOOL_CALL';
    const entries = readTranscriptEntries(payload?.transcriptPath);
    const lastPlanner = [...entries].reverse().find((e) => e?.type === 'PLANNER_RESPONSE');
    const answer = typeof lastPlanner?.content === 'string' ? lastPlanner.content.trim() : '';

    const openSubagents = drainSubagents(convId, liveDir);
    const reportStatus = reason === 'USER_CANCELED' ? 'stopped' : reason === 'ERROR' ? 'failed' : 'completed';
    for (const agentId of openSubagents) {
      events.push({
        t: now,
        e: 'agent.report',
        d: trim({ agentId, status: reportStatus, text: cut(answer || payload?.error || '', 600) }),
      });
    }

    if (reason === 'USER_CANCELED') {
      events.push({ t: now, e: 'interrupt', d: { reason: 'user_canceled' } });
    } else if (reason === 'ERROR') {
      events.push({
        t: now,
        e: 'turn.complete',
        d: trim({ reason: 'error', error: payload?.error ?? 'Error' }, 4000),
      });
    } else if (reason === 'MAX_INVOCATIONS' || reason === 'MAX_TOKEN_BUDGET_EXCEEDED') {
      events.push({ t: now, e: 'turn.complete', d: { reason: 'max_turns' } });
    } else {
      events.push({
        t: now,
        e: 'turn.complete',
        d: trim({ reason: 'answer', answer: cut(answer, 20000), files: [], made: [] }, 20000),
      });
    }
    events.push({ t: now + 1, e: 'session.state', d: { status: 'idle' } });
    return events;
  }

  return events;
}

async function main() {
  const rawInput = await readStdin();
  let payload = {};
  try {
    payload = rawInput ? JSON.parse(rawInput) : {};
  } catch {
    process.stdout.write('{}');
    return;
  }

  const eventName = payload?.hookEventName ?? '';
  const convId = normalizeConvId(payload?.conversationId);
  const live = readLive();

  if (live) {
    const events = buildHookEvents(payload, live.dir);
    if (events.length > 0) {
      const reply = await postEvents(live, convId, events);
      if (reply?.again) {
        const entries = readTranscriptEntries(payload?.transcriptPath);
        const root =
          (Array.isArray(payload?.workspacePaths) && payload.workspacePaths[0]) || payload?.cwd || '';
        const history = buildHistoryBundle(convId, entries, { root });
        await postEvents(live, convId, history);
      }
    }
  }

  // Handle queued messages sent from the 3D office window if any exist in inbox
  let stdoutObj = {};
  if (eventName === 'Stop' && !payload?.continuationActive && payload?.terminationReason === 'NO_TOOL_CALL') {
    const msgs = drainInbox(convId, live?.dir).filter((m) => m.kind === 'say' && m.text);
    if (msgs.length > 0) {
      const combined = msgs.map((m) => m.text).join('\n\n');
      stdoutObj = { decision: 'continue', reason: `User message from Anti-Office:\n${combined}` };
    }
  } else if (eventName === 'PreInvocation' && Number(payload?.invocationNum ?? 0) === 0) {
    const msgs = drainInbox(convId, live?.dir).filter((m) => m.kind === 'say' && m.text);
    const root =
      (Array.isArray(payload?.workspacePaths) && payload.workspacePaths[0]) || payload?.cwd || '';
    const boardDigest = live ? await fetchBoardDigest(live, `ag_${convId}`, root) : '';
    const injectSteps = msgs.map((m) => ({ userMessage: m.text }));
    if (boardDigest) injectSteps.push({ userMessage: boardDigest });
    if (injectSteps.length > 0) {
      stdoutObj = { injectSteps };
    }
  }

  process.stdout.write(JSON.stringify(stdoutObj));
}

main().catch(() => {
  process.stdout.write('{}');
});
