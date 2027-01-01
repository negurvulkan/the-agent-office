#!/usr/bin/env node
/**
 * Universal Hook Bridge for The Agent Office.
 * Supports Claude Code (`Stop`, `Notification`, `PermissionRequest`, `UserPromptSubmit`),
 * Codex CLI (`hooks.json` stdin or legacy `notify` argv JSON),
 * and Antigravity fallbacks.
 *
 * Usage:
 *   node hooks/provider-hook.mjs --provider claude
 *   node hooks/provider-hook.mjs --provider codex [json_arg]
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { cut, trim } from '../anti-office-plugin/lib/redact.mjs';
import { normalizeSessionId } from '../host/providers/registry.mjs';

function readLive() {
  for (const dir of ['.agent-office-world', '.anti-office-world']) {
    const file = join(homedir(), dir, 'live.json');
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isInteger(raw?.port) && typeof raw?.key === 'string') return { ...raw, dir: join(homedir(), dir) };
    } catch {
      // Try fallback
    }
  }
  return null;
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let out = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { out += c; });
    process.stdin.on('end', () => resolve(out));
    process.stdin.on('error', () => resolve(''));
  });
}

function drainInbox(worldDir, canonicalId) {
  const safeId = canonicalId.replace(/[^A-Za-z0-9_-]/g, '');
  const file = join(worldDir, 'inbox', `${safeId}.jsonl`);
  if (!existsSync(file)) return [];
  const tmp = `${file}.take-${process.pid}`;
  try {
    renameSync(file, tmp);
    const raw = readFileSync(tmp, 'utf8');
    writeFileSync(tmp, '', 'utf8');
    return raw.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

async function main() {
  const args = process.argv.slice(2);
  let providerHint = 'claude';
  const extraArgs = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--provider' && args[i + 1]) providerHint = args[++i];
    else extraArgs.push(args[i]);
  }

  const live = readLive();
  if (!live) return;

  let rawInput = (await readStdin()).trim();
  if (!rawInput && extraArgs[0]) rawInput = extraArgs[0];
  let payload = {};
  if (rawInput) {
    try { payload = JSON.parse(rawInput); } catch { payload = {}; }
  }

  const rawId = payload.session_id || payload.sessionId || payload.thread_id || payload.conversationId || 'default';
  const { id, provider } = normalizeSessionId(rawId, providerHint);
  const evName = String(payload.hook_event_name || payload.hookEventName || payload.event || payload.type || '');
  const now = Date.now();
  const events = [];

  if (evName === 'UserPromptSubmit' || evName === 'SessionStart') {
    const prompt = payload.prompt || payload.input || '';
    if (prompt) events.push({ t: now, e: 'prompt.submit', d: trim({ text: String(prompt), origin: { kind: 'composer' } }, 6000) });
    else events.push({ t: now, e: 'session.state', d: { status: 'busy' } });
  } else if (evName === 'PermissionRequest') {
    const tool = payload.tool_name || payload.tool || 'Tool';
    const what = payload.tool_input?.command || payload.tool_input?.file_path || payload.message || tool;
    events.push({ t: now, e: 'permit', d: { id: `perm_${now}`, tool, what: cut(String(what), 200) } });
  } else if (evName === 'Notification') {
    const msg = payload.message || payload.title || 'Waiting for input';
    events.push({ t: now, e: 'ask', d: { id: `note_${now}`, questions: [{ question: cut(String(msg), 240), header: provider.name, options: [{ label: 'In Terminal prüfen', description: 'Im Client antworten' }] }] } });
  } else if (evName === 'Stop' || evName === 'agent-turn-complete') {
    const answer = payload.last_assistant_message || payload['last-assistant-message'] || '';
    if (answer) events.push({ t: now, e: 'turn.complete', d: trim({ reason: 'answer', answer: cut(String(answer), 20000), files: [], made: [] }, 20000) });
    events.push({ t: now + 1, e: 'session.state', d: { status: 'idle' } });
  }

  const inbox = drainInbox(live.dir, id);
  for (const item of inbox) {
    if (item?.text) events.push({ t: Date.now(), e: 'mail.end', d: { id: item.id, state: 'in' } });
  }

  if (events.length === 0) return;

  const url = `http://127.0.0.1:${live.port}/rows?s=${encodeURIComponent(id)}&p=${encodeURIComponent(provider.id)}`;
  await fetch(url, {
    method: 'POST',
    headers: { 'x-key': live.key, 'content-type': 'text/plain; charset=utf-8' },
    body: events.map((ev) => JSON.stringify(ev)).join('\n') + '\n',
  }).catch(() => {});

  if (evName === 'UserPromptSubmit' && inbox.length > 0) {
    const contextText = inbox
      .map((m) => (m.text ? `User message from The Agent Office smartphone: ${m.text}` : ''))
      .filter(Boolean)
      .join('\n');
    if (contextText) {
      process.stdout.write(JSON.stringify({ continue: true, additionalContext: contextText }));
    }
  }
}

main().catch(() => {});
