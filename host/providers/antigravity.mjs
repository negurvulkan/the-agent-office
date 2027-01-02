// Antigravity provider adapter (~/.gemini/{antigravity,antigravity-ide,antigravity-cli}/brain/<id>/transcript.jsonl).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  buildEditResult,
  buildHistoryBundle,
  cleanUserInput,
  extractUsage,
  formatModelName,
  normalizeArgsObject,
  normalizeToolArgs,
  parseTranscriptLines,
} from '../../anti-office-plugin/lib/antigravity-mapper.mjs';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import { buildSubagentReportEvent, buildSubagentSpawnEvents, tailJsonlFile } from './base.mjs';
import { PROVIDERS, sessionUuid } from './registry.mjs';

const GEMINI_PRODUCTS = ['antigravity', 'antigravity-ide', 'antigravity-cli'];
const MAX_SESSIONS = 12;

function inferProjectRoot(filePath) {
  if (!filePath || typeof filePath !== 'string' || !filePath.startsWith('/')) return '';
  if (filePath.includes('/.gemini/') || filePath.startsWith('/tmp/')) return '';
  let cur = dirname(filePath);
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(cur, '.git')) || existsSync(join(cur, 'package.json'))) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return '';
}

function resetAntigravityMeta(state) {
  state.hasPromptTitle = false;
  state.startedAt = 0;
  state.lastMetaTs = 0;
  state.title = '';
  state.root = '';
  state.model = '';
  state.status = 'idle';
  state.emittedModel = '';
  state.activeSubagents?.clear();
}

function applyAntigravityMetaEntry(state, entry) {
  const ts = Date.parse(entry?.created_at ?? '') || 0;
  if (ts && !state.startedAt) state.startedAt = ts;
  if (ts > (state.lastMetaTs ?? 0)) state.lastMetaTs = ts;

  if (entry?.type === 'USER_INPUT') {
    if (!state.hasPromptTitle) {
      const cleaned = cleanUserInput(entry.content);
      if (cleaned) {
        state.hasPromptTitle = true;
        state.title = cleaned.replace(/\s+/g, ' ').slice(0, 60);
      }
    }
    if (!state.root) {
      const m = /Active Workspaces:\s*\n-\s*(\/[^\n]+)/.exec(String(entry.content ?? ''));
      if (m) state.root = m[1].trim();
    }
    return;
  }

  if (entry?.type === 'PLANNER_RESPONSE') {
    if (entry.model) state.model = formatModelName(entry.model) || state.model;
    if (!state.root && Array.isArray(entry.tool_calls)) {
      for (const tc of entry.tool_calls) {
        const args = normalizeArgsObject(tc?.args);
        const candidate = args.Path ?? args.AbsolutePath ?? args.TargetFile ?? args.DirectoryPath ?? args.SearchDirectory ?? args.Cwd;
        const inferred = inferProjectRoot(candidate);
        if (inferred) {
          state.root = inferred;
          break;
        }
      }
    }
    if (Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0) state.status = 'busy';
    else if (entry.status === 'DONE') state.status = 'idle';
  }
}

export class AntigravityProvider {
  constructor() {
    this.provider = PROVIDERS.antigravity;
    this.sessions = new Map(); // canonicalId -> state
    this.hookSeen = new Map();
  }

  markHookActive(canonicalId) {
    this.hookSeen.set(canonicalId, Date.now());
  }

