# Starting the agent while its message is typed

A message to a new Chat, or to one whose agent has ended, waits until the agent program and all its MCP servers have started. With this switch on, the server starts them when the person begins to type, and the message goes to a program that is ready.

**It is off.** `lazurioStartWhileTyping: true` in the server's settings (the settings file, a managed policy, or the settings of the API) turns it on. It holds at once, without a restart. While it is off, clients say nothing and the server does nothing.

## What happens

1. The web composer tells the server which thread, model and folder the text is for (`orchestration.startWhileTyping`), never any of the text. It does so at the first change of a text that is not empty, and again every 40 seconds while someone goes on typing. On a phone, or where the browser reports a metered connection, it says it once.
2. [`StartWhileTyping`](../../apps/server/src/orchestration-v2/StartWhileTyping.ts) decides whether an agent may start.
3. `ProviderSessionManager.prepare` opens an adapter session that nobody else sees, and the adapter's `prepareTurn` starts the program. The manager owns how long every session lives, so it owns these too ([`PreparedSessions`](../../apps/server/src/orchestration-v2/PreparedSessions.ts)).
4. The message takes the path it always takes. Only at its end, where the Claude adapter would start the program with the options it has worked out, [`ClaudePreparedQueries`](../../apps/server/src/orchestration-v2/Adapters/ClaudePreparedQueries.ts) compares them with those of the program that waits. If they are equal, the turn gets that program. If anything differs, the waiting one ends and a new one starts.

So the send decides what is right, and the preparation only guesses. A guess that is wrong or fails costs a process, not a wrong answer.

## What has to be equal

- Every option and variable that the program gets: model, effort, permission mode, folder, environment, instructions, MCP servers with their credentials, the session it resumes. The title may differ, because the adapter renames a session anyway.
- The files that Claude Code reads once, at its start ([`claudeStartupFiles`](../../apps/server/src/orchestration-v2/Adapters/claudeStartupFiles.ts)): its settings, instructions with their imports, skills, agents, servers, the branch and its last commit, the program itself, and the length of the conversation it resumes.
- The server's settings. Any change ends the agents that wait, because T3 Code's own tools follow them.

Files that are edited but not committed while someone types are not compared. The list of them that Claude Code puts into its first prompt can then be as old as the typing.

## What it never does

- **It sends nothing to a model.** Claude Code asks a model for nothing before a message. Codex does: with OpenAI it sends the instructions and tools ahead as soon as a thread starts. That is why only Claude starts early. Any other provider needs the same proof before its adapter sets `preparesTurns`.
- **It runs no hook early.** Claude Code runs `SessionStart`, `SessionEnd` and some other hooks without a message. With one of them in any of its settings, or with any plugin, nothing starts early. If an ordinary session shows such a hook anyway, its folder is left out until the server restarts.
- **It stores and shows nothing.** No event, no thread, no worktree or branch. A new worktree does not exist while its message is typed, so nothing starts for it. An agent that nobody used is killed instead of closed, because on closing Claude Code adds lines to the conversation it resumed. It leaves a small file about itself in `~/.claude/sessions`, as after any forced stop, and renews the time of the resumed conversation's file.

MCP servers do start early, as they would with the message.

## Limits

One agent waits per signed-in client and three per server. It ends 60 seconds after the last typing. None starts under memory or CPU pressure, with less than 2 GB of memory free, beside a run that is active, or for someone who may not send messages. Guests, scheduled tasks and other agents have no way to ask for one.

The metric `t3_claude_prepared_sessions_total` counts what became of them: `used`, `unused`, `changed` or `failed`.

## Removal

Remove it when upstream starts agents ahead by itself. The seams in upstream's files are `prepareTurn` and `preparesTurns` in `ProviderAdapter.ts` and `lazyAdapter.ts`, the parameter `open` of `openQuery` with `prepareTurn`, `abandon` and `openedTitle` in the Claude adapter, `prepare` in `ProviderSessionManager.ts`, the project of a thread that is not stored yet in `McpHttpServer.ts`, and `onPromptEdit` in the composer.
