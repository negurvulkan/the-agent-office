# Anti-Office Plugin for Antigravity

Antigravity lifecycle hooks and skill that stream live session activity to the Anti-Office 3D window on `127.0.0.1`.

- **Events sent**: prompts, tool calls (`read_file`, `write_file`, `edit_file`, `run_command`, `update_steps`, `invoke_subagent`, `ask_question`, etc.), file diffs, thinking status, and turn completions.
- **Privacy**: secrets/tokens/keys are redacted locally via `lib/redact.mjs` before sending to `127.0.0.1`. Nothing leaves localhost.
- **Fail-open**: if the Anti-Office window is closed (`~/.anti-office-world/live.json` absent), hooks exit immediately with `{}` and never slow down or block Antigravity.