  discover() {
    const geminiDir = join(homedir(), '.gemini');
    const found = [];
    for (const product of GEMINI_PRODUCTS) {
      const brainDir = join(geminiDir, product, 'brain');
      let entries;
      try {
        entries = readdirSync(brainDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        const transcriptPath = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const st = statSync(transcriptPath);
          const rawId = sessionUuid(ent.name) ?? ent.name;
          found.push({
            rawId,
            id: `ag_${rawId}`,
            product,
            transcriptPath,
            mtimeMs: st.mtimeMs,
            size: st.size,
          });
        } catch {
          // Ignore unreadable or missing transcript
        }
      }
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const newest = new Map();
    for (const item of found) {
      if (!newest.has(item.id)) newest.set(item.id, item);
    }
    return [...newest.values()].slice(0, MAX_SESSIONS);
  }

  getResumeTarget(session) {
    const id = sessionUuid(session.rawId);
    if (!id || session.product !== 'antigravity-cli' || !session.transcriptPath) return null;
    try {
      const entries = parseTranscriptLines(readFileSync(session.transcriptPath, 'utf8'));
      for (const entry of entries) {
        if (typeof entry?.cwd === 'string' && isAbsolute(entry.cwd)) return { id, cwd: entry.cwd };
        const workspaces = entry?.workspacePaths;
        if (Array.isArray(workspaces) && workspaces.length === 1 && typeof workspaces[0] === 'string' && isAbsolute(workspaces[0])) {
          return { id, cwd: workspaces[0] };
        }
      }
      // The CLI's exact workspace mapping is preferable to a path inferred from tool arguments.
      const productDir = resolve(session.transcriptPath, '../../../../..');
      const cache = JSON.parse(readFileSync(join(productDir, 'cache', 'last_conversations.json'), 'utf8'));
      const workspaces = Object.entries(cache).filter(([cwd, value]) => isAbsolute(cwd) && sessionUuid(value) === id);
      return workspaces.length === 1 ? { id, cwd: workspaces[0][0] } : null;
    } catch {
      return null;
    }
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
          provider: 'antigravity',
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
          emittedModel: '',
          activeSubagents: new Map(),
        };
        this.sessions.set(item.id, state);
      }

      if (state.transcriptPath === item.transcriptPath && state.mtimeMs === item.mtimeMs && state.size === item.size) continue;
      if (state.transcriptPath !== item.transcriptPath) {
        state.byteOffset = 0;
        state.ino = null;
        resetAntigravityMeta(state);
      }
      state.mtimeMs = item.mtimeMs;
      state.size = item.size;
      state.transcriptPath = item.transcriptPath;
      state.product = item.product;

      const { entries: newEntries, reset } = tailJsonlFile(item.transcriptPath, state);
      if (reset) resetAntigravityMeta(state);
      if (!newEntries.length) continue;

      for (const entry of newEntries) applyAntigravityMetaEntry(state, entry);
      if (!state.hasPromptTitle) state.title = state.root ? basename(state.root) : 'Antigravity Session';
      state.lastTimestamp = state.lastMetaTs || item.mtimeMs;
      state.floor ??= assignFloor(item.id, 'antigravity', state.root, state.startedAt);

      if (isNew) {
        onSessionActive(state);
        continue;
      }

      const hookAt = this.hookSeen.get(item.id) ?? 0;
      const hookLive = now - hookAt < 4000;

