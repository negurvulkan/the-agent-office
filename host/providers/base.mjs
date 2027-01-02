/**
 * Shared helpers for normalizing provider conversations into canonical
 * The Agent Office NDJSON events and replay bundles.
 */

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, readSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { cut, trim } from '../../anti-office-plugin/lib/redact.mjs';
import { getProvider } from './registry.mjs';

/** Parse a JSONL file safely, skipping malformed lines. */
export function parseJsonlFile(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  return parseJsonlText(raw);
}

/** Parse newline-delimited JSON text safely. */
export function parseJsonlText(raw) {
  const out = [];
  for (const line of String(raw ?? '').split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      out.push(JSON.parse(s));
    } catch {
      // Ignore partial writes while an agent is streaming
    }
  }
  return out;
}

/**
 * Incrementally read newly appended complete JSONL lines from `state.byteOffset`
 * up to the last `\n`, resetting to offset 0 when the file shrinks or rotates.
 */
export function tailJsonlFile(filePath, state) {
  if (!state || typeof state !== 'object') return { entries: [], reset: false };
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const st = fstatSync(fd);
    let offset = Number.isFinite(state.byteOffset) && state.byteOffset >= 0 ? state.byteOffset : 0;
    let reset = false;
    if (st.size < offset || (state.ino != null && state.ino !== st.ino)) {
      offset = 0;
      reset = true;
    }
    state.ino = st.ino;
    if (st.size <= offset) {
      state.byteOffset = offset;
      return { entries: [], reset };
    }
    const toRead = st.size - offset;
    const buf = Buffer.allocUnsafe(toRead);
    let totalRead = 0;
    while (totalRead < toRead) {
      const n = readSync(fd, buf, totalRead, toRead - totalRead, offset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    const slice = totalRead < toRead ? buf.subarray(0, totalRead) : buf;
    const lastNl = slice.lastIndexOf(0x0a);
    if (lastNl < 0) {
      state.byteOffset = offset;
      return { entries: [], reset };
    }
    state.byteOffset = offset + lastNl + 1;
    const entries = parseJsonlText(slice.subarray(0, lastNl + 1).toString('utf8'));
    return { entries, reset };
  } catch {
    return { entries: [], reset: false };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

/** Recursively discover `.jsonl` files up to `maxDepth`, skipping `skipDir` patterns. */
export function walkJsonlFiles(dir, { maxDepth = 4, skipDir = null } = {}) {
  const out = [];
  function walk(cur, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(cur, ent.name);
      if (ent.isDirectory()) {
        if (ent.name.startsWith('.') || (skipDir && skipDir(ent.name, full))) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        try {
          const st = statSync(full);
          out.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // Ignore unreadable
        }
      }
    }
  }
  walk(dir, 0);
  return out;
}

/** Build canonical unified `past` + `history` + optional `session.measure` + `past(on:false)` replay bundle. */
export function buildCanonicalHistoryBundle({
  id,
  providerId,
  floor = 2,
  title,
  root,
  model,
  status = 'idle',
  canReply,
  rows = [],
  files = [],
  made = [],
  context = null,
}) {
  const now = Date.now();
  const prov = getProvider(providerId);
  const trimmedRows = rows.slice(-160);

  const out = [
    {
      t: now,
      e: 'past',
      d: trim({
        on: true,
        id,
        provider: prov.id,
        providerLabel: prov.name,
        providerShort: prov.short,
        accent: prov.accent,
        floor,
        title: title || (root ? basename(root) : prov.name),
        root: root || '',
        repo: root || '',
        model: model || '',
        state: status,
        mail: canReply ?? prov.canReply,
      }),
    },
    {
      t: now,
      e: 'history',
      d: {
        rows: trimmedRows,
        isShort: rows.length > trimmedRows.length,
        files,
        made,
      },
    },
  ];

  if (context && typeof context === 'object') {
    out.push({ t: now, e: 'session.measure', d: { context } });
  }
  out.push({ t: now, e: 'past', d: { on: false } });
  return out;
}

/** Summarize context window occupancy into `{ usedTokens, windowTokens, pct }` if known. */
export function makeContextMeasure(usedTokens, windowTokens = 200_000) {
  if (!Number.isFinite(usedTokens) || usedTokens <= 0) return null;
  const pct = Math.min(1, Math.max(0, usedTokens / windowTokens));
  return {
    pct,
    used: usedTokens,
    limit: windowTokens,
    tokens: usedTokens,
    window: windowTokens,
    compactAt: 0.8,
    parts: [
      { label: 'Context', pct: Math.round(pct * 100) },
    ],
  };
}

/** Short single-line title from raw prompt text. */
export function titleFromPrompt(text, fallback = 'Session') {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean ? cut(clean, 56) : fallback;
}

/** Canonicalize tool names & arguments across Antigravity, Claude Code, Codex CLI, and OpenCode. */
export function canonicalizeTool(rawName, rawInput = {}) {
  const input = rawInput && typeof rawInput === 'object' ? { ...rawInput } : {};
  const lower = String(rawName ?? 'tool').toLowerCase();

  if (['read', 'read_file', 'view_file', 'view_file_outline', 'view_code_item', 'fs_read'].includes(lower)) {
    return ['Read', { ...input, file_path: input.file_path ?? input.path ?? input.Path ?? input.AbsolutePath ?? input.target_file }];
  }
  if (['write', 'write_file', 'write_to_file', 'create_file', 'fs_write'].includes(lower)) {
    return ['Write', { ...input, file_path: input.file_path ?? input.path ?? input.Path ?? input.TargetFile, content: input.content ?? input.Content ?? input.CodeContent ?? '' }];
  }
  if (['edit', 'edit_file', 'replace_file_content', 'multi_replace_file_content', 'apply_patch', 'patch', 'multiedit'].includes(lower)) {
    return [
      'Edit',
      {
        ...input,
        file_path: input.file_path ?? input.path ?? input.Path ?? input.TargetFile ?? input.patch_path,
        old_string: input.old_string ?? input.Target ?? input.TargetContent ?? '',
        new_string: input.new_string ?? input.Replacement ?? input.ReplacementContent ?? input.patch ?? '',
      },
    ];
  }
  if (['bash', 'shell', 'exec_command', 'run_command', 'command_status', 'terminal'].includes(lower)) {
    const cmd = Array.isArray(input.command)
      ? input.command.join(' ')
      : (input.command ?? input.cmd ?? input.CommandLine ?? input.Input ?? '');
    return ['Bash', { ...input, command: String(cmd), description: input.description ?? input.toolSummary }];
  }
  if (['grep', 'grep_search', 'ripgrep', 'search_files'].includes(lower)) {
    return ['Grep', { ...input, pattern: input.pattern ?? input.query ?? input.Query ?? input.SearchPath }];
  }
  if (['glob', 'find_by_name', 'list_dir', 'ls', 'list'].includes(lower)) {
    return ['Glob', { ...input, pattern: input.pattern ?? input.Pattern ?? input.path ?? input.DirectoryPath ?? input.SearchDirectory }];
  }
  if (['websearch', 'web_search', 'search_web'].includes(lower)) {
    return ['WebSearch', { ...input, query: input.query ?? input.Query }];
  }
  if (['webfetch', 'web_fetch', 'read_url_content', 'fetch'].includes(lower)) {
    return ['WebFetch', { ...input, url: input.url ?? input.Url }];
  }
  if (['todowrite', 'update_steps', 'update_plan', 'todoread'].includes(lower)) {
    return ['TodoWrite', input];
  }
  if (['askuserquestion', 'ask_question', 'request_user_input'].includes(lower)) {
    return ['AskUserQuestion', input];
  }
  if (['agent', 'task', 'invoke_subagent', 'swarm', 'spawn_agent'].includes(lower)) {
    const description = input.description ?? input.Role ?? input.brief ?? input.subagent_type ?? input.agent_type ?? input.name ?? 'Subagent';
    const agentName = input.name ?? input.Role ?? input.subagent_type ?? input.agent_type ?? input.TypeName ?? 'Helper';
    const prompt = input.prompt ?? input.Prompt ?? input.message ?? input.brief ?? '';
    return ['Agent', { ...input, description, name: agentName, ...(prompt && { prompt }) }];
  }
  return [rawName || 'tool', input];
}

/** Emit canonical `agent.spawn` + `agent.spawned` event pair for a 3D subagent helper. */
export function buildSubagentSpawnEvents({
  t = Date.now(),
  toolUseId,
  agentId = `sub_${toolUseId}`,
  name = 'Helper',
  description = 'Subagent',
  prompt = '',
  type = 'subagent',
} = {}) {
  return [
    {
      t,
      e: 'agent.spawn',
      d: trim({
        toolUseId,
        description: cut(String(description || name || 'Subagent'), 140),
        ...(prompt && { prompt: cut(String(prompt), 300) }),
        type: String(type || 'subagent'),
        name: cut(String(name || description || 'Helper'), 60),
      }),
    },
    { t: t + 1, e: 'agent.spawned', d: { toolUseId, agentId } },
  ];
}

/** Emit canonical `agent.report` so a spawned 3D subagent reports back and leaves cleanly. */
export function buildSubagentReportEvent({
  t = Date.now(),
  agentId,
  status = 'completed',
  text = '',
} = {}) {
  return {
    t,
    e: 'agent.report',
    d: trim({
      agentId,
      status: status === 'stopped' || status === 'failed' ? status : 'completed',
      text: cut(String(text ?? ''), 800),
    }),
  };
}

/** Synthesize minimal structuredPatch/result payload so Read/Edit/Bash diffs render cleanly. */
export function buildToolResult(canonicalName, input, rawResult = null) {
  if (rawResult && typeof rawResult === 'object') return rawResult;
  if (canonicalName === 'Edit' && input.file_path) {
    const oldLines = String(input.old_string ?? '').split('\n').filter(Boolean).slice(0, 12);
    const newLines = String(input.new_string ?? '').split('\n').filter(Boolean).slice(0, 12);
    return {
      structuredPatch: [{ newStart: 1, lines: [...oldLines.map((l) => `-${l}`), ...newLines.map((l) => `+${l}`)] }],
    };
  }
  if (canonicalName === 'Write' && input.file_path) {
    return { type: 'create' };
  }
  if (canonicalName === 'Bash' && typeof rawResult === 'string') {
    return { stdout: cut(rawResult, 1200) };
  }
  return typeof rawResult === 'string' ? { stdout: cut(rawResult, 1200) } : {};
}

/** Accumulate canonical history rows, modified files, created outputs, and context usage. */
export class HistoryAccumulator {
  constructor(now = Date.now()) {
    this.now = now;
    this.rows = [];
    this.files = new Map();
    this.made = new Map();
    this.lastContext = null;
  }

  addUser(text, t = this.now) {
    if (!text) return;
    this.rows.push({ who: 'you', text: cut(text, 2000), ago: Math.max(0, (this.now - t) / 60000) });
  }

  addAssistant(text, t = this.now, maxLen = 6000) {
    if (!text) return;
    this.rows.push({ who: 'claude', text: cut(text, maxLen), ago: Math.max(0, (this.now - t) / 60000) });
  }

  addTool(name, input, rawResult = null, t = this.now) {
    const result = buildToolResult(name, input, rawResult);
    this.rows.push({ who: 'do', tool: name, input: trim(input, 800), result: trim(result, 800) });
    if (input?.file_path && (name === 'Write' || name === 'Edit')) {
      this.files.set(input.file_path, {
        path: input.file_path,
        plus: 1,
        minus: 0,
        ...(name === 'Write' && { isNew: true }),
      });
      if (name === 'Write') this.made.set(input.file_path, { path: input.file_path, at: t });
    }
  }

  setContext(context) {
    if (context) this.lastContext = context;
  }

  toBundle(meta) {
    return buildCanonicalHistoryBundle({
      ...meta,
      rows: this.rows,
      files: [...this.files.values()],
      made: [...this.made.values()],
      context: this.lastContext,
    });
  }
}

/** Locate the active world server metadata (`live.json`) across known world directories. */
export function readLiveWorld(home = homedir()) {
  for (const dir of ['.agent-office-world', '.anti-office-world']) {
    const worldDir = join(home, dir);
    const file = join(worldDir, 'live.json');
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isInteger(raw?.port) && typeof raw?.key === 'string') return { ...raw, dir: worldDir };
    } catch {
      // Try fallback directory
    }
  }
  return null;
}

/** Atomically claim and parse pending inbox messages for `canonicalId`, removing the temp file. */
export function drainInboxFile(worldDir, canonicalId) {
  const safeId = String(canonicalId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!worldDir || !safeId) return [];
  const file = join(worldDir, 'inbox', `${safeId}.jsonl`);
  if (!existsSync(file)) return [];
  const tmp = `${file}.take-${process.pid}`;
  try {
    renameSync(file, tmp);
    let raw = '';
    try {
      raw = readFileSync(tmp, 'utf8');
    } finally {
      try {
        unlinkSync(tmp);
      } catch {
        // Ignore cleanup failure
      }
    }
    return parseJsonlText(raw);
  } catch {
    return [];
  }
}
