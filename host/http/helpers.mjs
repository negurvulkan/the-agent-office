import { timingSafeEqual } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const BODY_MAX = 6 * 1024 * 1024;
export const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,96}$/;

const IS_CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

/** Constant-time string comparison for secrets and tokens. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

export function readBody(req, limit = BODY_MAX) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        req.pause();
        rejectBody(Object.assign(new Error('Body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolveBody(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      rejectBody(err);
    });
  });
}

export function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export async function readJson(req, res, limit, { allowEmpty = true, errorBody = { ok: false, error: 'invalid_json' } } = {}) {
  const body = await readBody(req, limit);
  if (!allowEmpty && !body) {
    if (errorBody) sendJson(res, 400, errorBody);
    else res.writeHead(400).end();
    return null;
  }
  try {
    return { data: JSON.parse(allowEmpty ? (body || '{}') : body) };
  } catch {
    if (errorBody) sendJson(res, 400, errorBody);
    else res.writeHead(400).end();
    return null;
  }
}

export function normalizeContainmentPath(p) {
  return IS_CASE_INSENSITIVE_FS ? p.toLowerCase() : p;
}

/** Verify `realTarget` stays inside `realRoot` after symlink resolution. */
export function isContainedPath(realTarget, realRoot) {
  const target = normalizeContainmentPath(realTarget);
  const root = normalizeContainmentPath(realRoot);
  const rel = relative(root, target);
  if (rel === '') return true;
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  const prefix = root.endsWith(sep) ? root : root + sep;
  return target.startsWith(prefix);
}

/** Resolve an absolute local path and verify it points to an existing regular file. */
export function realLocalPath(p) {
  if (!p || typeof p !== 'string') return null;
  const cleaned = p.trim();
  if (!cleaned || /[\x00-\x1f]/.test(cleaned)) return null;
  if (!isAbsolute(cleaned) && !/^[A-Za-z]:[\\/]/.test(cleaned)) return null;
  try {
    const real = realpathSync(resolve(cleaned));
    return statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

export function realDirPath(dir) {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
}