      onSessionActive(state);
      const events = [];
      for (const entry of newEntries) {
        this.translateEntry(state, entry, events, hookLive);
      }
      if (events.length) onEvents(state, events);
    }
  }

  translateEntry(state, entry, events, hookLive) {
    const t = Date.parse(entry?.created_at ?? '') || Date.now();
    const stepIdx = entry?.step_index ?? 0;
    state.activeSubagents ??= new Map();

    if (entry?.type === 'USER_INPUT') {
      if (hookLive) return;
      const text = cleanUserInput(entry.content);
      if (text) {
        events.push({
          t,
          e: 'prompt.submit',
          d: trim({ text, origin: { kind: 'composer' } }, 6000),
        });
      }
      return;
    }

    if (entry?.type === 'PLANNER_RESPONSE') {
      const nextModel = formatModelName(entry.model);
      if (nextModel && nextModel !== state.emittedModel) {
        state.emittedModel = nextModel;
        events.push({ t, e: 'session.model', d: { model: nextModel } });
      }
      const usage = extractUsage(entry);
      if (usage) events.push({ t, e: 'session.measure', d: { context: usage.context } });

      const turnId = `t_${stepIdx}`;
      const blocks = [];
      if (typeof entry.thinking === 'string' && entry.thinking.trim() && !hookLive) {
        events.push({ t, e: 'step.open', d: { turnId, index: stepIdx, agentId: null } });
        events.push({ t, e: 'step.block', d: { turnId, index: stepIdx, at: 0, kind: 'thinking' } });
        blocks.push({ at: 0, kind: 'thinking', id: null, name: null, text: cut(entry.thinking.trim(), 4000), input: null });
      }

      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      if (calls.length > 0 && !hookLive) {
        if (blocks.length === 0) events.push({ t, e: 'step.open', d: { turnId, index: stepIdx, agentId: null } });
        calls.forEach((tc, idx) => {
          const at = idx + 1;
          const id = `${state.id}_${stepIdx}_${idx}`;
          const name = tc?.name ?? 'tool';
          const rawArgs = normalizeArgsObject(tc?.args);
          const normArgs = normalizeToolArgs(name, rawArgs);
          const mappedName =
            name === 'update_steps'
              ? 'TodoWrite'
              : name === 'ask_question'
                ? 'AskUserQuestion'
                : name === 'invoke_subagent' || name === 'swarm'
                  ? 'Agent'
                  : name;

          events.push({ t, e: 'step.tool', d: { turnId, index: stepIdx, at, id, name: mappedName } });
          blocks.push({ at, kind: 'tool', id, name: mappedName, text: null, input: trim(normArgs, 8000) });

          const patchRes = buildEditResult(name, rawArgs);
          events.push({ t: t + 1, e: 'tool.done', d: trim({ id, tool: mappedName, input: normArgs, result: patchRes }, 8000) });
          if (name === 'invoke_subagent' || name === 'swarm') {
            const count = name === 'swarm' && Array.isArray(rawArgs.tasks)
              ? Math.min(6, rawArgs.tasks.length)
              : name === 'swarm' && Number(rawArgs.n) > 1
                ? Math.min(6, Math.round(Number(rawArgs.n)))
                : 1;
            for (let wi = 0; wi < count; wi++) {
              const wid = count > 1 ? `${id}_${wi + 1}` : id;
              const agentId = `sub_${wid}`;
              const sliceLabel = Array.isArray(rawArgs.tasks) ? String(rawArgs.tasks[wi] ?? '') : count > 1 ? `#${wi + 1}` : '';
              const baseName = normArgs.name || normArgs.description || 'Helper';
              state.activeSubagents.set(agentId, true);
              events.push(...buildSubagentSpawnEvents({
                t: t + 1,
                toolUseId: wid,
                agentId,
                name: sliceLabel ? `${baseName} (${sliceLabel})` : baseName,
                description: sliceLabel || normArgs.description || 'Subagent',
                prompt: normArgs.prompt || '',
                type: rawArgs.TypeName || 'subagent',
              }));
            }
          }
        });
      }

      if (blocks.length > 0) {
        events.push({
          t,
          e: 'step.close',
          d: {
            turnId,
            index: stepIdx,
            agentId: null,
            stopReason: calls.length > 0 ? 'tool_use' : 'end_turn',
            usage: usage?.usage ?? null,
            blocks,
          },
        });
      }

      if (typeof entry.content === 'string' && entry.content.trim() && calls.length === 0) {
        if (!hookLive) {
          for (const agentId of state.activeSubagents.keys()) {
            events.push(buildSubagentReportEvent({ t, agentId, status: 'completed', text: entry.content.trim() }));
          }
          state.activeSubagents.clear();
        }
        events.push({
          t,
          e: 'turn.complete',
          d: trim({ reason: 'answer', answer: cut(entry.content.trim(), 20000), files: [], made: [] }, 20000),
        });
        events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
      }
    }
  }

  getHistoryRows(canonicalId) {
    const state = this.sessions.get(canonicalId);
    if (!state) return null;
    try {
      const raw = readFileSync(state.transcriptPath, 'utf8');
      const entries = parseTranscriptLines(raw);
      const bundle = buildHistoryBundle(canonicalId, entries, {
        title: state.title || (state.root ? basename(state.root) : 'Antigravity'),
        root: state.root,
        model: state.model,
        status: state.status,
      });
      const first = bundle[0];
      if (first?.e === 'past' && first.d?.on) {
        Object.assign(first.d, {
          provider: 'antigravity',
          providerLabel: this.provider.name,
          providerShort: this.provider.short,
          accent: this.provider.accent,
          floor: state.floor,
          terminalResume: state.product === 'antigravity-cli',
        });
      }
      return bundle;
    } catch {
      return null;
    }
  }
}
