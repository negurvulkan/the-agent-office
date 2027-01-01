---
name: anti-office
description: Launch, inspect, or troubleshoot the Anti-Office 3D virtual office visualization for Antigravity. Use when the user asks to open Anti-Office, start the 3D office window, check hook connectivity, or see live agent activity in 3D.
---

# Anti-Office for Antigravity

Anti-Office is an Antigravity port of [Claude Office](https://github.com/lazy088/claude-office) by lazy088. It renders live Antigravity activity inside a 3D Three.js + VRM virtual office window on your Mac.

## How It Works

1. **Plugin Hooks (`hooks.json` -> `hooks/bridge.mjs`)**: Streams lifecycle events (`SessionStart`, `PreInvocation`, `PostInvocation`, `PostToolUse`, `Stop`) to the local host server when `~/.anti-office-world/live.json` is active.
2. **Host Server & Transcript Watcher (`host/server.mjs` + `host/watcher.mjs`)**: Serves the 3D Three.js office on `http://127.0.0.1:<port>`, watches `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` for history & token telemetry, and launches a dedicated Chrome app window.

## Starting Anti-Office

Run the host server from the Anti-Office repository root:

```bash
node host/server.mjs
```

Or via npm:

```bash
npm start
```

For headless / browser-manual mode:

```bash
node host/server.mjs --no-window
```

## Troubleshooting

- Check `~/.anti-office-world/live.json` exists while the window is open.
- Verify the plugin is installed at `~/.gemini/config/plugins/anti-office/plugin.json` and enabled in Customizations.
- Start a new Antigravity conversation if hooks were just installed.
