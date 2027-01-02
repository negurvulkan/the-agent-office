// Safely detects local provider CLIs/apps and launches new agent sessions in a chosen folder.

import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { getProvider } from './providers/registry.mjs';

const BINARIES = {
  antigravity: 'agy',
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
    const appPath = ANTIGRAVITY_APPS.find((p) => existsSync(p)) ?? null;
    const cliBinary = findBinary('agy') || findBinary('antigravity');
    return {
      provider: prov.id,
      available: !!(appPath || cliBinary),
      appAvailable: !!appPath,
      cliAvailable: !!cliBinary,
      binary: cliBinary || appPath || 'Antigravity.app',
      cliBinary,
      kind: cliBinary ? 'cli' : 'app',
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

export function resolveCliBinary(providerId, checkFn = checkProviderBinary) {
  const binInfo = checkFn(providerId);
  const execBin = providerId === 'antigravity'
    ? (binInfo.cliBinary || (binInfo.binary && !String(binInfo.binary).endsWith('.app') ? binInfo.binary : null))
    : binInfo.binary;
  return {
    binInfo,
    execBin: binInfo.available && execBin ? execBin : null,
    missingLabel: providerId === 'antigravity' ? 'agy' : binInfo.binary,
  };
}

export function buildSidebarArgs({ providerId, prompt = '', binary, cwd, expectedSessionId = '' }) {
  const prov = getProvider(providerId);
  const cleanPrompt = String(prompt ?? '').trim();
  const exe = binary || BINARIES[prov.id];
  if (prov.id === 'opencode') {
    return [exe, cwd];
  }
  if (prov.id === 'antigravity') {
    return cleanPrompt ? [exe, '-i', cleanPrompt] : [exe];
  }
  if (prov.id === 'claude') {
    const args = [exe];
    if (expectedSessionId) args.push('--session-id', expectedSessionId);
    if (cleanPrompt) args.push('--', cleanPrompt);
    return args;
  }
  return cleanPrompt ? [exe, '--', cleanPrompt] : [exe];
}

export function buildResumeArgs(provider, binary, id, cwd) {
  switch (provider) {
    case 'codex': return [binary, 'resume', '-C', cwd, id];
    case 'claude': return [binary, '--resume', id];
    case 'opencode': return [binary, '--standalone', '--session', id, cwd];
    case 'antigravity': return [binary, '--conversation', id];
    default: return null;
  }
}

export function antigravityConversationStatus(binary, id) {
  return new Promise((resolveStatus) => {
    execFile(binary, ['conversations', 'list', '--limit', '0'], {
      encoding: 'utf8',
      timeout: 5000,
      env: { ...process.env, NO_COLOR: '1' },
    }, (error, stdout) => {
      if (error) return resolveStatus(null);
      for (const line of stdout.split(/\r?\n/)) {
        const row = /^\s*([0-9a-f-]+)\s+[\d.]+\s*[A-Z]+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(idle|active)(?:\s|$)/i.exec(line);
        if (row && row[1].toLowerCase() === id) return resolveStatus(row[2].toLowerCase());
      }
      resolveStatus(null);
    });
  });
}

export function buildCliCommand({ providerId, prompt, binPath, cwd }) {
  const prov = getProvider(providerId);
  const cleanPrompt = String(prompt ?? '').trim();
  const exe = binPath ? shellQuote(binPath) : BINARIES[prov.id];
  if (prov.id === 'antigravity') {
    return cleanPrompt ? `${exe} -i ${shellQuote(cleanPrompt)}` : exe;
  }
  if (prov.id === 'claude' || prov.id === 'codex') {
    return cleanPrompt ? `${exe} -- ${shellQuote(cleanPrompt)}` : exe;
  }
  return cwd ? `${exe} ${shellQuote(resolve(cwd))}` : exe;
}

export function buildLaunchCommand({ providerId, cwd, prompt, binPath, mode = '' }) {
  const prov = getProvider(providerId);
  const cleanCwd = resolve(cwd || homedir());
  const cleanPrompt = String(prompt ?? '').trim();

  if (prov.id === 'antigravity' && mode !== 'cli') {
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
  const script = [
    'on run argv',
    '  tell application "Terminal"',
    '    activate',
    '    do script (item 1 of argv)',
    '  end tell',
    'end run',
  ].join('\n');
  const res = spawnSync('osascript', ['-', plan.command], { input: script, encoding: 'utf8' });
  return {
    launched: res.status === 0,
    clipboardCopied: !!plan.prompt && plan.command.includes('opencode'),
  };
}

export function launchSession({ provider, cwd, prompt = '', mode = '', checkFn = checkProviderBinary, runner = defaultRunner }) {
  const prov = getProvider(provider);
  const targetDir = cwd ? resolve(String(cwd).trim()) : homedir();
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    return { ok: false, error: 'invalid_cwd', cwd: targetDir };
  }

  const binInfo = checkFn(prov.id);
  const launchMode = mode === 'cli' || mode === 'app' ? mode : (prov.id === 'antigravity' ? (binInfo.cliBinary ? 'cli' : 'app') : 'cli');
  const cliExec = prov.id === 'antigravity' ? binInfo.cliBinary : binInfo.binary;
  if (!binInfo.available || (prov.id === 'antigravity' && launchMode === 'cli' && !cliExec)) {
    return {
      ok: false,
      error: 'binary_missing',
      provider: prov.id,
      providerLabel: prov.name,
      binary: prov.id === 'antigravity' && launchMode === 'cli' ? 'agy' : binInfo.binary,
    };
  }

  const plan = buildLaunchCommand({
    providerId: prov.id,
    cwd: targetDir,
    prompt,
    binPath: launchMode === 'cli' ? cliExec : binInfo.binary,
    mode: launchMode,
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

export function pickFolderDialogAsync() {
  if (process.platform !== 'darwin') {
    return Promise.resolve({ ok: false, cancelled: true, reason: 'unsupported_platform' });
  }
  const script = 'POSIX path of (choose folder with prompt "Projektordner für das neue Büro wählen")';
  return new Promise((resolveDialog) => {
    execFile('osascript', ['-e', script], { encoding: 'utf8' }, (err, stdout) => {
      if (err || !stdout?.trim()) {
        resolveDialog({ ok: false, cancelled: true });
        return;
      }
      resolveDialog({ ok: true, path: stdout.trim().replace(/\/+$/, '') || '/' });
    });
  });
}
