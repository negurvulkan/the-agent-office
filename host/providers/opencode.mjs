/**
 * OpenCode provider adapter (~/.local/share/opencode/opencode.db SQLite + plugin support).
 * Uses Node.js built-in `node:sqlite` (DatabaseSync in read-only mode) with safe fallbacks.
 */

import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import {
  buildSubagentReportEvent,
  buildSubagentSpawnEvents,
  buildToolResult,
  canonicalizeTool,
  HistoryAccumulator,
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
  const base = process.env.OPENCODE_DATA || join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opencode');
  const db = process.env.OPENCODE_DB || 'opencode.db';
  return db === ':memory:' ? null : resolve(base, db);
}

function statusFromParsed(part, message) {
  if (part.type === 'tool' && ['pending', 'running'].includes(part.state?.status)) return 'busy';
  if (message.role === 'user' || (message.role === 'assistant' && message.time?.created && !message.time.completed)) return 'busy';
  return 'idle';
}

function statusFromPart(partData, messageData) {
  return statusFromParsed(parseJson(partData), parseJson(messageData));
}

function isPartComplete(parsed, msg) {
  if (parsed.type === 'tool') {
    const s = parsed.state?.status;
    return s === 'completed' || s === 'error';
  }
  if (parsed.type === 'text' || parsed.type === 'reasoning') {
    if (msg.role === 'user' && parsed.type === 'text') return Boolean(parsed.text);
    const hasText = Boolean(parsed.text && String(parsed.text).trim());
    const stillStreaming = Boolean(msg.time?.created && !msg.time?.completed && !parsed.time?.end);
    return hasText && !stillStreaming;
  }
  return true;
}

export class OpenCodeProvider {
  constructor() {
    this.provider = PROVIDERS.opencode;
    this.sessions = new Map();
    this.hookSeen = new Map();
    this.lastUpdatedSeen = new Map();
    this.childSessions = new Map(); // rawChildId -> { parentCanonical, agentId, spawned, reported, updatedAt, lastRowId, activePartIds, partStatus, seenPartIds }
    this.hasParentColCache = new Map();
    this.lastDbStat = null;
    this.initialScanDone = false;
  }

  markHookActive(canonicalId) {
    this.hookSeen.set(canonicalId, Date.now());
  }

  getDbFingerprint(dbPath) {
    if (!dbPath) return null;
    try {
      const st = statSync(dbPath);
      let walMtimeMs = 0;
      let walSize = 0;
      try {
        const wst = statSync(`${dbPath}-wal`);
        walMtimeMs = wst.mtimeMs;
        walSize = wst.size;
      } catch {
        // No WAL file
      }
      return {
        dbPath,
        ino: st.ino,
        mtimeMs: st.mtimeMs,
        size: st.size,
        walMtimeMs,
        walSize,
      };
    } catch {
      return null;
    }
  }

  fetchSessionParts(db, rawSessionId, tracker) {
    const baseSql = `SELECT p.rowid AS rid, p.id AS pid, p.message_id AS mid, p.data AS pdata, m.data AS mdata, p.time_created AS pt
      FROM part p
      LEFT JOIN message m ON m.id = p.message_id`;
    if (tracker.activePartIds.size === 0) {
      return db
        .prepare(`${baseSql} WHERE p.session_id = ? AND p.rowid > ? ORDER BY p.time_created ASC, p.rowid ASC`)
        .all(rawSessionId, tracker.lastRowId);
    }
    const activeList = [...tracker.activePartIds];
    const placeholders = activeList.map(() => '?').join(',');
    return db
      .prepare(`${baseSql} WHERE p.session_id = ? AND (p.rowid > ? OR p.id IN (${placeholders})) ORDER BY p.time_created ASC, p.rowid ASC`)
      .all(rawSessionId, tracker.lastRowId, ...activeList);
  }

  async openDb(dbPath = resolveDbPath()) {
    if (!dbPath || !existsSync(dbPath)) return null;
    const mod = await getSqlite();
    if (!mod?.DatabaseSync) return null;
    try {
      return new mod.DatabaseSync(dbPath, { readOnly: true });
    } catch {
      return null;
    }
  }

