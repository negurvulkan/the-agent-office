/**
 * OpenCode provider adapter (~/.local/share/opencode/opencode.db SQLite + plugin support).
 * Uses Node.js built-in `node:sqlite` (DatabaseSync in read-only mode) with safe fallbacks.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import {
  buildCanonicalHistoryBundle,
  buildToolResult,
  canonicalizeTool,
  makeContextMeasure,
  titleFromPrompt,
} from './base.mjs';
import { PROVIDERS } from './registry.mjs';

const MAX_SESSIONS = 25;

let sqliteModPromise = null;
async function getSqlite() {
  if (!sqliteModPromise) {
    sqliteModPromise = import('node:sqlite').catch(() => null);
  }
  return sqliteModPromise;
}

function parseJson(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function resolveDbPath() {
  const base = process.env.OPENCODE_DATA || join(homedir(), '.local', 'share', 'opencode');
  return join(base, 'opencode.db');
}

export class OpenCodeProvider {
  constructor() {
    this.provider = PROVIDERS.opencode;
    this.sessions = new Map();
    this.hookSeen = new Map();
    this.lastUpdatedSeen = new Map();
  }

  markHookActive(canonicalId) {
    this.hookSeen.set(canonicalId, Date.now());
  }

  async openDb() {
    const dbPath = resolveDbPath();
    if (!existsSync(dbPath)) return null;
    const mod = await getSqlite();
    if (!mod?.DatabaseSync) return null;
    try {
      return new mod.DatabaseSync(dbPath, { readOnly: true });
    } catch {
      return null;
    }
  }

  async scan({ onSessionActive, onEvents, assignFloor }) {
    const db = await this.openDb();
    if (!db) return;

    try {
      const rows = db
        .prepare(
          'SELECT id, title, directory, time_created, time_updated FROM session ORDER BY time_updated DESC LIMIT ?',
        )
        .all(MAX_SESSIONS);

      for (const row of rows) {
        const rawId = String(row.id ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
        if (!rawId) continue;
        const canonicalId = `oc_${rawId}`;
        const updatedAt = Number(row.time_updated || row.time_created || Date.now());

        let state = this.sessions.get(canonicalId);
        const isNew = !state;
        if (!state) {
          state = {
            id: canonicalId,
            rawId: row.id,
            provider: 'opencode',
            providerLabel: this.provider.name,
            providerShort: this.provider.short,
            accent: this.provider.accent,
            layout: this.provider.layout,
            canReply: false,
            floor: null,
            root: String(row.directory ?? ''),
            title: titleFromPrompt(row.title, row.directory ? basename(String(row.directory)) : 'OpenCode'),
            model: '',
            lastTimestamp: updatedAt,
            status: 'idle',
            seenPartIds: new Set(),
            emittedModel: '',
            stepCounter: 0,
          };
          this.sessions.set(canonicalId, state);
        }

        if (this.lastUpdatedSeen.get(canonicalId) === updatedAt) continue;
        this.lastUpdatedSeen.set(canonicalId, updatedAt);
        state.lastTimestamp = updatedAt;
        if (row.title) state.title = titleFromPrompt(row.title, state.title);
        if (row.directory) state.root = String(row.directory);
        state.floor ??= assignFloor(canonicalId, 'opencode', state.root);

        const parts = db
          .prepare(
            `SELECT p.id AS pid, p.message_id AS mid, p.data AS pdata, m.data AS mdata, p.time_created AS pt
             FROM part p
             LEFT JOIN message m ON m.id = p.message_id
             WHERE p.session_id = ?
             ORDER BY p.time_created ASC`,
          )
          .all(row.id);

        if (parts.length > 0) {
          const lastMeta = parseJson(parts[parts.length - 1]?.mdata);
          if (lastMeta.modelID) {
            state.model = lastMeta.providerID ? `${lastMeta.providerID}/${lastMeta.modelID}` : String(lastMeta.modelID);
          }
          const lastPart = parseJson(parts[parts.length - 1]?.pdata);
          state.status = lastPart.type === 'tool' && lastPart.state?.status === 'running' ? 'busy' : 'idle';
        }

        if (isNew) {
          for (const p of parts) state.seenPartIds.add(String(p.pid));
          onSessionActive(state);
          continue;
        }

        const hookLive = Date.now() - (this.hookSeen.get(canonicalId) ?? 0) < 4000;
        const events = [];
        for (const p of parts) {
          const pid = String(p.pid);
          if (state.seenPartIds.has(pid)) continue;
          state.seenPartIds.add(pid);
          if (hookLive) continue;
          this.translatePart(state, p, events);
        }

        onSessionActive(state);
        if (events.length) onEvents(state, events);
      }
    } catch {
      // Ignore transient SQLite locks or partial schemas
    } finally {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  translatePart(state, row, events) {
    const t = Number(row.pt) || Date.now();
    const p = parseJson(row.pdata);
    const m = parseJson(row.mdata);

    const modelName = m.modelID ? (m.providerID ? `${m.providerID}/${m.modelID}` : String(m.modelID)) : '';
    if (modelName && modelName !== state.emittedModel) {
      state.emittedModel = modelName;
      events.push({ t, e: 'session.model', d: { model: modelName } });
    }

    if (m.role === 'user' && p.type === 'text' && p.text) {
      events.push({ t, e: 'prompt.submit', d: trim({ text: String(p.text), origin: { kind: 'composer' } }, 6000) });
      return;
    }

    if (p.type === 'reasoning' && p.text) {
      const turnId = `oc_${++state.stepCounter}`;
      events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
      events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'thinking' } });
      events.push({
        t,
        e: 'step.close',
        d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'thinking', blocks: [{ at: 0, kind: 'thinking', id: null, name: null, text: cut(p.text, 4000), input: null }] },
      });
      return;
    }

    if (p.type === 'tool') {
      const [name, input] = canonicalizeTool(p.tool, p.state?.input ?? {});
      const id = String(row.pid);
      const turnId = `oc_${++state.stepCounter}`;
      events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId: null } });
      events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: 0, id, name } });
      events.push({
        t,
        e: 'step.close',
        d: { turnId, index: state.stepCounter, agentId: null, stopReason: 'tool_use', blocks: [{ at: 0, kind: 'tool', id, name, text: null, input: trim(input, 8000) }] },
      });
      if (p.state?.status === 'completed' || p.state?.status === 'error') {
        events.push({
          t: t + 1,
          e: 'tool.done',
          d: trim({
            id,
            tool: name,
            input,
            result: buildToolResult(name, input, p.state?.output ?? ''),
            ...(p.state?.status === 'error' && { error: String(p.state?.error || 'Tool error') }),
          }, 8000),
        });
      }
      return;
    }

    if (m.role === 'assistant' && p.type === 'text' && p.text) {
      events.push({ t, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(p.text, 20000), files: [], made: [] }, 20000) });
      events.push({ t: t + 1, e: 'session.state', d: { status: 'idle' } });
    }
  }

  async getHistoryRows(canonicalId) {
    const state = this.sessions.get(canonicalId);
    if (!state) return null;
    const db = await this.openDb();
    if (!db) return null;

    try {
      const parts = db
        .prepare(
          `SELECT p.id AS pid, p.data AS pdata, m.data AS mdata, p.time_created AS pt
           FROM part p
           LEFT JOIN message m ON m.id = p.message_id
           WHERE p.session_id = ?
           ORDER BY p.time_created ASC`,
        )
        .all(state.rawId);

      const now = Date.now();
      const rows = [];
      const files = new Map();
      const made = new Map();
      let lastContext = null;

      for (const row of parts) {
        const t = Number(row.pt) || now;
        const p = parseJson(row.pdata);
        const m = parseJson(row.mdata);
        if (m.tokens?.input) {
          lastContext = makeContextMeasure(m.tokens.input + (m.tokens.cache?.read ?? 0)) ?? lastContext;
        }
        if (m.role === 'user' && p.type === 'text' && p.text) {
          rows.push({ who: 'you', text: cut(String(p.text), 2000), ago: Math.max(0, (now - t) / 60000) });
        } else if (p.type === 'tool') {
          const [name, input] = canonicalizeTool(p.tool, p.state?.input ?? {});
          rows.push({
            who: 'do',
            tool: name,
            input: trim(input, 800),
            result: trim(buildToolResult(name, input, p.state?.output ?? ''), 800),
          });
          if (input.file_path && (name === 'Write' || name === 'Edit')) {
            files.set(input.file_path, { path: input.file_path, plus: 1, minus: 0, ...(name === 'Write' && { isNew: true }) });
            if (name === 'Write') made.set(input.file_path, { path: input.file_path, at: t });
          }
        } else if (m.role === 'assistant' && p.type === 'text' && p.text) {
          rows.push({ who: 'claude', text: cut(String(p.text), 6000), ago: Math.max(0, (now - t) / 60000) });
        }
      }

      return buildCanonicalHistoryBundle({
        id: canonicalId,
        providerId: 'opencode',
        floor: state.floor,
        title: state.title,
        root: state.root,
        model: state.model,
        status: state.status,
        canReply: false,
        rows,
        files: [...files.values()],
        made: [...made.values()],
        context: lastContext,
      });
    } catch {
      return null;
    } finally {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
