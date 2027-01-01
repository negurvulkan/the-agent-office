# The Agent Office

**The Agent Office** ist ein 3D-Hochhaus-Büro für parallele KI-Coding-Sessions mehrerer Anbieter in einer einzigen Anwendung — mit echtem **Etagen-Fahrstuhl** und einem interaktiven **virtuellen Smartphone**.

Aufbauend auf [Anti-Office](https://github.com/negurvulkan/anti-office) und dem ursprünglichen [Claude Office](https://github.com/lazy088/claude-office) von `lazy088`.

## Features

- **Etagen-Hochhaus & Fahrstuhl (`lift`)**: Jede parallele Session belegt eine eigene Etage (`2. OG`, `3. OG`, `4. OG`, …). Der Fahrstuhl animiert die Türen, Stockwerks-LED, Anbieter-Badge und verschiebt die Tokyo-Skyline entsprechend der Stockwerkshöhe.
- **Multi-Provider-Watchers (`host/providers/`)**:
  - **Antigravity**: `~/.gemini/{antigravity,antigravity-ide,antigravity-cli}/brain/*/transcript.jsonl` + Hook-Bridge
  - **Claude Code**: `~/.claude/projects/**/*.jsonl` + optionaler Hook (`hooks/provider-hook.mjs --provider claude`)
  - **Codex CLI**: `~/.codex/sessions/**/*.jsonl` + optionaler Hook (`hooks/provider-hook.mjs --provider codex`)
  - **OpenCode**: `~/.local/share/opencode/opencode.db` (SQLite via `node:sqlite`) + optionales Plugin (`plugins/opencode/the-agent-office.js`)
- **Virtuelles Smartphone (`H` oder Klick aufs Schreibtisch-Handy)**:
  - **Etagen**: Alle aktiven Büros nach Stockwerk und Anbieter im Blick, mit direktem *„Fahrstuhl rufen“* oder *„App öffnen“*
  - **Meldungen**: Push-Inbox, wenn andere Büros auf Eingaben/Freigaben warten, scheitern oder fertig werden — inkl. **Quick-Reply** direkt vom Handy aus
  - **Anbieter**: Auto-Erkennung lokaler Installationen + Status
- **Dreispachig**: Deutsch (`de`), Englisch (`en`), Chinesisch (`zh`) + dynamischer Modellname über der Hauptagentin.

## Start

```bash
npm start
```

Headless (nur lokalen Host-Server ohne Browser-App starten):

```bash
npm run headless
```

Tests ausführen:

```bash
npm test
```

## Optional: Hooks für Claude Code / Codex / OpenCode

- **Claude Code** (`~/.claude/settings.json`):
  Hook-Kommando `node /pfad/zu/the-agent-office/hooks/provider-hook.mjs --provider claude` für `Stop`, `PermissionRequest`, `Notification` und `UserPromptSubmit`.
- **Codex CLI** (`~/.codex/config.toml` oder `.codex/hooks.json`):
  `node /pfad/zu/the-agent-office/hooks/provider-hook.mjs --provider codex`
- **OpenCode**:
  Im virtuellen Smartphone unter **Anbieter** mit einem Klick installieren (kopiert `plugins/opencode/the-agent-office.js` nach `~/.config/opencode/plugins/`).

## Lizenz & Credits

- Code: MIT License (`LICENSE`)
- Originalwerk & 3D-Bürowelt: `lazy088/claude-office` & `negurvulkan/anti-office` (Details siehe `CREDITS.md`)