  async getResumeTarget(session) {
    const id = session.rawId;
    if (typeof id !== 'string' || !/^ses_[A-Za-z0-9_-]+$/.test(id) || session.id !== `oc_${id}`) return null;
    const dbPath = resolveDbPath();
    const db = await this.openDb(dbPath);
    if (!db) return null;
    try {
      const row = db.prepare('SELECT directory, time_updated FROM session WHERE id = ?').get(id);
      if (!row || typeof row.directory !== 'string' || !isAbsolute(row.directory)) return null;
      const last = db.prepare(`
        SELECT p.data AS part, m.data AS message FROM part p
        LEFT JOIN message m ON m.id = p.message_id
        WHERE p.session_id = ? ORDER BY p.time_created DESC, p.id DESC LIMIT 1
      `).get(id);
      return {
        id, cwd: row.directory, env: { OPENCODE_DB: dbPath },
        status: statusFromPart(last?.part, last?.message), lastTimestamp: Number(row.time_updated),
      };
    } catch {
      return null;
    } finally {
      db.close();
    }
  }

  async scan({ onSessionActive, onEvents, assignFloor }) {
    const dbPath = resolveDbPath();
    const fp = this.getDbFingerprint(dbPath);
    if (!fp) return;
    if (
      this.lastDbStat
      && this.lastDbStat.dbPath === fp.dbPath
      && this.lastDbStat.ino === fp.ino
      && this.lastDbStat.mtimeMs === fp.mtimeMs
      && this.lastDbStat.size === fp.size
      && this.lastDbStat.walMtimeMs === fp.walMtimeMs
      && this.lastDbStat.walSize === fp.walSize
    ) {
      return;
    }

    const db = await this.openDb(dbPath);
    if (!db) return;

    try {
      const schemaKey = `${fp.dbPath}:${fp.ino}`;
      let hasParentCol = this.hasParentColCache.get(schemaKey);
      if (hasParentCol === undefined) {
        const cols = db.prepare('PRAGMA table_info(session)').all();
        hasParentCol = cols.some((c) => c.name === 'parent_id');
        if (cols.length > 0) this.hasParentColCache.set(schemaKey, hasParentCol);
      }

      let topRows;
      let childRows;
      if (hasParentCol) {
        topRows = db
          .prepare(
            `SELECT id, title, directory, time_created, time_updated, parent_id
             FROM session
             WHERE parent_id IS NULL OR parent_id = ''
             ORDER BY time_updated DESC
             LIMIT ?`,
          )
          .all(MAX_SESSIONS);
        childRows = db
          .prepare(
            `SELECT id, title, directory, time_created, time_updated, parent_id
             FROM session
             WHERE parent_id IS NOT NULL AND parent_id != ''
             ORDER BY time_updated DESC
             LIMIT ?`,
          )
          .all(MAX_SESSIONS * 4);
      } else {
        topRows = db
          .prepare(
            `SELECT id, title, directory, time_created, time_updated
             FROM session
             ORDER BY time_updated DESC
             LIMIT ?`,
          )
          .all(MAX_SESSIONS);
        childRows = [];
      }

      const parentLookup = new Map();
      for (const r of topRows) parentLookup.set(String(r.id), null);
      for (const r of childRows) parentLookup.set(String(r.id), r.parent_id ? String(r.parent_id) : null);
      const resolveRootParent = (pid) => {
        let cur = pid ? String(pid) : null;
        for (let i = 0; i < 8 && cur; i++) {
          const up = parentLookup.get(cur);
          if (!up) break;
          cur = String(up);
        }
        return cur;
      };

      for (const row of topRows) {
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
            lastRowId: 0,
            activePartIds: new Set(),
            seenPartIds: new Set(),
            partStatus: new Map(),
            activeSubagents: new Set(),
            emittedModel: '',
            lastContextTokens: 0,
            lastTokenMsgId: '',
            stepCounter: 0,
          };
          this.sessions.set(canonicalId, state);
        }

        if (this.lastUpdatedSeen.get(canonicalId) === updatedAt) continue;
        this.lastUpdatedSeen.set(canonicalId, updatedAt);
        state.lastTimestamp = updatedAt;
        state.startedAt = Number(row.time_created) || 0;
        if (row.title) state.title = titleFromPrompt(row.title, state.title);
        if (row.directory) state.root = String(row.directory);
        state.floor ??= assignFloor(canonicalId, 'opencode', state.root, state.startedAt);

        const rawParts = this.fetchSessionParts(db, row.id, state);
        const parsedParts = rawParts.map((p) => ({
          ...p,
          p: parseJson(p.pdata),
          m: parseJson(p.mdata),
        }));

        if (parsedParts.length > 0) {
          const lastMeta = parsedParts[parsedParts.length - 1].m;
          if (lastMeta.modelID) {
            state.model = lastMeta.providerID ? `${lastMeta.providerID}/${lastMeta.modelID}` : String(lastMeta.modelID);
          }
        }

        const events = [];
        for (const rowPart of parsedParts) {
          const rid = Number(rowPart.rid) || 0;
          if (rid > state.lastRowId) state.lastRowId = rid;
          const pid = String(rowPart.pid);
          const parsed = rowPart.p;
          const msg = rowPart.m;

          if (isNew) {
            if (isPartComplete(parsed, msg)) {
              state.activePartIds.delete(pid);
              state.seenPartIds.add(pid);
            } else {
              state.activePartIds.add(pid);
            }
            if (parsed.type === 'tool') {
              state.partStatus.set(pid, parsed.state?.status || (isPartComplete(parsed, msg) ? 'completed' : 'pending'));
            }
            continue;
          }

          if (parsed.type === 'tool') {
            const curStatus = parsed.state?.status || 'pending';
            const prevStatus = state.partStatus.get(pid);
            if (isPartComplete(parsed, msg)) state.activePartIds.delete(pid);
            else state.activePartIds.add(pid);
            if (prevStatus === curStatus) continue;
            this.translatePart(state, rowPart, events, null, prevStatus);
            state.partStatus.set(pid, curStatus);
            state.seenPartIds.add(pid);
            continue;
          }

          if (!isPartComplete(parsed, msg)) {
            state.activePartIds.add(pid);
            this.emitMessageMeta(state, rowPart, events, null);
            continue;
          }

          state.activePartIds.delete(pid);
          if (state.seenPartIds.has(pid)) continue;
          state.seenPartIds.add(pid);
          this.translatePart(state, rowPart, events, null, undefined);
        }

        if (parsedParts.length > 0) {
          const last = parsedParts[parsedParts.length - 1];
          state.status = state.activePartIds.size > 0 ? 'busy' : statusFromParsed(last.p, last.m);
        } else if (state.activePartIds.size === 0) {
          state.status = 'idle';
        }

        onSessionActive(state);
        if (!isNew && events.length) onEvents(state, events);
      }

