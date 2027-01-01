/**
 * Optional OpenCode Plugin for The Agent Office.
 * Copy to ~/.config/opencode/plugins/the-agent-office.js for real-time sub-second streaming
 * (in addition to automatic SQLite DB polling in host/providers/opencode.mjs).
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function readLive() {
  for (const dir of ['.agent-office-world', '.anti-office-world']) {
    const file = join(homedir(), dir, 'live.json');
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isInteger(raw?.port) && typeof raw?.key === 'string') return raw;
    } catch {
      // Ignore
    }
  }
  return null;
}

async function sendEvents(sessionId, events) {
  const live = readLive();
  if (!live || !events.length) return;
  const cleanId = `oc_${String(sessionId || 'default').replace(/[^A-Za-z0-9_-]/g, '_')}`;
  await fetch(`http://127.0.0.1:${live.port}/rows?s=${encodeURIComponent(cleanId)}&p=opencode`, {
    method: 'POST',
    headers: { 'x-key': live.key, 'content-type': 'text/plain; charset=utf-8' },
    body: events.map((ev) => JSON.stringify(ev)).join('\n') + '\n',
  }).catch(() => {});
}

export default async function TheAgentOfficePlugin() {
  return {
    async event({ event }) {
      const now = Date.now();
      const sid = event?.properties?.sessionID || event?.properties?.info?.id || 'default';
      if (event?.type === 'session.idle') {
        await sendEvents(sid, [{ t: now, e: 'session.state', d: { status: 'idle' } }]);
      } else if (event?.type === 'session.error') {
        await sendEvents(sid, [{ t: now, e: 'stop', d: { why: 'error', reason: String(event?.properties?.error || 'OpenCode error') } }]);
      } else if (event?.type === 'permission.updated') {
        await sendEvents(sid, [{ t: now, e: 'permit', d: { id: `oc_p_${now}`, tool: 'Tool', what: String(event?.properties?.title || 'Permission requested') } }]);
      }
    },
  };
}
