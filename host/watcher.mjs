/**
 * Multi-provider watcher for The Agent Office.
 * Polls Antigravity, Claude Code, Codex CLI, and OpenCode sessions concurrently,
 * assigns stable skyscraper floors (2. OG+), and merges live hook sessions.
 */

import { basename } from 'node:path';
import { AntigravityProvider } from './providers/antigravity.mjs';
import { buildCanonicalHistoryBundle } from './providers/base.mjs';
import { ClaudeProvider } from './providers/claude.mjs';
import { CodexProvider } from './providers/codex.mjs';
import { OpenCodeProvider } from './providers/opencode.mjs';
import { detectInstalledProviders, getProvider, normalizeSessionId } from './providers/registry.mjs';
import { checkProviderBinary } from './launcher.mjs';
import { cut } from '../anti-office-plugin/lib/redact.mjs';

export class MultiProviderWatcher {
  constructor({ onEvents, onSessionActive, onPendingReplaced }) {
    this.onEvents = onEvents;
    this.onSessionActive = onSessionActive;
    this.onPendingReplaced = onPendingReplaced;
    this.providers = {
      antigravity: new AntigravityProvider(),
      claude: new ClaudeProvider(),
      codex: new CodexProvider(),
      opencode: new OpenCodeProvider(),
    };
    this.sessions = new Map(); // canonicalId -> state
    this.pendingOffices = new Map(); // pendingId -> { id, provider, root, floor, createdAt, rows }
    this.floorMap = new Map(); // canonicalId -> floor number (>= 2)
    this.hookFirstSeen = new Map(); // Hooks seen before the provider's session record
    this.nextFloor = 2;
    this.timer = null;
    this.scanning = false;
    this.stopped = false;
    this.initialScanDone = false;
  }

  pruneExpiredPending(now = Date.now()) {
    for (const [pid, pending] of this.pendingOffices) {
      if (now - pending.createdAt > 180_000) {
        this.pendingOffices.delete(pid);
        this.sessions.delete(pid);
        this.floorMap.delete(pid);
      }
    }
  }

  assignFloor(id, providerId = null, root = '', startedAt = 0) {
    const existing = this.floorMap.get(id);
    const hookSeenAt = providerId ? this.hookFirstSeen.get(id) : undefined;
    const resolvingHookFloor = hookSeenAt !== undefined && !!root;
    if (existing != null && !resolvingHookFloor) return existing;
    if (resolvingHookFloor) this.hookFirstSeen.delete(id);

    if (providerId && !id.includes('_pending_')) {
      const now = Date.now();
      this.pruneExpiredPending(now);
      const candidates = [];
      for (const [pid, pending] of this.pendingOffices) {
        if (pending.provider !== providerId) continue;
        if (pending.expectedId && pending.expectedId !== id) continue;
        if (!pending.expectedId && hookSeenAt !== undefined && pending.createdAt > hookSeenAt) continue;
        if (!pending.expectedId && startedAt && pending.createdAt > startedAt) continue;
        if (!pending.root || pending.root === root || (!root && pending.expectedId === id)) {
          candidates.push(pending);
        }
      }
      if (candidates.length) {
        const exact = candidates.find((candidate) => candidate.expectedId === id);
        const { id: pendingId, floor } = exact ?? candidates[0];
        this.pendingOffices.delete(pendingId);
        this.sessions.delete(pendingId);
        this.floorMap.delete(pendingId);
        this.floorMap.set(id, floor);
        if (!exact && candidates.length > 1) {
          this.onPendingReplaced?.(pendingId, id, candidates.map((pending) => pending.id));
        } else {
          this.onPendingReplaced?.(pendingId, id);
        }
        return floor;
      }
    }

    const floor = existing ?? this.nextFloor++;
    this.floorMap.set(id, floor);
    return floor;
  }