      // Stream child subagent sessions (parent_id != null) directly into their parent session's 3D helper bots
      for (const crow of childRows) {
        const rawChildId = String(crow.id ?? '').replace(/[^A-Za-z0-9_-]/g, '_');
        const rootRawParent = resolveRootParent(crow.parent_id);
        const parentCanonical = rootRawParent ? `oc_${String(rootRawParent).replace(/[^A-Za-z0-9_-]/g, '_')}` : '';
        const parentState = parentCanonical ? this.sessions.get(parentCanonical) : null;
        if (!rawChildId || !parentState) continue;

        const updatedAt = Number(crow.time_updated || crow.time_created || Date.now());
        let cs = this.childSessions.get(rawChildId);
        const isNewChild = !cs;
        if (!cs) {
          cs = {
            parentCanonical,
            agentId: `oc_sub_${rawChildId}`,
            spawned: false,
            reported: false,
            updatedAt: 0,
            lastRowId: 0,
            activePartIds: new Set(),
            partStatus: new Map(),
            seenPartIds: new Set(),
          };
          this.childSessions.set(rawChildId, cs);
        }
        if (cs.updatedAt === updatedAt) continue;
        cs.updatedAt = updatedAt;

        const rawParts = this.fetchSessionParts(db, crow.id, cs);
        const parsedParts = rawParts.map((p) => ({
          ...p,
          p: parseJson(p.pdata),
          m: parseJson(p.mdata),
        }));

        for (const rowPart of parsedParts) {
          const rid = Number(rowPart.rid) || 0;
          if (rid > cs.lastRowId) cs.lastRowId = rid;
        }

        const hasActiveParts = parsedParts.some((rp) => !isPartComplete(rp.p, rp.m));
        const lastStatus = parsedParts.length > 0
          ? (hasActiveParts ? 'busy' : statusFromParsed(parsedParts[parsedParts.length - 1].p, parsedParts[parsedParts.length - 1].m))
          : (cs.activePartIds.size > 0 ? 'busy' : 'idle');

        if (!this.initialScanDone && isNewChild && lastStatus === 'idle') {
          for (const rp of parsedParts) {
            const pid = String(rp.pid);
            cs.seenPartIds.add(pid);
            if (rp.p.type === 'tool') cs.partStatus.set(pid, rp.p.state?.status || 'completed');
          }
          cs.reported = true;
          continue;
        }

        if (cs.reported && (lastStatus === 'busy' || parsedParts.length > 0)) {
          cs.reported = false;
        }

        const events = [];
        if (!cs.spawned) {
          cs.spawned = true;
          events.push(...buildSubagentSpawnEvents({
            t: Number(crow.time_created) || updatedAt,
            toolUseId: rawChildId,
            agentId: cs.agentId,
            name: crow.title ? titleFromPrompt(crow.title, 'OpenCode Helper') : 'OpenCode Helper',
            description: crow.title || 'Subagent',
            type: 'subagent',
          }));
        }

        let lastAssistantText = '';
        for (const rowPart of parsedParts) {
          const pid = String(rowPart.pid);
          const parsed = rowPart.p;
          const msg = rowPart.m;
          if (msg.role === 'assistant' && parsed.type === 'text' && parsed.text) {
            lastAssistantText = String(parsed.text);
          }
          if (parsed.type === 'tool') {
            const curStatus = parsed.state?.status || 'pending';
            const prevStatus = cs.partStatus.get(pid);
            if (isPartComplete(parsed, msg)) cs.activePartIds.delete(pid);
            else cs.activePartIds.add(pid);
            if (prevStatus === curStatus) continue;
            this.translatePart(parentState, rowPart, events, cs.agentId, prevStatus);
            cs.partStatus.set(pid, curStatus);
            cs.seenPartIds.add(pid);
            continue;
          }
          if (!isPartComplete(parsed, msg)) {
            cs.activePartIds.add(pid);
            continue;
          }
          cs.activePartIds.delete(pid);
          if (cs.seenPartIds.has(pid)) continue;
          cs.seenPartIds.add(pid);
          if (parsed.type === 'reasoning' && parsed.text) {
            this.translatePart(parentState, rowPart, events, cs.agentId, undefined);
          }
        }

        if (lastStatus === 'idle' && cs.spawned && !cs.reported) {
          cs.reported = true;
          events.push(buildSubagentReportEvent({
            t: updatedAt,
            agentId: cs.agentId,
            status: 'completed',
            text: lastAssistantText,
          }));
        }

        if (events.length) {
          onSessionActive(parentState);
          onEvents(parentState, events);
        }
      }
      this.initialScanDone = true;
      this.lastDbStat = fp;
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

