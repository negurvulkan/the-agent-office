/**
 * Translates Antigravity hook payloads and transcript.jsonl entries into
 * the Anti-Office / Claude-Office NDJSON event protocol expected by sketch/src/translate.js.
 */

import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { cut, trim } from './redact.mjs';

const STEP_STATUS_MAP = {
  pending: 'pending',
  in_progress: 'in_progress',
  done: 'completed',
  skipped: 'completed',
  failed: 'pending',
};

/** Extract clean user prompt text from Antigravity USER_INPUT wrapper tags. */
export function cleanUserInput(raw) {
  const s = String(raw ?? '').trim();
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  if (m) return m[1].trim();
  return s
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim();
}

/** Normalize Antigravity tool args into the canonical shape expected by translate.js. */
export function normalizeToolArgs(name, rawArgs) {
  const a = rawArgs && typeof rawArgs === 'object' ? { ...rawArgs } : {};
  switch (name) {
    case 'read_file':
    case 'view_file':
    case 'view_file_outline':
    case 'view_code_item':
      return { ...a, file_path: a.file_path ?? a.Path ?? a.AbsolutePath };
    case 'write_file':
    case 'write_to_file':
      return {
        ...a,
        file_path: a.file_path ?? a.Path ?? a.TargetFile,
        content: a.content ?? a.Content ?? a.CodeContent,
      };
    case 'edit_file':
    case 'replace_file_content':
    case 'multi_replace_file_content':
      return {
        ...a,
        file_path: a.file_path ?? a.Path ?? a.TargetFile,
        old_string: a.old_string ?? a.Target ?? a.TargetContent,
        new_string: a.new_string ?? a.Replacement ?? a.ReplacementContent,
      };
    case 'run_command':
    case 'command_status':
    case 'send_command_input':
      return {
        ...a,
        command: a.command ?? a.CommandLine ?? a.Input ?? (a.CommandId ? `status ${a.CommandId}` : ''),
        description: a.description ?? a.toolSummary,
      };
    case 'grep_search':
      return { ...a, pattern: a.pattern ?? a.Query ?? a.SearchPath };
    case 'find_by_name':
    case 'list_dir':
      return { ...a, pattern: a.pattern ?? a.Pattern ?? a.DirectoryPath ?? a.SearchDirectory };
    case 'search_web':
      return { ...a, query: a.query ?? a.Query };
    case 'read_url_content':
      return { ...a, url: a.url ?? a.Url };
    case 'update_steps':
      return {
        todos: (Array.isArray(a.steps) ? a.steps : []).map((s) => ({
          content: s?.title ?? s?.content ?? '',
          status: STEP_STATUS_MAP[s?.status] ?? 'pending',
        })),
      };
    case 'ask_question':
      return {
        questions: (Array.isArray(a.questions) ? a.questions : []).map((q, idx) => ({
          header: q?.header ?? `Q${idx + 1}`,
          question: q?.question ?? '',
          multiSelect: !!q?.is_multi_select,
          options: (Array.isArray(q?.options) ? q.options : []).map((opt) =>
            typeof opt === 'string' ? { label: opt } : { label: opt?.label ?? String(opt) },
          ),
        })),
      };
    case 'invoke_subagent':
    case 'swarm':
      return {
        ...a,
        description: a.description ?? a.Role ?? a.brief ?? a.name ?? a.TypeName,
        prompt: a.prompt ?? a.Prompt ?? a.brief,
        name: a.name ?? a.Role ?? a.TypeName,
      };
    case 'run_workflow':
      return { ...a, name: a.name ?? a.Description, script: a.script ?? a.Script ?? '' };
    case 'send_message':
      return { ...a, to: a.to ?? a.Recipient };
    default:
      return a;
  }
}

/** Build a synthetic structuredPatch for file edits so the 3D desk/log shows +/- lines. */
export function buildEditResult(name, args) {
  if (name === 'write_file' || name === 'write_to_file') {
    if (args.Append) return { type: 'update' };
    return { type: args.Overwrite ? 'update' : 'create' };
  }
  if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content') {
    const edits = Array.isArray(args.Edits)
      ? args.Edits
      : Array.isArray(args.ReplacementChunks)
        ? args.ReplacementChunks.map((c) => ({ Target: c.TargetContent, Replacement: c.ReplacementContent }))
        : [{ Target: args.Target ?? args.TargetContent ?? args.old_string ?? '', Replacement: args.Replacement ?? args.ReplacementContent ?? args.new_string ?? '' }];

    const lines = [];
    for (const e of edits) {
      const del = String(e.Target ?? '').split('\n').filter((x, i, l) => !(i === l.length - 1 && x === ''));
      const add = String(e.Replacement ?? '').split('\n').filter((x, i, l) => !(i === l.length - 1 && x === ''));
      for (const l of del) lines.push('-' + l);
      for (const l of add) lines.push('+' + l);
    }
    return {
      structuredPatch: [{ newStart: 1, lines: lines.slice(0, 120) }],
    };
  }
  return {};
}

