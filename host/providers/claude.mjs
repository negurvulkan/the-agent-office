// Claude Code provider adapter (~/.claude/projects/<project>/<session>.jsonl).

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import {
  buildSubagentReportEvent,
  buildSubagentSpawnEvents,
  buildToolResult,
  canonicalizeTool,
  HistoryAccumulator,
  makeContextMeasure,
  parseJsonlFile,
  tailJsonlFile,
  titleFromPrompt,
  walkJsonlFiles,
} from './base.mjs';
import { PROVIDERS, sessionUuid } from './registry.mjs';

const MAX_SESSIONS = 12;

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

    if (e?.type === 'user' && !e?.isMeta) {
      const txt = extractTextFromContent(e?.message?.content);
      if (txt && !txt.startsWith('<command-')) {
        if (!title) title = titleFromPrompt(txt, '');
        status = 'busy';
      }
    }

    if (e?.type === 'assistant') {
      if (e?.message?.model) model = String(e.message.model);
      const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
      const hasTools = blocks.some((b) => b?.type === 'tool_use');
      status = hasTools || e?.message?.stop_reason === null ? 'busy' : 'idle';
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

function resetClaudeMeta(state) {
  state.hasPromptTitle = false;
  state.hasSessionIdField = false;
  state.hasNativeSessionEntry = false;
  state.nativeStartedAt = 0;
  state.fallbackStart = 0;
  state.startedAt = 0;
  state.lastMetaTs = 0;
  state.resumeCwd = '';
  state.resumeId = null;
  state.title = '';
  state.root = '';
  state.model = '';
  state.status = 'idle';
  state.emittedModel = '';
  state.toolMap?.clear();
  state.activeSubagents?.clear();
  state.stepCounter = 0;
}

function applyClaudeMetaEntry(state, e, uuid) {
  const ts = Date.parse(e?.timestamp ?? '') || 0;
  if (ts > (state.lastMetaTs ?? 0)) state.lastMetaTs = ts;
  if (!state.root && typeof e?.cwd === 'string' && e.cwd.trim()) state.root = e.cwd.trim();

  if (e?.sessionId) {
    state.hasSessionIdField = true;
    if (uuid && sessionUuid(e.sessionId) === uuid) {
      state.hasNativeSessionEntry = true;
      if (!state.resumeCwd && typeof e.cwd === 'string' && e.cwd.trim()) state.resumeCwd = e.cwd.trim();
      if (!state.nativeStartedAt && ts) state.nativeStartedAt = ts;
    }
  } else if (!state.hasSessionIdField) {
    if (!state.fallbackStart && ts) state.fallbackStart = ts;
  }

  if (e?.type === 'user' && !e?.isMeta) {
    const txt = extractTextFromContent(e?.message?.content);
    if (txt && !txt.startsWith('<command-')) {
      if (!state.hasPromptTitle) {
        const t = titleFromPrompt(txt, '');
        if (t) {
          state.hasPromptTitle = true;
          state.title = t;
        }
      }
      state.status = 'busy';
    }
  }

  if (e?.type === 'assistant') {
    if (e?.message?.model) state.model = String(e.message.model);
    const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
    const hasTools = blocks.some((b) => b?.type === 'tool_use');
    state.status = hasTools || e?.message?.stop_reason === null ? 'busy' : 'idle';
  }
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
        const name = basename(f.path, '.jsonl').replace(/[^A-Za-z0-9_-]/g, '_');
        const rawId = sessionUuid(name) ?? name;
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
          byteOffset: 0,
          ino: null,
          mtimeMs: 0,
          size: 0,
          lastMetaTs: 0,
          hasPromptTitle: false,
          hasSessionIdField: false,
          hasNativeSessionEntry: false,
          nativeStartedAt: 0,
          fallbackStart: 0,
          resumeCwd: '',
          resumeId: null,
          emittedModel: '',
          toolMap: new Map(),
          activeSubagents: new Map(),
          stepCounter: 0,
        };
        this.sessions.set(item.id, state);
      }

      if (state.transcriptPath === item.transcriptPath && state.mtimeMs === item.mtimeMs && state.size === item.size) continue;
      if (state.transcriptPath !== item.transcriptPath) {
        state.byteOffset = 0;
        state.ino = null;
        resetClaudeMeta(state);
      }
      state.transcriptPath = item.transcriptPath;
      state.mtimeMs = item.mtimeMs;
      state.size = item.size;

      const { entries: newEntries, reset } = tailJsonlFile(item.transcriptPath, state);
      if (reset) resetClaudeMeta(state);
      if (!newEntries.length) continue;

      const uuid = sessionUuid(item.rawId);
      for (const entry of newEntries) applyClaudeMetaEntry(state, entry, uuid);
      state.resumeId = state.hasSessionIdField ? (state.hasNativeSessionEntry ? uuid : null) : uuid;
      state.startedAt = state.hasSessionIdField ? (state.nativeStartedAt || 0) : (state.fallbackStart || 0);
      if (state.resumeCwd) state.root = state.resumeCwd;
      if (!state.hasPromptTitle) state.title = state.root ? basename(state.root) : (item.rawId || 'Claude Code');
      state.lastTimestamp = state.lastMetaTs || item.mtimeMs;
      state.floor ??= assignFloor(item.id, 'claude', state.root, state.startedAt);

      if (isNew) {
        onSessionActive(state);
        continue;
      }

      const hookLive = now - (this.hookSeen.get(item.id) ?? 0) < 4000;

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
    state.activeSubagents ??= new Map();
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
          if (prev?.name === 'Agent') {
            const agentId = prev.agentId || `sub_${b.tool_use_id}`;
            state.activeSubagents.delete(b.tool_use_id);
            const bgMatch = /agentId:\s*([A-Za-z0-9_-]+)/i.exec(out);
            if (!err && prev.input?.run_in_background && bgMatch) {
              state.activeSubagents.set(bgMatch[1], agentId);
            } else {
              events.push(buildSubagentReportEvent({
                t: t + 1,
                agentId,
                status: err ? 'failed' : 'completed',
                text: err || out,
              }));
            }
          }
        }
      }
      const text = extractTextFromContent(entry?.message?.content);
      if (text && /<task-notification>/i.test(text)) {
        const taskId = /<task-id>\s*([^<\s]+)\s*<\/task-id>/i.exec(text)?.[1];
        const statusRaw = (/<status>\s*([^<\s]+)\s*<\/status>/i.exec(text)?.[1] || '').toLowerCase();
        const resultText = /<result>\s*([\s\S]*?)\s*<\/result>/i.exec(text)?.[1]
          || /<summary>\s*([\s\S]*?)\s*<\/summary>/i.exec(text)?.[1]
          || '';
        const trackedId = taskId && state.activeSubagents.get(taskId);
        if (trackedId) {
          state.activeSubagents.delete(taskId);
          const status = statusRaw === 'killed' || statusRaw === 'stopped' ? 'stopped' : statusRaw === 'failed' ? 'failed' : 'completed';
          events.push(buildSubagentReportEvent({ t, agentId: trackedId, status, text: resultText }));
        }
      }
      if (!hookLive && !entry?.isMeta) {
        if (text && !text.startsWith('<command-') && !text.startsWith('<task-notification>')) {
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

      if (content.length > 0) {
        if (!hookLive) {
          events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
        }
        content.forEach((b, idx) => {
          if (b?.type === 'thinking' && b.thinking) {
            if (!hookLive) {
              events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: idx, kind: 'thinking' } });
              blocks.push({ at: idx, kind: 'thinking', id: null, name: null, text: cut(b.thinking, 4000), input: null });
            }
          } else if (b?.type === 'tool_use') {
            const [name, input] = canonicalizeTool(b.name, b.input);
            const id = b.id || `${turnId}_${idx}`;
            const agentId = name === 'Agent' ? `sub_${id}` : undefined;
            state.toolMap.set(id, { name, input, ...(agentId && { agentId }) });
            if (name === 'Agent') state.activeSubagents.set(id, agentId);
            if (!hookLive) {
              events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: idx, id, name } });
              blocks.push({ at: idx, kind: 'tool', id, name, text: null, input: trim(input, 8000) });
              if (name === 'Agent') {
                events.push(...buildSubagentSpawnEvents({
                  t: t + 1,
                  toolUseId: id,
                  agentId,
                  name: input.name || 'Claude Helper',
                  description: input.description || 'Subagent',
                  prompt: input.prompt || '',
                  type: input.subagent_type || 'subagent',
                }));
              }
            }
          } else if (b?.type === 'text' && b.text) {
            textOut += (textOut ? '\n' : '') + b.text;
          }
        });
        if (!hookLive && blocks.length > 0) {
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: entry?.message?.stop_reason || 'end_turn', blocks },
          });
        }
      }

      const stopReason = entry?.message?.stop_reason;
      if (textOut.trim() && stopReason != null && stopReason !== 'tool_use') {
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
    const acc = new HistoryAccumulator(now);

    for (const e of entries) {
      const t = Date.parse(e?.timestamp ?? '') || now;
      if (e?.type === 'user' && !e?.isMeta) {
        const text = extractTextFromContent(e?.message?.content);
        if (text && !text.startsWith('<command-')) acc.addUser(text, t);
      } else if (e?.type === 'assistant') {
        const usage = e?.message?.usage;
        if (usage) {
          const total = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
          acc.setContext(makeContextMeasure(total));
        }
        const blocks = Array.isArray(e?.message?.content) ? e.message.content : [];
        let answer = '';
        for (const b of blocks) {
          if (b?.type === 'tool_use') {
            const [name, input] = canonicalizeTool(b.name, b.input);
            acc.addTool(name, input, null, t);
          } else if (b?.type === 'text' && b.text) {
            answer += (answer ? '\n' : '') + b.text;
          }
        }
        if (answer.trim()) acc.addAssistant(answer.trim(), t, 6000);
      }
    }

    return acc.toBundle({
      id: canonicalId,
      providerId: 'claude',
      floor: state.floor,
      title: state.title,
      root: state.root,
      model: state.model,
      status: state.status,
    });
  }
}
