// Antigravity provider adapter (~/.gemini/{antigravity,antigravity-ide,antigravity-cli}/brain/<id>/transcript.jsonl).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import {
  buildEditResult,
  buildHistoryBundle,
  cleanUserInput,
  extractUsage,
  formatModelName,
  normalizeArgsObject,
  normalizeToolArgs,
  parseTranscriptLines,
  summarizeTranscriptMeta,
} from '../../anti-office-plugin/lib/antigravity-mapper.mjs';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import { PROVIDERS } from './registry.mjs';

const GEMINI_PRODUCTS = ['antigravity', 'antigravity-ide', 'antigravity-cli'];
const MAX_SESSIONS = 12;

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
      if (!existsSync(brainDir)) continue;
      let entries;
      try {
        entries = readdirSync(brainDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        const transcriptPath = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (!existsSync(transcriptPath)) continue;
        try {
          const st = statSync(transcriptPath);
          found.push({
            rawId: ent.name,
            id: `ag_${ent.name}`,
            product,
            transcriptPath,
            mtimeMs: st.mtimeMs,
            size: st.size,
          });
        } catch {
          // Ignore unreadable
        }
      }
    }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return found.slice(0, MAX_SESSIONS);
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
          processedIndex: -1,
          mtimeMs: 0,
          size: 0,
          emittedModel: '',
        };
        this.sessions.set(item.id, state);
      }

      if (state.mtimeMs === item.mtimeMs && state.size === item.size) continue;
      state.mtimeMs = item.mtimeMs;
      state.size = item.size;

      let raw;
      try {
        raw = readFileSync(item.transcriptPath, 'utf8');
      } catch {
        continue;
      }
      const entries = parseTranscriptLines(raw);
      if (!entries.length) continue;

      const meta = summarizeTranscriptMeta(entries, state.root);
      state.title = meta.title;
      if (meta.root) state.root = meta.root;
      if (meta.model) state.model = meta.model;
      state.lastTimestamp = meta.lastTimestamp || item.mtimeMs;
      state.status = meta.status;
      state.floor ??= assignFloor(item.id, 'antigravity', state.root);

      if (isNew) {
        state.processedIndex = entries.length - 1;
        onSessionActive(state);
        continue;
      }

      const hookAt = this.hookSeen.get(item.id) ?? 0;
      const hookLive = now - hookAt < 4000;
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
    const t = Date.parse(entry?.created_at ?? '') || Date.now();
    const stepIdx = entry?.step_index ?? 0;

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
            const agentId = `sub_${id}`;
            events.push({
              t: t + 1,
              e: 'agent.spawn',
              d: trim({
                toolUseId: id,
                description: normArgs.description || normArgs.name || 'Subagent',
                prompt: cut(normArgs.prompt || '', 300),
                type: rawArgs.TypeName || 'subagent',
                name: normArgs.name || normArgs.description || 'Helper',
              }),
            });
            events.push({ t: t + 2, e: 'agent.spawned', d: { toolUseId: id, agentId } });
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
        });
      }
      return bundle;
    } catch {
      return null;
    }
  }
}
