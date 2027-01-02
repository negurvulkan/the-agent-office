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
        const rawErr = event?.properties?.error;
        const errMsg = typeof rawErr === 'string'
          ? rawErr
          : rawErr?.data?.message || rawErr?.message || rawErr?.name || 'OpenCode error';
        await sendEvents(sid, [
          { t: now, e: 'turn.complete', d: { reason: 'error', error: String(errMsg) } },
          { t: now + 1, e: 'session.state', d: { status: 'idle' } },
        ]);
      } else if (event?.type === 'permission.updated') {
        const props = event?.properties ?? {};
        const title = String(props.title || props.type || 'Permission requested');
        const cmd = props.metadata?.command || (props.type === 'bash' ? title : undefined);
        const filePath = props.metadata?.filePath || props.metadata?.file_path;
        const payload = cmd
          ? { id: `oc_p_${now}`, tool: 'Bash', input: { command: String(cmd), description: title } }
          : filePath
            ? { id: `oc_p_${now}`, tool: 'Edit', input: { file_path: String(filePath) } }
            : { id: `oc_p_${now}`, tool: title, input: {} };
        await sendEvents(sid, [{ t: now, e: 'permission.ask', d: payload }]);
      }
    },
  };
}
