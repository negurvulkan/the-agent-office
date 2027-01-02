#!/usr/bin/env node
/**
 * Shared Repo Bulletin Board CLI & MCP Server for The Agent Office.
 *
 * Modes:
 *   1. MCP stdio server:  node host/board-mcp.mjs --mcp
 *   2. CLI usage:
 *        node host/board-mcp.mjs list [--repo PATH] [--open]
 *        node host/board-mcp.mjs post "Text" [--title "..."] [--type info|decision|handoff|warning] [--to FLOOR] [--files a,b] [--repo PATH]
 *        node host/board-mcp.mjs reply <parentId> "Reply" [--resolve] [--repo PATH]
 *        node host/board-mcp.mjs resolve <id> [--open] [--repo PATH]
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BoardStore, formatBoardDigest } from './board.mjs';

function readLiveInfo() {
  for (const dir of ['.agent-office-world', '.anti-office-world']) {
    const file = join(homedir(), dir, 'live.json');
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isInteger(raw?.port) && typeof raw?.key === 'string') return { ...raw, homeDir: join(homedir(), dir) };
    } catch {
      // Try fallback dir
    }
  }
  return null;
}

function defaultContext(overrides = {}) {
  const floorRaw = overrides.floor ?? process.env.AGENT_OFFICE_FLOOR;
  const floor = floorRaw !== undefined && floorRaw !== '' ? Number(floorRaw) : null;
  return {
    repo: overrides.repo || process.env.AGENT_OFFICE_REPO || process.cwd(),
    sessionId: overrides.sessionId || process.env.AGENT_OFFICE_SESSION || '',
    floor: Number.isFinite(floor) && floor >= 1 ? Math.round(floor) : null,
    officeName: overrides.officeName || process.env.AGENT_OFFICE_OFFICE_NAME || '',
    agentName: overrides.agentName || process.env.AGENT_OFFICE_AGENT_NAME || '',
    provider: overrides.provider || process.env.AGENT_OFFICE_PROVIDER || '',
  };
}

async function readBoardHttpResponse(res) {
  if (res.ok) return await res.json();
  if (res.status >= 400 && res.status < 500) {
    const errPayload = await res.json().catch(() => null);
    if (errPayload && typeof errPayload === 'object' && !Array.isArray(errPayload)) {
      return errPayload.error ? errPayload : { ...errPayload, error: `http_${res.status}` };
    }
    return { ok: false, error: `http_${res.status}` };
  }
  throw new Error(`HTTP ${res.status}`);
}

export async function boardRequest(action, params = {}) {
  const ctx = defaultContext(params);
  const live = params.live !== undefined ? params.live : readLiveInfo();
  const homeDir = params.homeDir || live?.homeDir || join(homedir(), '.agent-office-world');

  if (live?.port && live?.key) {
    try {
      const base = `http://127.0.0.1:${live.port}`;
      const headers = { 'x-key': live.key, 'content-type': 'application/json' };
      if (action === 'read') {
        const qs = new URLSearchParams({
          repo: ctx.repo,
          ...(params.openOnly ? { openOnly: '1' } : {}),
          ...(params.limit ? { limit: String(params.limit) } : {}),
          ...(ctx.sessionId ? { s: ctx.sessionId } : {}),
        });
        const res = await fetch(`${base}/board?${qs}`, { headers, signal: AbortSignal.timeout(1500) });
        return await readBoardHttpResponse(res);
      } else if (action === 'post') {
        const res = await fetch(`${base}/board`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            repo: ctx.repo,
            sessionId: ctx.sessionId,
            floor: ctx.floor,
            officeName: ctx.officeName,
            agentName: ctx.agentName,
            provider: ctx.provider,
            type: params.type || 'info',
            title: params.title || '',
            body: params.body || '',
            parentId: params.parentId || null,
            targetFloor: params.targetFloor ?? null,
            files: params.files || [],
            resolveParent: !!params.resolve,
          }),
          signal: AbortSignal.timeout(1500),
        });
        return await readBoardHttpResponse(res);
      } else if (action === 'resolve') {
        const res = await fetch(`${base}/board`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            repo: ctx.repo,
            id: params.id,
            status: params.status || 'resolved',
          }),
          signal: AbortSignal.timeout(1500),
        });
        return await readBoardHttpResponse(res);
      }
      return { error: 'unknown_action' };
    } catch {
      // Fall back to direct file store only on network/transport or 5xx errors
    }
  }

  const store = new BoardStore({ homeDir });
  if (action === 'read') {
    return store.list({ repo: ctx.repo, openOnly: !!params.openOnly, limit: params.limit });
  }
  if (action === 'post') {
    return store.createPost({
      repo: ctx.repo,
      type: params.type || 'info',
      title: params.title || '',
      body: params.body || '',
      parentId: params.parentId || null,
      targetFloor: params.targetFloor ?? null,
      files: params.files || [],
      resolveParent: !!params.resolve,
      author: {
        floor: ctx.floor,
        officeName: ctx.officeName,
        agentName: ctx.agentName,
        provider: ctx.provider,
        sessionId: ctx.sessionId,
      },
    });
  }
  if (action === 'resolve') {
    return store.updateStatus({ repo: ctx.repo, id: params.id, status: params.status || 'resolved' });
  }
  return { error: 'unknown_action' };
}

const MCP_TOOLS = [
  {
    name: 'board_read',
    description: 'Read cross-office bulletin board threads and notes shared by all agent offices working in the same repository.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'Optional repository path (defaults to current working directory).' },
        openOnly: { type: 'boolean', description: 'When true, return only unresolved threads.' },
        limit: { type: 'number', description: 'Maximum number of recent entries to return (default 50).' },
      },
    },
  },
  {
    name: 'board_post',
    description: 'Post a note, architectural decision, handoff request, or file-edit warning to the shared repository bulletin board.',
    inputSchema: {
      type: 'object',
      properties: {
        body: { type: 'string', description: 'Note content for other offices working in this repo.' },
        title: { type: 'string', description: 'Optional short headline.' },
        type: { type: 'string', enum: ['info', 'decision', 'handoff', 'warning'], description: 'Post category.' },
        targetFloor: { type: 'number', description: 'Optional target office floor number (e.g. 3 for 3. OG).' },
        files: { type: 'array', items: { type: 'string' }, description: 'Optional related file paths.' },
        repo: { type: 'string', description: 'Optional repository path.' },
        floor: { type: 'number', description: 'Optional sender floor number.' },
        officeName: { type: 'string', description: 'Optional sender office name.' },
      },
      required: ['body'],
    },
  },
  {
    name: 'board_reply',
    description: 'Reply to an existing thread on the shared repository bulletin board.',
    inputSchema: {
      type: 'object',
      properties: {
        threadId: { type: 'string', description: 'ID of the parent thread to reply to.' },
        body: { type: 'string', description: 'Reply text.' },
        resolve: { type: 'boolean', description: 'When true, also mark the parent thread resolved.' },
        repo: { type: 'string', description: 'Optional repository path.' },
      },
      required: ['threadId', 'body'],
    },
  },
  {
    name: 'board_resolve',
    description: 'Mark a bulletin board thread as resolved or reopen it.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Thread ID.' },
        status: { type: 'string', enum: ['resolved', 'open'], description: 'New thread status.' },
        repo: { type: 'string', description: 'Optional repository path.' },
      },
      required: ['id'],
    },
  },
];

const MCP_TOOL_KEYS = new Map(
  MCP_TOOLS.map((t) => [t.name, Object.keys(t.inputSchema?.properties ?? {})]),
);

function pickToolArgs(name, rawArgs) {
  const allowed = MCP_TOOL_KEYS.get(name);
  if (!allowed || !rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return {};
  const clean = {};
  for (const key of allowed) {
    if (Object.hasOwn(rawArgs, key) && rawArgs[key] !== undefined) clean[key] = rawArgs[key];
  }
  return clean;
}

function startMcpServer() {
  let buf = '';
  let queue = Promise.resolve();
  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

  async function handleLine(raw) {
    const s = raw.trim();
    if (!s) return;
    let req;
    try {
      req = JSON.parse(s);
      if (!req || typeof req !== 'object' || Array.isArray(req)) return;
      if (req.id === undefined) return; // Ignore notifications
    } catch {
      return;
    }

    try {
      if (req.method === 'initialize') {
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            protocolVersion: req.params?.protocolVersion || '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-office-board', version: '0.1.0' },
          },
        });
      } else if (req.method === 'tools/list') {
        send({ jsonrpc: '2.0', id: req.id, result: { tools: MCP_TOOLS } });
      } else if (req.method === 'tools/call') {
        const name = req.params?.name;
        const args = pickToolArgs(name, req.params?.arguments);
        let result;
        if (name === 'board_read') result = await boardRequest('read', args);
        else if (name === 'board_post') result = await boardRequest('post', args);
        else if (name === 'board_reply') {
          result = await boardRequest('post', { ...args, parentId: args.threadId, type: 'info' });
        } else if (name === 'board_resolve') result = await boardRequest('resolve', args);
        else result = { error: `Unknown tool: ${name}` };

        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: !!result?.error,
          },
        });
      } else {
        send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } });
      }
    } catch (err) {
      send({ jsonrpc: '2.0', id: req.id, error: { code: -32603, message: err?.message || 'Internal error' } });
    }
  }

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const raw of lines) {
      queue = queue.then(() => handleLine(raw));
    }
  });
  process.stdin.on('end', () => {
    if (buf.trim()) {
      const tail = buf;
      buf = '';
      queue = queue.then(() => handleLine(tail));
    }
  });
}

async function runCli(argv) {
  const cmd = argv[0];
  if (cmd === '--mcp') {
    startMcpServer();
    return;
  }

  const flags = {};
  const pos = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (['open', 'resolve', 'json'].includes(k)) flags[k] = true;
      else if (argv[i + 1] !== undefined) flags[k] = argv[++i];
    } else {
      pos.push(a);
    }
  }

  if (!cmd || cmd === 'list') {
    const data = await boardRequest('read', {
      repo: flags.repo,
      openOnly: !!flags.open,
      limit: flags.limit ? Number(flags.limit) : 50,
    });
    if (flags.json) {
      console.log(JSON.stringify(data, null, 2));
    } else if (!data.posts?.length) {
      console.log(`Board (${data.repoName}): no entries yet.`);
    } else {
      console.log(formatBoardDigest({ ...data, count: data.posts.length }, 50));
    }
    return;
  }

  if (cmd === 'post') {
    const res = await boardRequest('post', {
      repo: flags.repo,
      type: flags.type || 'info',
      title: flags.title || '',
      body: pos.join(' '),
      targetFloor: flags.to ? Number(flags.to) : null,
      files: flags.files ? String(flags.files).split(',').map((s) => s.trim()).filter(Boolean) : [],
      floor: flags.floor ? Number(flags.floor) : undefined,
      officeName: flags.office,
    });
    console.log(JSON.stringify(res, null, 2));
    if (res.error) process.exitCode = 1;
    return;
  }

  if (cmd === 'reply') {
    const [threadId, ...rest] = pos;
    const res = await boardRequest('post', {
      repo: flags.repo,
      parentId: threadId,
      body: rest.join(' '),
      resolve: !!flags.resolve,
      floor: flags.floor ? Number(flags.floor) : undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    if (res.error) process.exitCode = 1;
    return;
  }

  if (cmd === 'resolve') {
    const [id] = pos;
    const res = await boardRequest('resolve', {
      repo: flags.repo,
      id,
      status: flags.open ? 'open' : 'resolved',
    });
    console.log(JSON.stringify(res, null, 2));
    if (res.error) process.exitCode = 1;
    return;
  }

  console.error('Usage: node host/board-mcp.mjs [list|post|reply|resolve|--mcp]');
  process.exitCode = 1;
}

const isMain = process.argv[1] && process.argv[1].endsWith('board-mcp.mjs');
if (isMain) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error(err?.message || err);
    process.exitCode = 1;
  });
}
