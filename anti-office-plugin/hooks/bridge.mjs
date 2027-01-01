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

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  const safeId = String(conversationId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeId) return [];
  const inboxDir = join(worldDir, 'inbox');
  for (const candidate of [`ag_${safeId}`, safeId]) {
    const file = join(inboxDir, `${candidate}.jsonl`);
    if (!existsSync(file)) continue;
    const tmp = `${file}.take-${process.pid}`;
    try {
      renameSync(file, tmp);
      const raw = readFileSync(tmp, 'utf8');
      writeFileSync(tmp, '', 'utf8');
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

function readTranscriptEntries(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  try {
    return parseTranscriptLines(readFileSync(transcriptPath, 'utf8'));
  } catch {
    return [];
  }
}

function buildHookEvents(payload) {
  const now = Date.now();
  const eventName = payload?.hookEventName ?? '';
  const convId = payload?.conversationId || 'default';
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
        const agentId = `sub_${id}`;
        events.push({
          t: now + 1,
          e: 'agent.spawn',
          d: trim({
            toolUseId: id,
            description: normArgs.description || normArgs.name || 'Subagent',
            prompt: cut(normArgs.prompt || '', 300),
            type: rawArgs.TypeName || 'subagent',
            name: normArgs.name || normArgs.description || 'Helper',
          }),
        });
        events.push({
          t: now + 2,
          e: 'agent.spawned',
          d: { toolUseId: id, agentId },
        });
      }
      if (rawName === 'ask_question') {
        events.push({ t: now + 2, e: 'ask.shut', d: { id, by: 'client', answers: {} } });
      }
    }

    events.push({
      t: now + 2,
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
  const convId = String(payload?.conversationId ?? '').replace(/[^A-Za-z0-9_-]/g, '') || 'default';
  const live = readLive();

  if (live) {
    const events = buildHookEvents(payload);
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
    const msgs = drainInbox(convId).filter((m) => m.kind === 'say' && m.text);
    if (msgs.length > 0) {
      const combined = msgs.map((m) => m.text).join('\n\n');
      stdoutObj = { decision: 'continue', reason: `User message from Anti-Office:\n${combined}` };
    }
  } else if (eventName === 'PreInvocation' && Number(payload?.invocationNum ?? 0) === 0) {
    const msgs = drainInbox(convId).filter((m) => m.kind === 'say' && m.text);
    if (msgs.length > 0) {
      stdoutObj = {
        injectSteps: msgs.map((m) => ({
          userMessage: m.text,
        })),
      };
    }
  }

  process.stdout.write(JSON.stringify(stdoutObj));
}

main().catch(() => {
  process.stdout.write('{}');
});
