// OpenAI Codex CLI provider adapter (~/.codex/sessions/<date>/rollout-<id>.jsonl).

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
const CODEX_WRAPPER_RE = /^\s*<(environment_context|permissions instructions|collaboration_mode|skills_instructions|user_instructions|AGENTS\.md)\b/i;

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

function unescapeJsString(raw) {
  if (!raw) return '';
  try {
    return JSON.parse(`"${raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
  } catch {
    return raw.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
}

/**
 * Parse Codex CLI tool calls including `custom_tool_call` (`name: "exec"` with JS snippets
 * such as `tools.exec_command({cmd:"..."})` or `apply_patch`).
 */
export function parseCodexToolCall(rawName, rawArgsOrInput) {
  if (rawName === 'exec' && typeof rawArgsOrInput === 'string') {
    const src = rawArgsOrInput.trim();
    const cmdMatch = /exec_command\s*\(\s*\{[\s\S]*?cmd\s*:\s*(["'`])([\s\S]*?)\1/.exec(src);
    if (cmdMatch) {
      const cmd = cmdMatch[2].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim();
      return ['Bash', { command: cmd }];
    }
    const patchMatch = /apply_patch\s*\(\s*\{[\s\S]*?(?:file_path|path)\s*:\s*(["'`])([\s\S]*?)\1/.exec(src);
    if (patchMatch) {
      return ['Edit', { file_path: patchMatch[2] }];
    }
    const readMatch = /(?:read_file|view_file)\s*\(\s*\{[\s\S]*?(?:file_path|path|Path)\s*:\s*(["'`])([\s\S]*?)\1/.exec(src);
    if (readMatch) {
      return ['Read', { file_path: readMatch[2] }];
    }
    const singleLine = src.replace(/^text\(await\s+/, '').replace(/\)\s*;?\s*$/, '').replace(/\s+/g, ' ').trim();
    return ['Bash', { command: cut(singleLine, 140) }];
  }
  return canonicalizeTool(rawName, parseArgsJson(rawArgsOrInput));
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

function extractCleanUserPrompt(payload) {
  const txt = extractMessageText(payload);
  if (!txt || CODEX_WRAPPER_RE.test(txt)) return '';
  return txt;
}

function extractOutputText(output) {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) {
    return output
      .map((x) => (typeof x === 'string' ? x : x?.text ?? ''))
      .filter(Boolean)
      .join('\n');
  }
  return output ? JSON.stringify(output) : '';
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
      if (p.model) model = String(p.model);
      if (p.aiTitle || p.title) title = titleFromPrompt(p.aiTitle || p.title, title);
    }

    if (e?.type === 'turn_context') {
      const p = e.payload ?? e;
      if (p.cwd) root = String(p.cwd);
      if (p.model) model = String(p.model);
    }

    if (e?.type === 'token_usage_record') {
      const p = e.payload ?? e;
      if (p.model) model = String(p.model);
    }

    if (e?.type === 'event_msg') {
      const p = e.payload ?? e;
      if (p.type === 'task_started') {
        status = 'busy';
      } else if (p.type === 'user_message') {
        const txt = extractCleanUserPrompt(p);
        if (txt && !title) title = titleFromPrompt(txt, title);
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
      if (p.type === 'message' && p.role === 'user') {
        const txt = extractCleanUserPrompt(p);
        if (txt && !title) title = titleFromPrompt(txt, title);
        if (txt) status = 'busy';
      } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'reasoning') {
        status = 'busy';
      }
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

function resetCodexMeta(state) {
  state.hasExplicitTitle = false;
  state.startedAt = 0;
  state.lastMetaTs = 0;
  state.title = '';
  state.root = '';
  state.model = '';
  state.status = 'idle';
  state.emittedModel = '';
  state.toolMap?.clear();
  state.activeSubagents?.clear();
  state.agentIdAliases?.clear();
  state.stepCounter = 0;
  state.activeTurnId = '';
}

function applyCodexMetaEntry(state, e) {
  const ts = Date.parse(e?.timestamp ?? '') || 0;
  if (ts > (state.lastMetaTs ?? 0)) state.lastMetaTs = ts;

  if (e?.type === 'session_meta') {
    const p = e.payload ?? e;
    if (!state.startedAt && ts) state.startedAt = ts;
    if (p.cwd) state.root = String(p.cwd);
    if (p.model) state.model = String(p.model);
    if (p.aiTitle || p.title) {
      state.hasExplicitTitle = true;
      state.title = titleFromPrompt(p.aiTitle || p.title, state.title);
    }
    return;
  }

  if (e?.type === 'turn_context') {
    const p = e.payload ?? e;
    if (p.cwd) state.root = String(p.cwd);
    if (p.model) state.model = String(p.model);
    return;
  }

  if (e?.type === 'token_usage_record') {
    const p = e.payload ?? e;
    if (p.model) state.model = String(p.model);
    return;
  }

  if (e?.type === 'event_msg') {
    const p = e.payload ?? e;
    if (p.type === 'task_started') {
      state.status = 'busy';
    } else if (p.type === 'user_message') {
      const txt = extractCleanUserPrompt(p);
      if (txt && !state.hasExplicitTitle) {
        state.hasExplicitTitle = true;
        state.title = titleFromPrompt(txt, state.title);
      }
      state.status = 'busy';
    } else if (p.type === 'task_complete') {
      state.status = 'idle';
    } else if (p.type === 'exec_approval_request' || p.type === 'apply_patch_approval_request') {
      state.status = 'wait';
    } else if (p.type === 'turn_aborted') {
      state.status = 'stop';
    }
    return;
  }

  if (e?.type === 'response_item') {
    const p = e.payload ?? e;
    if (p.type === 'message' && p.role === 'user') {
      const txt = extractCleanUserPrompt(p);
      if (txt && !state.hasExplicitTitle) {
        state.hasExplicitTitle = true;
        state.title = titleFromPrompt(txt, state.title);
      }
      if (txt) state.status = 'busy';
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'reasoning') {
      state.status = 'busy';
    }
  }
}

export class CodexProvider {
  constructor() {
    this.provider = PROVIDERS.codex;
    this.sessions = new Map();
    this.transcriptIds = new Map();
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
    const transcriptIds = new Map();

    for (const item of discovered) {
      const previousId = this.transcriptIds.get(item.transcriptPath);
      const previous = this.sessions.get(previousId);
      if (previous && previous.transcriptPath === item.transcriptPath && previous.mtimeMs === item.mtimeMs && previous.size === item.size) {
        transcriptIds.set(item.transcriptPath, previousId);
        continue;
      }

      let state = previous && previous.transcriptPath === item.transcriptPath ? previous : null;
      let newEntries;
      let reset = false;
      let resumeId = state?.resumeId ?? null;
      let id = state?.id ?? item.id;

      if (state) {
        ({ entries: newEntries, reset } = tailJsonlFile(item.transcriptPath, state));
        if (reset) resetCodexMeta(state);
        if (!newEntries.length) {
          transcriptIds.set(item.transcriptPath, id);
          state.mtimeMs = item.mtimeMs;
          state.size = item.size;
          continue;
        }
      } else {
        const tailState = { byteOffset: 0, ino: null };
        ({ entries: newEntries, reset } = tailJsonlFile(item.transcriptPath, tailState));
        if (!newEntries.length) continue;
        const sessionMeta = newEntries.find((entry) => entry?.type === 'session_meta');
        resumeId = sessionUuid(sessionMeta?.payload?.id);
        id = resumeId ? `cx_${resumeId}` : item.id;
        state = this.sessions.get(id) ?? null;
        if (!state) {
          state = {
            id,
            rawId: resumeId ?? item.rawId,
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
            byteOffset: tailState.byteOffset,
            ino: tailState.ino,
            mtimeMs: 0,
            size: 0,
            lastMetaTs: 0,
            hasExplicitTitle: false,
            emittedModel: '',
            toolMap: new Map(),
            activeSubagents: new Map(),
            agentIdAliases: new Map(),
            stepCounter: 0,
            activeTurnId: '',
          };
          this.sessions.set(id, state);
        } else {
          state.byteOffset = tailState.byteOffset;
          state.ino = tailState.ino;
          resetCodexMeta(state);
        }
        state.isFreshState = true;
      }

      const isNew = !!state.isFreshState;
      delete state.isFreshState;
      transcriptIds.set(item.transcriptPath, id);
      state.mtimeMs = item.mtimeMs;
      state.size = item.size;
      state.transcriptPath = item.transcriptPath;
      if (resumeId) state.resumeId = resumeId;

      for (const entry of newEntries) applyCodexMetaEntry(state, entry);
      if (!state.hasExplicitTitle) state.title = state.root ? basename(state.root) : (state.rawId || 'Codex CLI');
      state.lastTimestamp = state.lastMetaTs || item.mtimeMs;
      state.floor ??= assignFloor(id, 'codex', state.root, state.startedAt);

      if (isNew) {
        onSessionActive(state);
        continue;
      }

      const hookLive = now - (this.hookSeen.get(id) ?? 0) < 4000;

      onSessionActive(state);
      const events = [];
      for (const entry of newEntries) {
        this.translateEntry(state, entry, events, hookLive);
      }
      if (events.length) onEvents(state, events);
    }
    this.transcriptIds = transcriptIds;
  }

  translateEntry(state, entry, events, hookLive) {
    const t = Date.parse(entry?.timestamp ?? '') || Date.now();
    const p = entry?.payload ?? entry;
    state.activeSubagents ??= new Map();
    state.agentIdAliases ??= new Map();

    if ((entry?.type === 'session_meta' || entry?.type === 'turn_context' || entry?.type === 'token_usage_record') && p.model && p.model !== state.emittedModel) {
      state.emittedModel = String(p.model);
      events.push({ t, e: 'session.model', d: { model: state.emittedModel } });
    }

    if (entry?.type === 'event_msg') {
      if (p.type === 'task_started') {
        state.activeTurnId = p.turn_id || `cx_${t}`;
        events.push({ t, e: 'session.state', d: { status: 'busy' } });
      } else if (p.type === 'user_message' && !hookLive) {
        const text = extractCleanUserPrompt(p);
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
        const filePath = p.type === 'apply_patch_approval_request'
          ? (p.file_path || (p.changes && typeof p.changes === 'object' ? Object.keys(p.changes)[0] : ''))
          : '';
        if (filePath) {
          events.push({ t, e: 'permission.ask', d: { id: p.call_id || `apr_${t}`, tool: 'Edit', input: { file_path: String(filePath) } } });
        } else {
          const cmd = Array.isArray(p.command) ? p.command.join(' ') : (p.command ?? p.reason ?? 'Approval required');
          events.push({ t, e: 'permission.ask', d: { id: p.call_id || `apr_${t}`, tool: 'Bash', input: { command: cut(String(cmd), 400) } } });
        }
      } else if (p.type === 'task_complete') {
        state.activeTurnId = '';
        if (!hookLive) {
          for (const aid of state.activeSubagents.keys()) {
            events.push(buildSubagentReportEvent({ t, agentId: aid, status: 'completed' }));
          }
          const answer = p.last_agent_message ? String(p.last_agent_message) : '';
          events.push({ t, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(answer, 20000), files: [], made: [] }, 20000) });
          events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
        }
        state.activeSubagents.clear();
      } else if (p.type === 'turn_aborted') {
        state.activeTurnId = '';
        for (const aid of state.activeSubagents.keys()) {
          events.push(buildSubagentReportEvent({ t, agentId: aid, status: 'stopped' }));
        }
        state.activeSubagents.clear();
        if (p.reason === 'error') {
          events.push({ t, e: 'turn.complete', d: trim({ reason: 'error', error: String(p.error || 'Turn aborted') }, 4000) });
        } else {
          events.push({ t, e: 'interrupt', d: { reason: String(p.reason || 'interrupted') } });
        }
        events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
      }
      return;
    }

    if (entry?.type === 'response_item') {
      if (p.type === 'message' && p.role === 'user') {
        if (hookLive) return;
        const text = extractCleanUserPrompt(p);
        if (text) {
          events.push({ t, e: 'prompt.submit', d: trim({ text, origin: { kind: 'composer' } }, 6000) });
          const turnId = `cx_${++state.stepCounter}`;
          events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
          events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'thinking' } });
        }
      } else if (p.type === 'reasoning') {
        if (hookLive) return;
        const summaryText = Array.isArray(p.summary) ? p.summary.map((s) => s?.text ?? '').filter(Boolean).join(' ') : '';
        const turnId = `cx_${++state.stepCounter}`;
        events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
        events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'thinking' } });
        if (summaryText) {
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'thinking', blocks: [{ at: 0, kind: 'thinking', id: null, name: null, text: cut(summaryText, 4000), input: null }] },
          });
        }
      } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        const [name, input] = parseCodexToolCall(p.name, p.arguments ?? p.input);
        const callId = p.call_id || `cx_${++state.stepCounter}`;
        const turnId = `cx_${++state.stepCounter}`;
        state.toolMap.set(callId, { name, rawName: p.name, input });
        if (!hookLive) {
          events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
          events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: 0, id: callId, name } });
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'tool_use', blocks: [{ at: 0, kind: 'tool', id: callId, name, text: null, input: trim(input, 8000) }] },
          });
        }
        if (name === 'Agent') {
          const agentId = `sub_${callId}`;
          state.activeSubagents.set(agentId, { toolUseId: callId });
          state.agentIdAliases.set(callId, agentId);
          if (!hookLive) {
            events.push(...buildSubagentSpawnEvents({
              t: t + 1,
              toolUseId: callId,
              agentId,
              name: input.name || input.agent_type || 'Codex Helper',
              description: input.description || input.agent_type || 'Subagent',
              prompt: input.prompt || input.message || '',
              type: input.agent_type || 'subagent',
            }));
          }
        } else if (p.name === 'send_input' && input?.id && !hookLive) {
          const aid = state.agentIdAliases.get(String(input.id));
          if (aid && state.activeSubagents.has(aid)) {
            events.push({ t: t + 1, e: 'step.open', d: { turnId: `cx_${++state.stepCounter}`, index: state.stepCounter, agentId: aid } });
            events.push({ t: t + 1, e: 'step.block', d: { turnId: `cx_${state.stepCounter}`, index: state.stepCounter, at: 0, kind: 'thinking', agentId: aid } });
          }
        }
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const callId = p.call_id || '';
        const prev = state.toolMap.get(callId);
        const output = extractOutputText(p.output);
        if (!hookLive) {
          events.push({
            t,
            e: 'tool.done',
            d: trim({ id: callId, tool: prev?.name ?? 'tool', input: prev?.input ?? {}, result: buildToolResult(prev?.name, prev?.input ?? {}, output) }, 8000),
          });
        }
        if (prev?.name === 'Agent') {
          const agentId = state.agentIdAliases.get(callId) || `sub_${callId}`;
          const parsed = parseArgsJson(output);
          if (parsed?.agent_id) {
            state.agentIdAliases.set(String(parsed.agent_id), agentId);
          } else if (state.activeSubagents.has(agentId)) {
            state.activeSubagents.delete(agentId);
            if (!hookLive) {
              events.push(buildSubagentReportEvent({
                t: t + 1,
                agentId,
                status: parsed?.error ? 'failed' : 'completed',
                text: parsed?.error || output,
              }));
            }
          }
        } else if (prev?.rawName === 'close_agent' && prev.input?.id) {
          const agentId = state.agentIdAliases.get(String(prev.input.id));
          if (agentId && state.activeSubagents.has(agentId)) {
            state.activeSubagents.delete(agentId);
            if (!hookLive) {
              events.push(buildSubagentReportEvent({ t: t + 1, agentId, status: 'stopped', text: output }));
            }
          }
        } else if (prev?.rawName === 'wait_agent' || prev?.rawName === 'wait') {
          const parsed = parseArgsJson(output);
          const statusMap = parsed?.status && typeof parsed.status === 'object' ? parsed.status : null;
          if (statusMap) {
            for (const [rawAgentId, st] of Object.entries(statusMap)) {
              const aid = state.agentIdAliases.get(rawAgentId);
              if (!aid || !state.activeSubagents.has(aid) || !st || typeof st !== 'object') continue;
              if ('completed' in st || 'errored' in st || 'shutdown' in st) {
                state.activeSubagents.delete(aid);
                if (!hookLive) {
                  events.push(buildSubagentReportEvent({
                    t: t + 1,
                    agentId: aid,
                    status: 'errored' in st ? 'failed' : 'shutdown' in st ? 'stopped' : 'completed',
                    text: String(st.completed ?? st.errored ?? st.shutdown ?? ''),
                  }));
                }
              }
            }
          }
        }
      } else if (p.type === 'message' && p.role === 'assistant' && !hookLive) {
        const text = extractMessageText(p);
        if (!text) return;
        if (p.phase === 'commentary') {
          const turnId = `cx_${++state.stepCounter}`;
          events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
          events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'text' } });
          events.push({
            t,
            e: 'step.close',
            d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'tool_use', blocks: [{ at: 0, kind: 'text', id: null, name: null, text: cut(text, 4000), input: null }] },
          });
        } else if (p.phase === 'final_answer' && !state.activeTurnId) {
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
    const acc = new HistoryAccumulator(now);

    for (const e of entries) {
      const t = Date.parse(e?.timestamp ?? '') || now;
      const p = e?.payload ?? e;

      if (e?.type === 'event_msg') {
        if (p.type === 'user_message') {
          acc.addUser(extractCleanUserPrompt(p), t);
        } else if (p.type === 'task_complete' && p.last_agent_message) {
          acc.addAssistant(String(p.last_agent_message), t, 6000);
        } else if (p.type === 'token_count' && p.info?.total_token_usage) {
          const used = p.info.total_token_usage.input_tokens ?? p.info.total_token_usage.total_tokens;
          acc.setContext(makeContextMeasure(used, p.info.model_context_window ?? 200_000));
        }
      } else if (e?.type === 'response_item') {
        if (p.type === 'message' && p.role === 'user') {
          acc.addUser(extractCleanUserPrompt(p), t);
        } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
          const [name, input] = parseCodexToolCall(p.name, p.arguments ?? p.input);
          acc.addTool(name, input, null, t);
        } else if (p.type === 'message' && p.role === 'assistant' && p.phase === 'commentary') {
          acc.addAssistant(extractMessageText(p), t, 4000);
        }
      }
    }

    return acc.toBundle({
      id: canonicalId,
      providerId: 'codex',
      floor: state.floor,
      title: state.title,
      root: state.root,
      model: state.model,
      status: state.status,
    });
  }
}