  emitMessageMeta(state, row, events, agentId = null) {
    if (agentId) return;
    const t = Number(row.pt) || Date.now();
    const m = row.m ?? parseJson(row.mdata);
    const modelName = m.modelID ? (m.providerID ? `${m.providerID}/${m.modelID}` : String(m.modelID)) : '';
    if (modelName && modelName !== state.emittedModel) {
      state.emittedModel = modelName;
      events.push({ t, e: 'session.model', d: { model: modelName } });
    }
    if (m.tokens) {
      const used = (m.tokens.input ?? 0) + (m.tokens.cache?.read ?? 0) + (m.tokens.cache?.write ?? 0);
      const msgId = String(row.mid || m.id || '');
      const msgChanged = Boolean(msgId && msgId !== state.lastTokenMsgId);
      if (used > 0 && (msgChanged ? used !== state.lastContextTokens : used > (state.lastContextTokens ?? 0))) {
        state.lastContextTokens = used;
        if (msgId) state.lastTokenMsgId = msgId;
        const context = makeContextMeasure(used);
        if (context) events.push({ t, e: 'session.measure', d: { context } });
      } else if (msgId && !state.lastTokenMsgId && used > 0) {
        state.lastTokenMsgId = msgId;
      }
    }
  }

  translatePart(state, row, events, agentId = null, prevStatus = undefined) {
    const t = Number(row.pt) || Date.now();
    const p = row.p ?? parseJson(row.pdata);
    const m = row.m ?? parseJson(row.mdata);
    state.activeSubagents ??= new Set();

    this.emitMessageMeta(state, { ...row, m }, events, agentId);

    if (!agentId && m.role === 'user' && p.type === 'text' && p.text) {
      events.push({ t, e: 'prompt.submit', d: trim({ text: String(p.text), origin: { kind: 'composer' } }, 6000) });
      return;
    }

    if (p.type === 'reasoning' && p.text) {
      const turnId = `oc_${++state.stepCounter}`;
      events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId } });
      events.push({ t, e: 'step.block', d: { turnId, index: state.stepCounter, at: 0, kind: 'thinking', ...(agentId && { agentId }) } });
      events.push({
        t,
        e: 'step.close',
        d: { turnId, index: state.stepCounter, agentId, stopReason: 'thinking', blocks: [{ at: 0, kind: 'thinking', id: null, name: null, text: cut(p.text, 4000), input: null }] },
      });
      return;
    }

    if (p.type === 'tool') {
      const [name, input] = canonicalizeTool(p.tool, p.state?.input ?? {});
      const id = String(row.pid);
      const subId = `sub_${id}`;
      const isDone = p.state?.status === 'completed' || p.state?.status === 'error';
      if (!prevStatus) {
        const turnId = `oc_${++state.stepCounter}`;
        events.push({ t, e: 'step.open', d: { turnId, index: state.stepCounter, agentId } });
        events.push({ t, e: 'step.tool', d: { turnId, index: state.stepCounter, at: 0, id, name, ...(agentId && { agentId }) } });
        events.push({
          t,
          e: 'step.close',
          d: { turnId, index: state.stepCounter, agentId, stopReason: 'tool_use', blocks: [{ at: 0, kind: 'tool', id, name, text: null, input: trim(input, 8000) }] },
        });
        if (!agentId && name === 'Agent') {
          state.activeSubagents.add(subId);
          events.push(...buildSubagentSpawnEvents({
            t: t + 1,
            toolUseId: id,
            agentId: subId,
            name: input.name || input.subagent_type || 'OpenCode Helper',
            description: input.description || 'Subagent',
            prompt: input.prompt || '',
            type: input.subagent_type || 'subagent',
          }));
        }
      }
      if (isDone && prevStatus !== 'completed' && prevStatus !== 'error') {
        events.push({
          t: t + 1,
          e: 'tool.done',
          d: trim({
            id,
            tool: name,
            input,
            ...(agentId && { agentId }),
            result: buildToolResult(name, input, p.state?.output ?? ''),
            ...(p.state?.status === 'error' && { error: String(p.state?.error || 'Tool error') }),
          }, 8000),
        });
        if (!agentId && name === 'Agent' && state.activeSubagents.has(subId)) {
          state.activeSubagents.delete(subId);
          events.push(buildSubagentReportEvent({
            t: t + 2,
            agentId: subId,
            status: p.state?.status === 'error' ? 'failed' : 'completed',
            text: p.state?.error || p.state?.output || '',
          }));
        }
      }
      return;
    }

    if (!agentId && m.role === 'assistant' && p.type === 'text' && p.text) {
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
      const acc = new HistoryAccumulator(now);

      for (const row of parts) {
        const t = Number(row.pt) || now;
        const p = parseJson(row.pdata);
        const m = parseJson(row.mdata);
        if (m.tokens) {
          const used = (m.tokens.input ?? 0) + (m.tokens.cache?.read ?? 0) + (m.tokens.cache?.write ?? 0);
          acc.setContext(makeContextMeasure(used));
        }
        if (m.role === 'user' && p.type === 'text' && p.text) {
          acc.addUser(String(p.text), t);
        } else if (p.type === 'tool') {
          const [name, input] = canonicalizeTool(p.tool, p.state?.input ?? {});
          acc.addTool(name, input, p.state?.output ?? '', t);
        } else if (m.role === 'assistant' && p.type === 'text' && p.text) {
          acc.addAssistant(String(p.text), t, 6000);
        }
      }

      return acc.toBundle({
        id: canonicalId,
        providerId: 'opencode',
        floor: state.floor,
        title: state.title,
        root: state.root,
        model: state.model,
        status: state.status,
        canReply: false,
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