/** Parse transcript.jsonl text safely, skipping blank or partial lines. */
export function parseTranscriptLines(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // Ignore partial line mid-write
    }
  }
  return out;
}

/** Extract token count summary from a PLANNER_RESPONSE entry. */
export function extractUsage(entry) {
  const input = Number(entry?.input_tokens ?? 0);
  const cacheRead = Number(entry?.cache_read_tokens ?? 0);
  const output = Number(entry?.output_tokens ?? 0);
  const total = input + cacheRead + output;
  if (!total) return null;
  return {
    context: {
      tokens: input + cacheRead,
      window: 1000000,
    },
    usage: {
      input_tokens: input,
      cache_read_input_tokens: cacheRead,
      output_tokens: output,
    },
  };
}

/** Infer git/project root directory from a file path found in tool calls. */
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

/** Convert a raw model ID (e.g. "gemini-2.5-pro") into a human-readable display name. */
export function formatModelName(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s === 'auto') return '';
  const ACRONYMS = new Map([
    ['gpt', 'GPT'],
    ['o1', 'o1'],
    ['o3', 'o3'],
    ['o4', 'o4'],
    ['ai', 'AI'],
    ['vl', 'VL'],
    ['pro', 'Pro'],
    ['mini', 'Mini'],
    ['nano', 'Nano'],
    ['flash', 'Flash'],
    ['lite', 'Lite'],
    ['ultra', 'Ultra'],
    ['sonnet', 'Sonnet'],
    ['opus', 'Opus'],
    ['haiku', 'Haiku'],
    ['gemini', 'Gemini'],
    ['claude', 'Claude'],
  ]);
  const parts = s.split(/[-_]+/).filter(Boolean);
  const tierSet = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
  let tier = '';
  if (parts.length > 1 && tierSet.has(parts[parts.length - 1].toLowerCase())) {
    const t = parts.pop().toLowerCase();
    tier = t === 'xhigh' ? 'XHigh' : t[0].toUpperCase() + t.slice(1);
  }
  const formatted = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const low = p.toLowerCase();
    if (ACRONYMS.has(low)) {
      formatted.push(ACRONYMS.get(low));
    } else if (/^\d+$/.test(p) && /^\d+$/.test(parts[i + 1] ?? '') && formatted.length > 0 && !/^\d/.test(formatted[formatted.length - 1])) {
      // Join minor version pairs like "4-5" -> "4.5" after model family name, keep "gemini-4" -> "Gemini 4"
      if (parts.length - i === 2 && Number(parts[i]) >= 2 && Number(parts[i + 1]) <= 9) {
        formatted.push(`${p}.${parts[i + 1]}`);
        i++;
      } else {
        formatted.push(p);
      }
    } else if (/^\d/.test(p)) {
      formatted.push(p);
    } else {
      formatted.push(p[0].toUpperCase() + p.slice(1));
    }
  }
  const base = formatted.join(' ').replace(/\bGPT (\d)/, 'GPT-$1');
  return tier ? `${base} (${tier})` : base;
}

/** Extract a session title, workspace hint, and active model from transcript entries. */
export function summarizeTranscriptMeta(entries, fallbackRoot = '') {
  let title = '';
  let root = fallbackRoot && !fallbackRoot.endsWith('/.gemini') ? fallbackRoot : '';
  let lastTimestamp = 0;
  let status = 'idle';
  let model = '';

  for (const entry of entries) {
    const ts = Date.parse(entry?.created_at ?? '') || 0;
    if (ts > lastTimestamp) lastTimestamp = ts;

    if (!title && entry?.type === 'USER_INPUT') {
      const cleaned = cleanUserInput(entry.content);
      if (cleaned) {
        title = cleaned.replace(/\s+/g, ' ').slice(0, 60);
      }
    }
    if (!root && entry?.type === 'USER_INPUT') {
      const m = /Active Workspaces:\s*\n-\s*(\/[^\n]+)/.exec(String(entry.content ?? ''));
      if (m) root = m[1].trim();
    }
    if (entry?.type === 'PLANNER_RESPONSE') {
      if (entry.model) model = formatModelName(entry.model) || model;
      if (!root && Array.isArray(entry.tool_calls)) {
        for (const tc of entry.tool_calls) {
          const args = normalizeArgsObject(tc?.args);
          const candidate = args.Path ?? args.AbsolutePath ?? args.TargetFile ?? args.DirectoryPath ?? args.SearchDirectory ?? args.Cwd;
          const inferred = inferProjectRoot(candidate);
          if (inferred) {
            root = inferred;
            break;
          }
        }
      }
      if (Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0) status = 'busy';
      else if (entry.status === 'DONE') status = 'idle';
    }
  }
  return {
    title: title || (root ? basename(root) : 'Antigravity Session'),
    root,
    model,
    lastTimestamp,
    status,
  };
}

