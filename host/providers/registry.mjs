/**
 * Canonical registry of AI coding providers supported by The Agent Office.
 * Keeps prefixing, floor defaults, accent colors, and local discovery uniform.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const PROVIDERS = {
  antigravity: {
    id: 'antigravity',
    prefix: 'ag',
    name: 'Antigravity',
    short: 'AG',
    accent: '#FC8416',
    layout: 'a',
    canReply: true,
    appName: 'Antigravity',
  },
  claude: {
    id: 'claude',
    prefix: 'cc',
    name: 'Claude Code',
    short: 'CC',
    accent: '#D97757',
    layout: 'b',
    canReply: true,
    appName: 'Terminal',
  },
  codex: {
    id: 'codex',
    prefix: 'cx',
    name: 'Codex CLI',
    short: 'CX',
    accent: '#10A37F',
    layout: 'c',
    canReply: true,
    appName: 'Terminal',
  },
  opencode: {
    id: 'opencode',
    prefix: 'oc',
    name: 'OpenCode',
    short: 'OC',
    accent: '#6366F1',
    layout: 'd',
    canReply: false,
    appName: 'Terminal',
  },
};

const BY_PREFIX = new Map(Object.values(PROVIDERS).map((p) => [p.prefix, p]));

export function getProvider(idOrPrefix) {
  return PROVIDERS[idOrPrefix] ?? BY_PREFIX.get(idOrPrefix) ?? PROVIDERS.antigravity;
}

/**
 * Normalize a session id to `<prefix>_<raw>` while avoiding double-prefixing.
 * Existing unprefixed IDs default to `hintProvider` (antigravity for legacy hooks).
 */
export function normalizeSessionId(rawId, hintProvider = 'antigravity') {
  const clean = String(rawId ?? 'default')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_');
  const m = /^(ag|cc|cx|oc)_(.+)$/.exec(clean);
  if (m) {
    return { id: clean, rawId: m[2], provider: getProvider(m[1]) };
  }
  const provider = getProvider(hintProvider);
  return { id: `${provider.prefix}_${clean}`, rawId: clean, provider };
}

/** Check which providers have local state directories or hooks on this machine. */
export function detectInstalledProviders(home = homedir()) {
  const opencodeData = process.env.OPENCODE_DATA || join(home, '.local', 'share', 'opencode');
  const opencodeCfg = join(home, '.config', 'opencode');
  return [
    {
      ...PROVIDERS.antigravity,
      detected: existsSync(join(home, '.gemini')),
      hookInstalled: existsSync(join(home, '.gemini', 'config', 'plugins', 'anti-office', 'hooks', 'bridge.mjs'))
        || existsSync(join(home, '.gemini', 'config', 'plugins', 'the-agent-office', 'hooks', 'bridge.mjs')),
      location: '~/.gemini/',
    },
    {
      ...PROVIDERS.claude,
      detected: existsSync(join(home, '.claude')),
      hookInstalled: existsSync(join(home, '.claude', 'settings.json')),
      location: '~/.claude/projects/',
    },
    {
      ...PROVIDERS.codex,
      detected: existsSync(join(home, '.codex')),
      hookInstalled: existsSync(join(home, '.codex', 'hooks.json')) || existsSync(join(home, '.codex', 'config.toml')),
      location: '~/.codex/sessions/',
    },
    {
      ...PROVIDERS.opencode,
      detected: existsSync(join(opencodeData, 'opencode.db')) || existsSync(opencodeCfg),
      hookInstalled: existsSync(join(opencodeCfg, 'plugins', 'the-agent-office.js')),
      location: '~/.local/share/opencode/opencode.db',
    },
  ];
}
