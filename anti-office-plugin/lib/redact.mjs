/**
 * Secret masking and payload trimming for Anti-Office.
 * Ported from claude-office (MIT License, Copyright (c) 2026 lazy088).
 */

export const TEXT_MAX = 3000;
export const LIST_MAX = 60;
const DEPTH_MAX = 8;
const LOOK_AHEAD = 6000;

export const COVERED = '[hidden]';

const DROP = new Set([
  'transcriptPath',
  'transcript_path',
  'agent_transcript_path',
  'artifactDirectoryPath',
  'session_id',
  'originalFile',
]);

const ENDS = new Set(['stdout', 'stderr', 'error', 'content']);

export const SECRET_NAME =
  /passw|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|authorization|cookie|credential/i;

const KEY_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /(?:github_pat_|gh[pousr]_|glpat-|xox[abprs]-|AKIA|ASIA|AIza|eyJ)[A-Za-z0-9_\-.]{12,}/g,
  /(?:npm_|hf_|gsk_|xai-)[A-Za-z0-9]{20,}/g,
  /(?<=^|[^A-Za-z0-9]|\\[nrt])sk-[A-Za-z0-9_\-]{16,}/g,
  /(bearer\s+)[A-Za-z0-9_\-.=+/]{12,}/gi,
];

/** Mask known secret patterns in `s`, starting from index `from`. */
export function cover(s, from = 0) {
  const str = String(s ?? '');
  const found = KEY_SHAPES.flatMap((shape) =>
    [...str.matchAll(shape)].map((m) => [
      m.index + (m[1]?.length ?? 0),
      m.index + m[0].length,
    ]),
  ).sort((a, b) => a[0] - b[0]);

  let out = '';
  let at = from;
  for (const [start, end] of found) {
    if (end <= at) continue;
    out += str.slice(at, Math.max(start, at)) + COVERED;
    at = end;
  }
  return out + str.slice(at);
}

const isBlob = (s) =>
  s.startsWith('data:') || (s.length > 400 && /^[A-Za-z0-9+/=_-]+$/.test(s.slice(0, 400)));

const HALF_END = /[A-Za-z0-9_\-.=+/~]+$/;
const HALF_START = /^[A-Za-z0-9_\-.=+/~]+/;

export function cut(s, max = TEXT_MAX) {
  const str = String(s ?? '');
  if (isBlob(str)) return `[data, ${str.length} characters]`;
  if (str.length <= max) return cover(str);
  const head = cover(str.slice(0, max + LOOK_AHEAD)).slice(0, max).replace(HALF_END, '');
  const lines = str.replace(/\n$/, '').split('\n').length;
  return `${head}…[${str.length} characters${lines > 1 ? `, ${lines} lines` : ''}]`;
}

export function ends(s, max = TEXT_MAX) {
  const str = String(s ?? '');
  if (str.length <= max || isBlob(str)) return cut(str, max);
  const tail = cover(str.slice(-(max + LOOK_AHEAD))).slice(-Math.round(max * 0.7)).replace(HALF_START, '');
  return `${cut(str, Math.round(max * 0.3))}\n${tail}`;
}

export function trim(value, max = TEXT_MAX, name = '', depth = 0, isSecret = false) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (isSecret && value !== '') return COVERED;
    return ENDS.has(name) ? ends(value, max) : cut(value, max);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'object') return String(value).slice(0, 80);
  if (depth >= DEPTH_MAX) return '[…]';
  if (Array.isArray(value)) {
    return value.slice(0, LIST_MAX).map((item) => trim(item, max, name, depth + 1, isSecret));
  }
  const out = {};
  if (Array.isArray(value.lines) && value.lines.length > LIST_MAX) {
    out.plus = value.lines.filter((line) => String(line).startsWith('+')).length;
    out.minus = value.lines.filter((line) => String(line).startsWith('-')).length;
  }
  let count = 0;
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || DROP.has(key)) continue;
    if (++count > LIST_MAX) break;
    const isAnswer = name === 'answers';
    out[isAnswer ? cover(key) : cut(key, 120)] = trim(
      item,
      max,
      key,
      depth + 1,
      isSecret || (!isAnswer && SECRET_NAME.test(key)),
    );
  }
  return out;
}
