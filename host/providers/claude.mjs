// Claude Code provider adapter (~/.claude/projects/<project>/<session>.jsonl).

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

function extractTextFromContent(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export function summarizeClaudeEntries(entries, fallbackName) {
  let title = '';
  let root = '';
  let model = '';
  let lastTimestamp = 0;
  let status = 'idle';

  for (const e of entries) {
    const ts = Date.parse(e?.timestamp ?? '') || 0;
    if (ts > lastTimestamp) lastTimestamp = ts;
    if (!root && typeof e?.cwd === 'string' && e.cwd.trim()) root = e.cwd.trim();

    if (e?.type === 'user' && !e?.isMeta && !title) {
      const txt = extractTextFromContent(e?.message?.content);
      if (txt && !txt.startsWith('<command-')) title = titleFromPrompt(txt, '');
    }

    if (e?.type === 'assistant') {
      if (e?.message?.model) model = String(e.message.model);
      const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
      const hasTools = blocks.some((b) => b?.type === 'tool_use');
      status = hasTools ? 'busy' : 'idle';
    }
  }

  return {
    title: title || (root ? basename(root) : fallbackName || 'Claude Code'),
    root,
    model,
    lastTimestamp,
    status,
  };
}

export class ClaudeProvider {
  constructor() {
    this.provider = PROVIDERS.claude;
    this.sessions = new Map();
    this.hookSeen = new Map();
  }

  markHookActive(canonicalId) {
    this.hookSeen.set(canonicalId, Date.now());
  }

  discover() {
    const dir = join(homedir(), '.claude', 'projects');
    if (!existsSync(dir)) return [];
    const files = walkJsonlFiles(dir, {
      maxDepth: 4,
      skipDir: (name) => name === 'subagents' || name === 'memory',
    });
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files
      .slice(0, MAX_SESSIONS)
      .map((f) => {
        const rawId = basename(f.path, '.jsonl').replace(/[^A-Za-z0-9_-]/g, '_');
        return {
          rawId,
          id: `cc_${rawId}`,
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
          provider: 'claude',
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

      const meta = summarizeClaudeEntries(entries, item.rawId);
      state.title = meta.title;
      if (meta.root) state.root = meta.root;
      if (meta.model) state.model = meta.model;
      state.lastTimestamp = meta.lastTimestamp || item.mtimeMs;
      state.status = meta.status;
      state.floor ??= assignFloor(item.id, 'claude', state.root);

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
    if (entry?.type === 'user') {
      const blocks = Array.isArray(entry?.message?.content) ? entry.message.content : [];
      for (const b of blocks) {
        if (b?.type === 'tool_result' && b.tool_use_id) {
          const prev = state.toolMap.get(b.tool_use_id);
          const err = b.is_error ? extractTextFromContent(b.content) || 'Tool error' : undefined;
          const out = typeof b.content === 'string' ? b.content : extractTextFromContent(b.content);
          events.push({
            t,
            e: 'tool.done',
            d: trim({
              id: b.tool_use_id,
              tool: prev?.name ?? 'tool',
              input: prev?.input ?? {},
              result: buildToolResult(prev?.name, prev?.input ?? {}, out),
              ...(err && { error: err }),
            }, 8000),
          });
        }
      }
      if (!hookLive && !entry?.isMeta) {
        const text = extractTextFromContent(entry?.message?.content);
        if (text && !text.startsWith('<command-')) {
          events.push({ t, e: 'prompt.submit', d: trim({ text, origin: { kind: 'composer' } }, 6000) });
        }
      }
      return;
    }

    if (entry?.type === 'assistant') {
      const model = entry?.message?.model ? String(entry.message.model) : '';
      if (model && model !== state.emittedModel) {
        state.emittedModel = model;
        events.push({ t, e: 'session.model', d: { model } });
      }
      const usage = entry?.message?.usage;
      if (usage) {
        const total = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
        const context = makeContextMeasure(total);
        if (context) events.push({ t, e: 'session.measure', d: { context } });
      }

      const content = Array.isArray(entry?.message?.content) ? entry.message.content : [];
      const turnId = `cc_${++state.stepCounter}`;
      const blocks = [];
      let textOut = '';

      if (!hookLive && content.length > 0) {
        events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
        content.forEach((b, idx) => {
          if (b?.type === 'thinking' && b.thinking) {
            events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: idx, kind: 'thinking' } });
            blocks.push({ at: idx, kind: 'thinking', id: null, name: null, text: cut(b.thinking, 4000), input: null });
          } else if (b?.type === 'tool_use') {
            const [name, input] = canonicalizeTool(b.name, b.input);
            const id = b.id || `${turnId}_${idx}`;
            state.toolMap.set(id, { name, input });
            events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: idx, id, name } });
            blocks.push({ at: idx, kind: 'tool', id, name, text: null, input: trim(input, 8000) });
            if (name === 'Agent') {
              events.push({ t: t + 1, e: 'agent.spawn', d: trim({ toolUseId: id, description: input.description || 'Subagent', name: input.name || 'Claude Helper' }) });
              events.push({ t: t + 2, e: 'agent.spawned', d: { toolUseId: id, agentId: `sub_${id}` } });
            }
          } else if (b?.type === 'text' && b.text) {
            textOut += (textOut ? '\n' : '') + b.text;
          }
        });
        if (blocks.length > 0) {
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: entry?.message?.stop_reason || 'end_turn', blocks },
          });
        }
      } else {
        textOut = extractTextFromContent(content);
      }

      if (textOut.trim() && entry?.message?.stop_reason !== 'tool_use') {
        events.push({
          t,
          e: 'turn.complete',
          d: trim({ reason: 'answer', answer: cut(textOut.trim(), 20000), files: [], made: [] }, 20000),
        });
        events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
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
      if (e?.type === 'user' && !e?.isMeta) {
        const text = extractTextFromContent(e?.message?.content);
        if (text && !text.startsWith('<command-')) {
          rows.push({ who: 'you', text: cut(text, 2000), ago: Math.max(0, (now - t) / 60000) });
        }
      } else if (e?.type === 'assistant') {
        const usage = e?.message?.usage;
        if (usage) {
          const total = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
          lastContext = makeContextMeasure(total) ?? lastContext;
        }
        const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
        let answer = '';
        for (const b of blocks) {
          if (b?.type === 'tool_use') {
            const [name, input] = canonicalizeTool(b.name, b.input);
            const result = buildToolResult(name, input);
            rows.push({ who: 'do', tool: name, input: trim(input, 800), result: trim(result, 800) });
            if (input.file_path && (name === 'Write' || name === 'Edit')) {
              files.set(input.file_path, { path: input.file_path, plus: 1, minus: 0, ...(name === 'Write' && { isNew: true }) });
              if (name === 'Write') made.set(input.file_path, { path: input.file_path, at: t });
            }
          } else if (b?.type === 'text' && b.text) {
            answer += (answer ? '\n' : '') + b.text;
          }
        }
        if (answer.trim()) {
          rows.push({ who: 'claude', text: cut(answer.trim(), 6000), ago: Math.max(0, (now - t) / 60000) });
        }
      }
    }

    return buildCanonicalHistoryBundle({
      id: canonicalId,
      providerId: 'claude',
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
