// Safely detects local provider CLIs/apps and launches new agent sessions in a chosen folder.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { getProvider } from './providers/registry.mjs';

const BINARIES = {
  claude: 'claude',
  codex: 'codex',
  opencode: 'opencode',
};

const ANTIGRAVITY_APPS = [
  '/Applications/Antigravity.app',
  join(homedir(), 'Applications', 'Antigravity.app'),
];

/** POSIX single-quote escaping so paths and prompts cannot inject shell syntax. */
export function shellQuote(value) {
  return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

export function findBinary(name) {
  try {
    const out = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out) return out.split('\n')[0].trim();
  } catch {
    // Check common Homebrew / local user bin locations if PATH is minimal
  }
  const extra = [
    join(homedir(), '.local', 'bin', name),
    join(homedir(), '.npm-global', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
  ];
  return extra.find((p) => existsSync(p)) ?? null;
}

export function checkProviderBinary(providerId) {
  const prov = getProvider(providerId);
  if (prov.id === 'antigravity') {
    const appPath = ANTIGRAVITY_APPS.find((p) => existsSync(p));
    const cliPath = findBinary('antigravity') || findBinary('agy');
    return {
      provider: prov.id,
      available: !!(appPath || cliPath),
      binary: cliPath || appPath || 'Antigravity.app',
      kind: 'app',
    };
  }
  const bin = BINARIES[prov.id];
  const binPath = bin ? findBinary(bin) : null;
  return {
    provider: prov.id,
    available: !!binPath,
    binary: binPath || bin || prov.id,
    kind: 'cli',
  };
}

export function buildCliCommand({ providerId, prompt, binPath, cwd }) {
  const prov = getProvider(providerId);
  const cleanPrompt = String(prompt ?? '').trim();
  const exe = binPath ? shellQuote(binPath) : BINARIES[prov.id];
  if (prov.id === 'claude' || prov.id === 'codex') {
    return cleanPrompt ? `${exe} ${shellQuote(cleanPrompt)}` : exe;
  }
  return cwd ? `${exe} ${shellQuote(resolve(cwd))}` : exe;
}

export function buildLaunchCommand({ providerId, cwd, prompt, binPath }) {
  const prov = getProvider(providerId);
  const cleanCwd = resolve(cwd || homedir());
  const cleanPrompt = String(prompt ?? '').trim();

  if (prov.id === 'antigravity') {
    return {
      type: 'app',
      cwd: cleanCwd,
      prompt: cleanPrompt,
      command: `open -a Antigravity ${shellQuote(cleanCwd)}`,
    };
  }

  const cliCmd = buildCliCommand({ providerId: prov.id, prompt: cleanPrompt, binPath, cwd: cleanCwd });
  return { type: 'terminal', cwd: cleanCwd, prompt: cleanPrompt, command: `cd ${shellQuote(cleanCwd)} && ${cliCmd}` };
}

function defaultRunner(plan) {
  if (process.platform !== 'darwin') {
    return { launched: false, reason: 'unsupported_platform' };
  }
  if (plan.prompt && (plan.type === 'app' || plan.command.includes('opencode'))) {
    spawnSync('pbcopy', { input: plan.prompt, encoding: 'utf8' });
  }
  if (plan.type === 'app') {
    const res = spawnSync('open', ['-a', 'Antigravity', plan.cwd], { stdio: 'ignore' });
    return { launched: res.status === 0, clipboardCopied: !!plan.prompt };
  }
  const script = `tell application "Terminal"\n  activate\n  do script ${JSON.stringify(plan.command)}\nend tell\n`;
  const res = spawnSync('osascript', ['-'], { input: script, encoding: 'utf8' });
  return {
    launched: res.status === 0,
    clipboardCopied: !!plan.prompt && plan.command.includes('opencode'),
  };
}

export function launchSession({ provider, cwd, prompt = '', checkFn = checkProviderBinary, runner = defaultRunner }) {
  const prov = getProvider(provider);
  const targetDir = cwd ? resolve(String(cwd).trim()) : homedir();
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    return { ok: false, error: 'invalid_cwd', cwd: targetDir };
  }

  const binInfo = checkFn(prov.id);
  if (!binInfo.available) {
    return {
      ok: false,
      error: 'binary_missing',
      provider: prov.id,
      providerLabel: prov.name,
      binary: binInfo.binary,
    };
  }

  const plan = buildLaunchCommand({
    providerId: prov.id,
    cwd: targetDir,
    prompt,
    binPath: binInfo.binary,
  });
  const outcome = runner(plan);
  return {
    ok: outcome.launched !== false,
    provider: prov.id,
    providerLabel: prov.name,
    cwd: targetDir,
    command: plan.command,
    launched: outcome.launched !== false,
    clipboardCopied: !!outcome.clipboardCopied,
    ...(outcome.reason && { reason: outcome.reason }),
  };
}

export function pickFolderDialog() {
  if (process.platform !== 'darwin') {
    return { ok: false, cancelled: true, reason: 'unsupported_platform' };
  }
  const script = 'POSIX path of (choose folder with prompt "Projektordner für das neue Büro wählen")';
  const res = spawnSync('osascript', ['-e', script], { encoding: 'utf8' });
  if (res.status !== 0 || !res.stdout?.trim()) {
    return { ok: false, cancelled: true };
  }
  return { ok: true, path: res.stdout.trim().replace(/\/+$/, '') || '/' };
}