/**
 * Convert an array of Antigravity transcript.jsonl entries into a complete
 * `past` + `history` + `session.measure` + `past(on:false)` replay sequence
 * so Anti-Office immediately restores state when opened mid-conversation.
 */
export function buildHistoryBundle(sessionId, entries, meta = {}) {
  const now = Date.now();
  const rows = [];
  const files = new Map();
  const made = new Map();
  let lastUsage = null;
  let turnId = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const t = Date.parse(e?.created_at ?? '') || now;

    if (e?.type === 'USER_INPUT') {
      turnId++;
      files.clear();
      const text = cleanUserInput(e.content);
      if (text) rows.push({ who: 'you', text: cut(text, 2000), ago: Math.max(0, (now - t) / 60000) });
      continue;
    }

    if (e?.type === 'PLANNER_RESPONSE') {
      const u = extractUsage(e);
      if (u) lastUsage = u;

      if (e.thinking && typeof e.thinking === 'string') {
        const thought = e.thinking.trim();
        if (thought && (!Array.isArray(e.tool_calls) || e.tool_calls.length === 0)) {
          // Only surface standalone thoughts briefly in history if no text content
        }
      }

      if (Array.isArray(e.tool_calls) && e.tool_calls.length > 0) {
        const lot = `${turnId}_${i}`;
        for (let k = 0; k < e.tool_calls.length; k++) {
          const tc = e.tool_calls[k];
          const toolName = tc?.name ?? 'tool';
          const rawArgs = normalizeArgsObject(tc?.args);
          const normArgs = normalizeToolArgs(toolName, rawArgs);
          const patchRes = buildEditResult(toolName, rawArgs);
          const mappedTool =
            toolName === 'update_steps'
              ? 'TodoWrite'
              : toolName === 'ask_question'
                ? 'AskUserQuestion'
                : toolName === 'invoke_subagent' || toolName === 'swarm'
                  ? 'Agent'
                  : toolName;

          rows.push({
            who: 'do',
            tool: mappedTool,
            input: trim(normArgs, 800),
            result: trim(patchRes, 800),
            lot,
          });

          const filePath = normArgs.file_path;
          if (filePath && /^(write_file|write_to_file|edit_file|replace_file_content|multi_replace_file_content)$/.test(toolName)) {
            const isNew = /^(write_file|write_to_file)$/.test(toolName) && !rawArgs.Overwrite;
            const lines = patchRes.structuredPatch?.[0]?.lines ?? [];
            const plus = isNew
              ? String(normArgs.content ?? '').split('\n').length
              : lines.filter((l) => l.startsWith('+')).length;
            const minus = isNew ? 0 : lines.filter((l) => l.startsWith('-')).length;
            const prev = files.get(filePath);
            files.set(filePath, {
              path: filePath,
              plus: (prev?.plus ?? 0) + plus,
              minus: (prev?.minus ?? 0) + minus,
              ...(isNew && { isNew: true }),
            });
            if (/^(write_file|write_to_file)$/.test(toolName)) {
              made.set(filePath, { path: filePath, at: t });
            }
          }
        }
      }

      if (typeof e.content === 'string' && e.content.trim()) {
        rows.push({
          who: 'claude',
          text: cut(e.content.trim(), 6000),
          ago: Math.max(0, (now - t) / 60000),
        });
      }
    }
  }

  const trimmedRows = rows.slice(-160);
  const summary = summarizeTranscriptMeta(entries, meta.root);

  const out = [
    {
      t: now,
      e: 'past',
      d: trim({
        on: true,
        id: sessionId,
        title: meta.title || summary.title,
        root: meta.root || summary.root,
        repo: meta.root || summary.root,
        model: meta.model || summary.model,
        state: meta.status || summary.status,
        mail: true,
      }),
    },
    {
      t: now,
      e: 'history',
      d: {
        rows: trimmedRows,
        isShort: rows.length > trimmedRows.length,
        files: [...files.values()],
        made: [...made.values()],
      },
    },
  ];

  if (lastUsage) {
    out.push({
      t: now,
      e: 'session.measure',
      d: { context: lastUsage.context },
    });
  }

  out.push({ t: now, e: 'past', d: { on: false } });
  return out;
}

/** Parse tool_calls args which may be JSON-encoded strings in transcript.jsonl. */
export function normalizeArgsObject(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith('{') && v.endsWith('}')) || (v.startsWith('[') && v.endsWith(']'))) {
        try {
          out[k] = JSON.parse(v);
          continue;
        } catch {
          // Keep raw string
        }
      }
    }
    out[k] = v;
  }
  return out;
}
