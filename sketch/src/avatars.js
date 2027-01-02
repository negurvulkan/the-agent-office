// Avatar catalog & provider mapping for The Agent Office.
// Bundled models live under ./hero/*.vrm; custom .vrm files dropped there are also discovered via /avatars.

export const PROVIDER_DEFAULT_AVATAR = {
  antigravity: 'mira',
  claude: 'claude-chan',
  codex: 'cyberpal',
  opencode: 'botbunny',
};

export const DEFAULT_AVATAR_ID = 'claude-chan';

export const BUILTIN_AVATARS = [
  {
    id: 'claude-chan',
    name: 'Claude-chan',
    file: './hero/claude-chan.vrm',
    provider: 'claude',
    license: 'CC BY-NC-SA 4.0',
    author: 'lazy088 / ZipZipPipe',
  },
  {
    id: 'mira',
    name: 'Mira',
    file: './hero/mira.vrm',
    provider: 'antigravity',
    license: 'VRM 1.0 Free Sample',
    author: 'pixiv Inc.',
  },
  {
    id: 'cyberpal',
    name: 'Cyberpal',
    file: './hero/cyberpal.vrm',
    provider: 'codex',
    license: 'CC0',
    author: 'Polygonal Mind / Open Source Avatars',
  },
  {
    id: 'botbunny',
    name: 'BotBunny',
    file: './hero/botbunny.vrm',
    provider: 'opencode',
    license: 'CC0',
    author: 'Polygonal Mind / Open Source Avatars',
  },
  {
    id: 'agnes',
    name: 'Agnes',
    file: './hero/agnes.vrm',
    provider: '',
    license: 'CC0',
    author: 'Polygonal Mind / Open Source Avatars',
  },
  {
    id: 'olivia',
    name: 'Olivia',
    file: './hero/olivia.vrm',
    provider: '',
    license: 'CC0',
    author: 'Polygonal Mind (100Avatars)',
  },
];

const BUILTIN_BY_ID = new Map(BUILTIN_AVATARS.map(a => [a.id, a]));
const SAFE_AVATAR_FILE = /^\.\/hero\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.vrm$/;
const isValidAvatarFile = f => typeof f === 'string' && SAFE_AVATAR_FILE.test(f) && !f.includes('..');

export function mergeAvatarList(extra = []) {
  const byId = new Map(BUILTIN_AVATARS.map(a => [a.id, { ...a }]));
  for (const item of extra) {
    if (!item || !item.id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(item.id)) continue;
    if (item.file != null && !isValidAvatarFile(item.file)) continue;
    const prev = byId.get(item.id);
    if (prev) {
      byId.set(item.id, {
        ...prev,
        ...item,
        id: prev.id,
        file: prev.file,
        name: prev.name || item.name,
      });
    } else {
      byId.set(item.id, {
        id: item.id,
        name: item.name || item.id,
        file: isValidAvatarFile(item.file) ? item.file : `./hero/${item.id}.vrm`,
        provider: '',
        license: item.license || 'Custom VRM',
        author: item.author || '',
      });
    }
  }
  return [...byId.values()];
}

export function resolveAvatarEntry(list, id) {
  const pool = Array.isArray(list) && list.length ? list : BUILTIN_AVATARS;
  return pool.find(a => a.id === id)
    ?? BUILTIN_BY_ID.get(id)
    ?? pool.find(a => a.id === DEFAULT_AVATAR_ID)
    ?? BUILTIN_AVATARS[0];
}

export function providerDefaultAvatar(providerId) {
  return PROVIDER_DEFAULT_AVATAR[providerId] ?? DEFAULT_AVATAR_ID;
}

export async function discoverAvatars() {
  try {
    const r = await fetch('/avatars', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!r.ok) return [...BUILTIN_AVATARS];
    const data = await r.json();
    return mergeAvatarList(data?.avatars ?? []);
  } catch {
    return [...BUILTIN_AVATARS];
  }
}
