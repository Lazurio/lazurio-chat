# Triage an issue

Your coding agent can inspect local logs, state and source code to investigate a Lazurio Chat problem. It explains its findings in the session and asks before applying a fix.

## In the app

Open the command palette (`Cmd/Ctrl+K`) and run **Triage an issue**. A no-project thread opens on the active machine with the triage playbook attached—pick any provider, describe the problem, and send.

## In a terminal

If you have the Lazurio Chat CLI installed, use its `triage` subcommand. Use `triage --help` to see the agent and model options.

Supports Claude Code, Codex, and standalone Antigravity (`agy` on `PATH` with its own sign-in; T3's managed ACP runtime does not include the standalone terminal CLI).