  createPendingOffice({ provider: providerHint, cwd = '', title = '', prompt = '', expectedId }) {
    const prov = getProvider(providerHint);
    const id = `${prov.prefix}_pending_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const floor = this.assignFloor(id);
    const folder = cwd ? basename(cwd) : prov.name;
    const displayTitle = title.trim() || (prompt ? cut(prompt.trim(), 56) : `${prov.name} (${folder})`);
    const rows = [];
    if (prompt && prompt.trim()) {
      rows.push({ who: 'you', text: cut(prompt.trim(), 2000), ago: 0 });
    }
    const state = {
      id,
      rawId: id,
      pending: true,
      provider: prov.id,
      providerLabel: prov.name,
      providerShort: prov.short,
      accent: prov.accent,
      layout: prov.layout,
      canReply: prov.canReply,
      floor,
      root: cwd,
      title: displayTitle,
      model: '',
      lastTimestamp: Date.now(),
      status: prompt ? 'busy' : 'idle',
      historyBundle: buildCanonicalHistoryBundle({
        id,
        providerId: prov.id,
        floor,
        title: displayTitle,
        root: cwd,
        model: '',
        status: prompt ? 'busy' : 'idle',
        canReply: prov.canReply,
        rows,
      }),
    };
    this.pendingOffices.set(id, { id, provider: prov.id, root: cwd, floor, expectedId, createdAt: Date.now() });
    this.sessions.set(id, state);
    return state;
  }

  start() {
    this.stopped = false;
    this.scan();
    this.timer = setInterval(() => this.scan(), 600);
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  markHookActive(rawSessionId, hintProvider = 'antigravity', meta = {}) {
    const { id, rawId, provider } = normalizeSessionId(rawSessionId, hintProvider);
    this.providers[provider.id]?.markHookActive?.(id);

    let state = this.sessions.get(id);
    if (!state) {
      const now = Date.now();
      this.hookFirstSeen.set(id, now);
      state = {
        id,
        rawId,
        provider: provider.id,
        providerLabel: provider.name,
        providerShort: provider.short,
        accent: provider.accent,
        layout: provider.layout,
        canReply: provider.canReply,
        floor: this.assignFloor(id),
        root: meta.root || '',
        title: meta.title || (meta.root ? basename(meta.root) : provider.name),
        model: meta.model || '',
        lastTimestamp: now,
        status: meta.status || 'busy',
      };
      this.sessions.set(id, state);
    } else {
      state.lastTimestamp = Date.now();
      if (meta.root) state.root = meta.root;
      if (meta.title) state.title = meta.title;
      if (meta.model) state.model = meta.model;
      if (meta.status) state.status = meta.status;
    }
    return state;
  }

  async scan() {
    if (this.scanning || this.stopped) return;
    this.scanning = true;
    try {
      this.pruneExpiredPending();
      const initialBatch = [];
      const hooks = {
        assignFloor: (id, providerId, root, startedAt) => (this.initialScanDone ? this.assignFloor(id, providerId, root, startedAt) : null),
        onSessionActive: (state) => {
          if (this.stopped) return;
          this.sessions.set(state.id, state);
          if (!this.initialScanDone) {
            initialBatch.push(state);
            return;
          }
          if (state.id && !state.pending) {
            state.floor = this.assignFloor(state.id, state.provider, state.root, state.startedAt);
          }
          this.onSessionActive(state.id, state);
        },
        onEvents: (state, events) => {
          if (this.stopped) return;
          if (state.id && !state.pending) {
            state.floor = this.assignFloor(state.id, state.provider, state.root, state.startedAt);
          }
          this.sessions.set(state.id, state);
          this.onEvents(state.id, events, state);
        },
      };

      this.providers.antigravity.scan(hooks);
      this.providers.claude.scan(hooks);
      this.providers.codex.scan(hooks);
      await this.providers.opencode.scan(hooks);
      if (this.stopped) return;

      if (!this.initialScanDone) {
        this.initialScanDone = true;
        initialBatch.sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));
        for (const state of initialBatch) {
          state.floor = this.assignFloor(state.id, state.provider, state.root, state.startedAt);
          this.onSessionActive(state.id, state);
        }
      }
    } finally {
      this.scanning = false;
    }
  }

  getSessionMeta(rawOrCanonicalId, hintProvider = 'antigravity') {
    const { id, provider } = normalizeSessionId(rawOrCanonicalId, hintProvider);
    const s = this.sessions.get(id);
    if (s) return s;
    return {
      id,
      provider: provider.id,
      providerLabel: provider.name,
      providerShort: provider.short,
      accent: provider.accent,
      layout: provider.layout,
      canReply: provider.canReply,
      floor: this.floorMap.get(id) ?? null,
      root: '',
      title: provider.name,
      model: '',
      lastTimestamp: 0,
      status: 'idle',
    };
  }

  async getHistoryRows(sessionId) {
    const pendingState = this.sessions.get(sessionId);
    if (pendingState?.pending && pendingState.historyBundle) {
      return pendingState.historyBundle;
    }
    const { id, provider } = normalizeSessionId(sessionId);
    const adapter = this.providers[provider.id];
    const rows = await adapter?.getHistoryRows?.(id);
    if (rows) return rows;

    const meta = this.getSessionMeta(id, provider.id);
    return buildCanonicalHistoryBundle({
      id: meta.id,
      providerId: meta.provider,
      floor: meta.floor ?? 2,
      title: meta.title,
      root: meta.root,
      model: meta.model,
      status: meta.status,
      canReply: meta.canReply,
      rows: [],
    });
  }

  getSessionShelf() {
    const list = [...this.sessions.values()].sort((a, b) => b.lastTimestamp - a.lastTimestamp);
    return list.map((s) => ({
      app: s.id,
      id: s.id,
      provider: s.provider,
      providerLabel: s.providerLabel,
      providerShort: s.providerShort,
      accent: s.accent,
      layout: s.layout,
      floor: s.floor,
      canReply: s.canReply,
      terminalResume: s.provider !== 'antigravity' || s.product === 'antigravity-cli',
      model: s.model || '',
      status: s.status || 'idle',
      title: s.title || (s.root ? basename(s.root) : s.providerLabel),
      root: s.root || '',
      lastTimestamp: s.lastTimestamp || 0,
    }));
  }

  getProviderSummary() {
    const counts = new Map();
    for (const s of this.sessions.values()) {
      counts.set(s.provider, (counts.get(s.provider) ?? 0) + 1);
    }
    return detectInstalledProviders().map((p) => {
      const bin = checkProviderBinary(p.id);
      const cliAvailable = p.id === 'antigravity' ? !!(bin.cliBinary || bin.cliAvailable) : !!bin.available;
      return {
        ...p,
        cliInstalled: bin.available,
        cliBinaryAvailable: cliAvailable,
        appInstalled: p.id === 'antigravity' ? !!bin.appAvailable : false,
        binary: bin.binary,
        cliBinary: bin.cliBinary || null,
        sessions: counts.get(p.id) ?? 0,
      };
    });
  }
}

export { getProvider, normalizeSessionId };
