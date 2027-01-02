import { spawn } from 'node:child_process';
import {
  closeSync,
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { pickFolderDialogAsync } from '../launcher.mjs';
import { isContainedPath, realLocalPath, sendJson } from './helpers.mjs';

const PIC_MAX = 20 * 1024 * 1024;
const TEXT_MAX = 256 * 1024;
const CLIP_MAX = 1024 * 1024;

const PICS = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const CLIPS = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
};

const TEXT_RE =
  /^[^.].*\.(md|mdx|markdown|txt|log|csv|tsv|rst|tex|json|jsonl|xml|ya?ml|toml|ini|html?|css|scss|tsx?|jsx|vue|svelte|c|h|cc|cpp|hpp|cs|java|kt|go|rs|rb|php|swift|lua|sql|mjs|cjs|py|sh)$/i;

const ASSET_RE =
  /^\/((src|lib(\/[a-zA-Z0-9@][a-zA-Z0-9@._-]*)+)\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(m?js|css|woff2)|hero\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.vrm)$/;

const WIN_SHELL_META_RE = /[\x00-\x20\x7f"&|<>^%()]/;

/** Read only the GLB JSON chunk metadata from a .vrm file without loading binary buffers. */
function readVrmMeta(filePath) {
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const header = Buffer.allocUnsafe(20);
    if (readSync(fd, header, 0, 20, 0) < 20) return {};
    if (header.toString('ascii', 0, 4) !== 'glTF') return {};
    const jsonLen = header.readUInt32LE(12);
    if (!jsonLen || jsonLen > 2 * 1024 * 1024 || header.toString('ascii', 16, 20) !== 'JSON') return {};
    const jsonBuf = Buffer.allocUnsafe(jsonLen);
    if (readSync(fd, jsonBuf, 0, jsonLen, 20) < jsonLen) return {};
    const parsed = JSON.parse(jsonBuf.toString('utf8'));
    const v0 = parsed?.extensions?.VRM?.meta;
    const v1 = parsed?.extensions?.VRMC_vrm?.meta;
    return {
      name: String(v1?.name || v0?.title || '').trim(),
      author: String((Array.isArray(v1?.authors) ? v1.authors.join(', ') : '') || v0?.author || '').trim(),
      license: String(v0?.licenseName || (v1 ? 'VRM 1.0' : '')).trim(),
    };
  } catch {
    return {};
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function readPluginVersion(dir) {
  try {
    const raw = readFileSync(join(dir, 'plugin.json'), 'utf8');
    const json = JSON.parse(raw);
    if (json.name !== 'anti-office') return null;
    return typeof json.version === 'string' ? json.version : '0.1.0';
  } catch {
    return null;
  }
}

function compareVersions(a, b) {
  const pa = String(a ?? '0.0.0').split('.').map(Number);
  const pb = String(b ?? '0.0.0').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function revealInOS(targetPath) {
  if (process.platform === 'darwin') {
    spawn('open', ['-R', targetPath], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('explorer.exe', [`/select,${targetPath}`], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [resolve(targetPath, '..')], { detached: true, stdio: 'ignore' }).unref();
  }
}

function openUrlInOS(url) {
  if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function readTextPrefix(file, maxBytes) {
  const total = statSync(file).size;
  const sliceLen = Math.min(total, maxBytes);
  const buf = Buffer.allocUnsafe(sliceLen);
  let bytesRead = 0;
  if (sliceLen > 0) {
    const fd = openSync(file, 'r');
    try {
      while (bytesRead < sliceLen) {
        const n = readSync(fd, buf, bytesRead, sliceLen - bytesRead, bytesRead);
        if (n <= 0) break;
        bytesRead += n;
      }
    } finally {
      closeSync(fd);
    }
  }
  const slice = bytesRead === sliceLen ? buf : buf.subarray(0, bytesRead);
  return { total, slice };
}

export function handlePublicStaticRoute({ req, res, url, pathname, rand, sketchDir, realSketchDir }) {
  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    if (!url.searchParams.has('demo') && !url.searchParams.has('shot')) {
      const next = new URLSearchParams(url.searchParams);
      next.set('demo', 'live');
      res.writeHead(302, { Location: `/?${next.toString()}` });
      res.end();
      return true;
    }
    const nonce = rand(16);
    let html = readFileSync(join(sketchDir, 'index.html'), 'utf8');
    html = html
      .replace(/<title>.*?<\/title>/, '<title>The Agent Office</title>')
      .replace(/<script(?=[ >])/g, `<script nonce="${nonce}"`);
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; frame-src 'self'; script-src 'nonce-${nonce}' 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self' data: blob:`,
    );
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return true;
  }

  if (req.method === 'GET' && ASSET_RE.test(pathname)) {
    const realFile = realLocalPath(resolve(realSketchDir, pathname.slice(1)));
    if (!realFile || !isContainedPath(realFile, realSketchDir)) {
      res.writeHead(404).end();
      return true;
    }
    const body = readFileSync(realFile);
    if (pathname.startsWith('/lib/')) {
      res.setHeader('Cache-Control', 'max-age=31536000, immutable');
    }
    const ext = extname(realFile).toLowerCase();
    const type =
      ext === '.css'
        ? 'text/css; charset=utf-8'
        : ext === '.js' || ext === '.mjs'
          ? 'text/javascript; charset=utf-8'
          : ext === '.vrm'
            ? 'application/octet-stream'
            : 'font/woff2';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
    res.end(body);
    return true;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(404).end();
    return true;
  }

  return false;
}

export async function handleFileRoute({
  req,
  res,
  url,
  pathname,
  sketchDir,
  realHomeDir,
  pluginSrc,
  pluginDst,
  rootDir,
  watcher,
  options,
}) {
  const rawPathParam = url.searchParams.get('p') ?? '';

  if (pathname === '/pic') {
    const file = realLocalPath(rawPathParam);
    const type = file ? PICS[extname(file).toLowerCase()] : null;
    if (!file || !type) {
      res.writeHead(404).end();
      return true;
    }
    const st = statSync(file);
    if (!st.isFile() || st.size > PIC_MAX) {
      res.writeHead(404).end();
      return true;
    }
    const buf = readFileSync(file);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length });
    res.end(buf);
    return true;
  }

  if (pathname === '/media') {
    const file = realLocalPath(rawPathParam);
    const type = file ? CLIPS[extname(file).toLowerCase()] : null;
    if (!file || !type) {
      res.writeHead(404).end();
      return true;
    }
    const st = statSync(file);
    if (!st.isFile()) {
      res.writeHead(404).end();
      return true;
    }
    const total = st.size;
    const range = req.headers.range ?? '';
    if (total === 0) {
      if (range) {
        res.writeHead(416, { 'Content-Range': 'bytes */0' }).end();
      } else {
        res.writeHead(200, { 'Accept-Ranges': 'bytes', 'Content-Length': 0, 'Content-Type': type }).end();
      }
      return true;
    }

    let from = 0;
    let to = total - 1;
    const m = /^bytes=(\d{1,18})-(\d{0,18})$|^bytes=-(\d{1,18})$/.exec(range);
    if (m) {
      if (m[3]) from = Math.max(0, total - Number(m[3]));
      else {
        from = Number(m[1]);
        if (m[2]) to = Math.min(to, Number(m[2]));
      }
      if (from > to) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end();
        return true;
      }
      to = Math.min(to, from + CLIP_MAX - 1);
      res.writeHead(206, {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${from}-${to}/${total}`,
        'Content-Length': to - from + 1,
        'Content-Type': type,
      });
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': total,
        'Content-Type': type,
      });
    }
    const stream = createReadStream(file, { start: from, end: to });
    const destroyStream = () => {
      if (!stream.destroyed) stream.destroy();
    };
    res.on('close', destroyStream);
    stream.on('error', () => {
      destroyStream();
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    });
    stream.pipe(res);
    return true;
  }

  if (pathname === '/read') {
    const file = realLocalPath(rawPathParam);
    if (!file) {
      res.writeHead(isAbsolute(rawPathParam) ? 410 : 415).end();
      return true;
    }
    if (!TEXT_RE.test(basename(file)) || isContainedPath(file, realHomeDir)) {
      res.writeHead(415).end();
      return true;
    }
    const { total, slice } = readTextPrefix(file, TEXT_MAX);
    const isUtf16 = slice.length > 1 && ((slice[0] === 0xff && slice[1] === 0xfe) || (slice[0] === 0xfe && slice[1] === 0xff));
    if (!isUtf16 && slice.includes(0)) {
      res.writeHead(415).end();
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': slice.length,
      'X-Size': String(total),
    });
    res.end(slice);
    return true;
  }

  if (pathname === '/show' && req.method === 'POST') {
    const file = realLocalPath(rawPathParam);
    if (!file) {
      res.writeHead(404).end();
      return true;
    }
    revealInOS(file);
    res.writeHead(204).end();
    return true;
  }

  if (pathname === '/open' && req.method === 'POST') {
    const targetUrl = url.searchParams.get('u') ?? '';
    if (!targetUrl || targetUrl.length > 4096 || WIN_SHELL_META_RE.test(targetUrl)) {
      res.writeHead(400).end();
      return true;
    }
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      res.writeHead(400).end();
      return true;
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || WIN_SHELL_META_RE.test(parsed.href)) {
      res.writeHead(400).end();
      return true;
    }
    openUrlInOS(parsed.href);
    res.writeHead(204).end();
    return true;
  }

  if (pathname === '/pick-dir' && req.method === 'POST') {
    const picked = await (options.pickFolder ? options.pickFolder() : pickFolderDialogAsync());
    sendJson(res, 200, picked);
    return true;
  }

  if (pathname === '/providers') {
    if (req.method === 'POST' && url.searchParams.get('do') === 'install-opencode') {
      const dstDir = join(homedir(), '.config', 'opencode', 'plugins');
      const src = join(rootDir, 'plugins', 'opencode', 'the-agent-office.js');
      if (existsSync(src)) {
        mkdirSync(dstDir, { recursive: true });
        cpSync(src, join(dstDir, 'the-agent-office.js'));
      }
    }
    sendJson(res, 200, watcher.getProviderSummary());
    return true;
  }

  if (pathname === '/avatars') {
    const heroDir = join(sketchDir, 'hero');
    const avatars = [];
    try {
      for (const entry of readdirSync(heroDir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.vrm$/i.test(entry.name)) continue;
        const id = entry.name.replace(/\.vrm$/i, '');
        const info = readVrmMeta(join(heroDir, entry.name));
        avatars.push({
          id,
          file: `./hero/${entry.name}`,
          name: info.name || id,
          author: info.author || '',
          license: info.license || '',
        });
      }
    } catch {
      // Ignore missing hero dir
    }
    sendJson(res, 200, { avatars });
    return true;
  }

  if (pathname === '/mod') {
    const getModStatus = () => {
      const ours = readPluginVersion(pluginSrc);
      const have = readPluginVersion(pluginDst);
      const geminiExists = existsSync(join(homedir(), '.gemini'));
      let state;
      if (!ours) state = 'gone';
      else if (!have && existsSync(pluginDst) && readdirSync(pluginDst).length > 0) state = 'other';
      else if (!have) state = 'none';
      else if (compareVersions(have, ours) >= 0) state = 'ok';
      else state = 'old';
      return { state, at: pluginDst, claude: geminiExists, version: have, latest: ours };
    };
    if (req.method === 'POST') {
      const action = url.searchParams.get('do');
      if (action === 'put') {
        const st = getModStatus();
        if (st.state === 'none' || st.state === 'old') {
          mkdirSync(join(homedir(), '.gemini', 'config', 'plugins'), { recursive: true });
          const tmp = `${pluginDst}.new-${Date.now()}`;
          cpSync(pluginSrc, tmp, { recursive: true });
          if (existsSync(pluginDst)) rmSync(pluginDst, { recursive: true, force: true });
          renameSync(tmp, pluginDst);
        }
      } else if (action === 'show' && existsSync(pluginDst)) {
        revealInOS(pluginDst);
      }
    }
    sendJson(res, 200, getModStatus());
    return true;
  }

  return false;
}
