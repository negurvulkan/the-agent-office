// OpenAI Codex CLI provider adapter (~/.codex/sessions/<date>/rollout-<id>.jsonl).

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import {
  buildCanonicalHistoryBundle,
  buildToolResult,
  canonicalizeTool,
  makeContextMeasure,
  parseJsonlFile,
  titleFromPrompt,
  walkJsonlFiles,
} from './base.mjs';
import { PROVIDERS } from './registry.mjs';

const MAX_SESSIONS = 25;

function parseArgsJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return { raw };
  }
}

function extractMessageText(payload) {
  if (typeof payload?.message === 'string') return payload.message.trim();
  if (typeof payload?.text === 'string') return payload.text.trim();
  const content = payload?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((c) => c?.text ?? c?.input_text ?? c?.output_text ?? '')
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

export function summarizeCodexEntries(entries, fallbackName) {
  let title = '';
  let root = '';
  let model = '';
  let lastTimestamp = 0;
  let status = 'idle';

  for (const e of entries) {
    const ts = Date.parse(e?.timestamp ?? '') || 0;
    if (ts > lastTimestamp) lastTimestamp = ts;

    if (e?.type === 'session_meta') {
      const p = e.payload ?? e;
      if (p.cwd) root = String(p.cwd);
      if (p.model || p.model_provider) model = String(p.model || p.model_provider);
      if (p.aiTitle || p.title) title = titleFromPrompt(p.aiTitle || p.title, title);
    }

    if (e?.type === 'turn_context') {
      const p = e.payload ?? e;
      if (p.cwd) root = String(p.cwd);
      if (p.model) model = String(p.model);
    }

    if (e?.type === 'event_msg') {
      const p = e.payload ?? e;
      if (p.type === 'user_message' && !title) {
        const txt = extractMessageText(p);
        if (txt) title = titleFromPrompt(txt, title);
        status = 'busy';
      } else if (p.type === 'task_complete') {
        status = 'idle';
      } else if (p.type === 'exec_approval_request' || p.type === 'apply_patch_approval_request') {
        status = 'wait';
      } else if (p.type === 'turn_aborted') {
        status = 'stop';
      }
    }

    if (e?.type === 'response_item') {
      const p = e.payload ?? e;
      if (p.type === 'function_call' || p.type === 'custom_tool_call') status = 'busy';
    }
  }

  return {
    title: title || (root ? basename(root) : fallbackName || 'Codex CLI'),
    root,
    model,
    lastTimestamp,
    status,
  };
}

export class CodexProvider {
  constructor() {
    this.provider = PROVIDERS.codex;
    this.sessions = new Map();
    this.hookSeen = new Map();
  }

  markHookActive(canonicalId) {
    this.hookSeen.set(canonicalId, Date.now());
  }

  discover() {
    const dir = join(homedir(), '.codex', 'sessions');
    if (!existsSync(dir)) return [];
    const files = walkJsonlFiles(dir, { maxDepth: 4 });
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files.slice(0, MAX_SESSIONS).map((f) => {
      const rawId = basename(f.path, '.jsonl').replace(/[^A-Za-z0-9_-]/g, '_');
      return {
        rawId,
        id: `cx_${rawId}`,
        transcriptPath: f.path,
        mtimeMs: f.mtimeMs,
        size: f.size,
      };
    });
  }

  scan({ onSessionActive, onEvents, assignFloor }) {
    const discovered = this.discover();
    const now = Date.now();

    for (const item of discovered) {
      let state = this.sessions.get(item.id);
      const isNew = !state;
      if (!state) {
        state = {
          id: item.id,
          rawId: item.rawId,
          provider: 'codex',
          providerLabel: this.provider.name,
          providerShort: this.provider.short,
          accent: this.provider.accent,
          layout: this.provider.layout,
          canReply: true,
          floor: null,
          transcriptPath: item.transcriptPath,
          root: '',
          title: '',
          model: '',
          lastTimestamp: item.mtimeMs,
          status: 'idle',
          processedIndex: -1,
          mtimeMs: 0,
          size: 0,
          emittedModel: '',
          toolMap: new Map(),
          stepCounter: 0,
        };
        this.sessions.set(item.id, state);
      }

      if (state.mtimeMs === item.mtimeMs && state.size === item.size) continue;
      state.mtimeMs = item.mtimeMs;
      state.size = item.size;

      const entries = parseJsonlFile(item.transcriptPath);
      if (!entries.length) continue;

      const meta = summarizeCodexEntries(entries, item.rawId);
      state.title = meta.title;
      if (meta.root) state.root = meta.root;
      if (meta.model) state.model = meta.model;
      state.lastTimestamp = meta.lastTimestamp || item.mtimeMs;
      state.status = meta.status;
      state.floor ??= assignFloor(item.id, 'codex', state.root);

      if (isNew) {
        state.processedIndex = entries.length - 1;
        onSessionActive(state);
        continue;
      }

      const hookLive = now - (this.hookSeen.get(item.id) ?? 0) < 4000;
      const newEntries = entries.slice(state.processedIndex + 1);
      if (!newEntries.length) continue;
      state.processedIndex = entries.length - 1;

      onSessionActive(state);
      const events = [];
      for (const entry of newEntries) {
        this.translateEntry(state, entry, events, hookLive);
      }
      if (events.length) onEvents(state, events);
    }
  }

  translateEntry(state, entry, events, hookLive) {
    const t = Date.parse(entry?.timestamp ?? '') || Date.now();
    const p = entry?.payload ?? entry;

    if ((entry?.type === 'session_meta' || entry?.type === 'turn_context') && p.model && p.model !== state.emittedModel) {
      state.emittedModel = String(p.model);
      events.push({ t, e: 'session.model', d: { model: state.emittedModel } });
      return;
    }

    if (entry?.type === 'event_msg') {
      if (p.type === 'user_message' && !hookLive) {
        const text = extractMessageText(p);
        if (text) events.push({ t, e: 'prompt.submit', d: trim({ text, origin: { kind: 'composer' } }, 6000) });
      } else if (p.type === 'token_count' && p.info?.total_token_usage) {
        const used = p.info.total_token_usage.input_tokens ?? p.info.total_token_usage.total_tokens;
        const limit = p.info.model_context_window ?? 200_000;
        const context = makeContextMeasure(used, limit);
        if (context) events.push({ t, e: 'session.measure', d: { context } });
      } else if (p.type === 'agent_reasoning' && !hookLive) {
        const text = extractMessageText(p);
        if (text) {
          const turnId = `cx_${++state.stepCounter}`;
          events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
          events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'thinking' } });
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'thinking', blocks: [{ at: 0, kind: 'thinking', id: null, name: null, text: cut(text, 4000), input: null }] },
          });
        }
      } else if (p.type === 'exec_approval_request' || p.type === 'apply_patch_approval_request') {
        const cmd = Array.isArray(p.command) ? p.command.join(' ') : (p.command ?? p.reason ?? 'Approval required');
        events.push({ t, e: 'permit', d: { id: p.call_id || `apr_${t}`, tool: 'Bash', what: cut(cmd, 200) } });
      } else if (p.type === 'task_complete' && !hookLive) {
        const answer = p.last_agent_message ? String(p.last_agent_message) : '';
        events.push({ t, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(answer, 20000), files: [], made: [] }, 20000) });
        events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
      } else if (p.type === 'turn_aborted') {
        events.push({ t, e: 'stop', d: { why: 'interrupt' } });
      }
      return;
    }

    if (entry?.type === 'response_item' && !hookLive) {
      if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        const rawArgs = parseArgsJson(p.arguments ?? p.input);
        const [name, input] = canonicalizeTool(p.name, rawArgs);
        const callId = p.call_id || `cx_${++state.stepCounter}`;
        const turnId = `cx_${++state.stepCounter}`;
        state.toolMap.set(callId, { name, input });
        events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
        events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: 0, id: callId, name } });
        events.push({
          t,
          e: 'step.close',
          d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'tool_use', blocks: [{ at: 0, kind: 'tool', id: callId, name, text: null, input: trim(input, 8000) }] },
        });
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const callId = p.call_id || '';
        const prev = state.toolMap.get(callId);
        const output = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '');
        events.push({
          t,
          e: 'tool.done',
          d: trim({ id: callId, tool: prev?.name ?? 'tool', input: prev?.input ?? {}, result: buildToolResult(prev?.name, prev?.input ?? {}, output) }, 8000),
        });
      } else if (p.type === 'message' && p.role === 'assistant') {
        const text = extractMessageText(p);
        if (text) {
          events.push({ t, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(text, 20000), files: [], made: [] }, 20000) });
        }
      }
    }
  }

  getHistoryRows(canonicalId) {
    const state = this.sessions.get(canonicalId);
    if (!state) return null;
    const entries = parseJsonlFile(state.transcriptPath);
    if (!entries.length) return null;

    const now = Date.now();
    const rows = [];
    const files = new Map();
    const made = new Map();
    let lastContext = null;

    for (const e of entries) {
      const t = Date.parse(e?.timestamp ?? '') || now;
      const p = e?.payload ?? e;

      if (e?.type === 'event_msg') {
        if (p.type === 'user_message') {
          const text = extractMessageText(p);
          if (text) rows.push({ who: 'you', text: cut(text, 2000), ago: Math.max(0, (now - t) / 60000) });
        } else if (p.type === 'agent_message' || p.type === 'task_complete') {
          const text = p.last_agent_message || extractMessageText(p);
          if (text) rows.push({ who: 'claude', text: cut(text, 6000), ago: Math.max(0, (now - t) / 60000) });
        } else if (p.type === 'token_count' && p.info?.total_token_usage) {
          const used = p.info.total_token_usage.input_tokens ?? p.info.total_token_usage.total_tokens;
          lastContext = makeContextMeasure(used, p.info.model_context_window ?? 200_000) ?? lastContext;
        }
      } else if (e?.type === 'response_item') {
        if (p.type === 'function_call' || p.type === 'custom_tool_call') {
          const [name, input] = canonicalizeTool(p.name, parseArgsJson(p.arguments ?? p.input));
          const result = buildToolResult(name, input);
          rows.push({ who: 'do', tool: name, input: trim(input, 800), result: trim(result, 800) });
          if (input.file_path && (name === 'Write' || name === 'Edit')) {
            files.set(input.file_path, { path: input.file_path, plus: 1, minus: 0, ...(name === 'Write' && { isNew: true }) });
            if (name === 'Write') made.set(input.file_path, { path: input.file_path, at: t });
          }
        } else if (p.type === 'message' && p.role === 'assistant') {
          const text = extractMessageText(p);
          if (text) rows.push({ who: 'claude', text: cut(text, 6000), ago: Math.max(0, (now - t) / 60000) });
        }
      }
    }

    return buildCanonicalHistoryBundle({
      id: canonicalId,
      providerId: 'codex',
      floor: state.floor,
      title: state.title,
      root: state.root,
      model: state.model,
      status: state.status,
      rows,
      files: [...files.values()],
      made: [...made.values()],
      context: lastContext,
    });
  }
}
