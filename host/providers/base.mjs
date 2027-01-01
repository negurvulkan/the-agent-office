/**
 * Shared helpers for normalizing provider conversations into canonical
 * The Agent Office NDJSON events and replay bundles.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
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
    return ['Agent', { ...input, description: input.description ?? input.Role ?? input.brief ?? input.name, name: input.name ?? input.Role ?? input.TypeName }];
  }
  return [rawName || 'tool', input];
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
