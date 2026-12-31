import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { ClaudeAgentSdkQueryOptions } from "./ClaudeAdapterSupport.ts";
import { readClaudeStartupFiles } from "./claudeStartupFiles.ts";

/** A home and a repository with Claude Code's usual files, and a way to change them. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const write = Effect.fnUntraced(function* (file: string, text: string) {
    const target = path.join(root, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });
  yield* write("home/.claude.json", '{"mcpServers":{"a":{}},"numStartups":1}');
  yield* write("home/.claude/settings.json", '{"hooks":{"PreToolUse":[{"hooks":[]}]}}');
  yield* write("repo/.git/HEAD", "ref: refs/heads/main\n");
  yield* write("repo/.git/refs/heads/main", "1\n");
  yield* write("repo/CLAUDE.md", "See @rules/style.md\n");
  yield* write("repo/rules/style.md", "short\n");
  yield* write("repo/app/file.ts", "");
  const cwd = path.join(root, "repo/app");
  const project = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const read = (options: Partial<ClaudeAgentSdkQueryOptions> = {}) =>
    readClaudeStartupFiles({ cwd, env: {}, ...options } as ClaudeAgentSdkQueryOptions).pipe(
      Effect.provideService(HostProcess.HomeDirectory, path.join(root, "home")),
      Effect.provideService(HostProcess.Platform, "linux"),
    );
  return { cwd, project, read, write };
});
const run = <A, E>(
  test: (
    given: Effect.Success<typeof setup>,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) => Effect.scoped(Effect.flatMap(setup, test)).pipe(Effect.provide(NodeServices.layer));

it.effect("stays the same while nothing changes that Claude Code reads at its start", () =>
  run(({ read, write }) =>
    Effect.gen(function* () {
      const before = yield* read();
      expect(before).toBeDefined();
      yield* write("repo/app/file.ts", "edited");
      // Claude Code counts its starts here.
      yield* write("home/.claude.json", '{"mcpServers":{"a":{}},"numStartups":2}');
      expect(yield* read()).toBe(before);
    }),
  ),
);

it.effect("changes with instructions, settings, skills, servers and the branch", () =>
  run(({ project, read, write }) =>
    Effect.gen(function* () {
      let before = yield* read();
      for (const [file, text] of [
        ["repo/CLAUDE.md", "See @rules/style.md please\n"],
        ["repo/rules/style.md", "much longer\n"],
        ["repo/app/AGENTS.md", "new"],
        ["home/.claude/CLAUDE.md", "mine"],
        [`home/.claude/projects/${project}/memory/MEMORY.md`, "learned"],
        ["home/.claude/skills/new/SKILL.md", "---\nname: new\n---\n"],
        ["repo/.claude/agents/reviewer.md", "reviewer"],
        ["repo/.claude/settings.local.json", '{"model":"other"}'],
        ["repo/.mcp.json", '{"mcpServers":{}}'],
        ["home/.claude.json", '{"mcpServers":{"a":{},"b":{}},"numStartups":1}'],
        ["repo/.git/HEAD", "ref: refs/heads/other\n"],
      ] as const) {
        yield* write(file, text);
        const after = yield* read();
        expect(after, file).toBeDefined();
        expect(after, file).not.toBe(before);
        before = after;
      }
    }),
  ),
);

it.effect("says no where something of the user's could run before the message", () =>
  Effect.gen(function* () {
    for (const [file, text] of [
      ["home/.claude/settings.json", '{"hooks":{"SessionStart":[{"hooks":[{}]}]}}'],
      ["repo/app/.claude/settings.json", '{"hooks":{"SessionEnd":[{"hooks":[{}]}]}}'],
      ["repo/.claude/settings.local.json", '{"hooks":{"ANewOne":[{"hooks":[{}]}]}}'],
      ["home/.claude/settings.json", '{"enabledPlugins":{"a@b":true}}'],
      ["home/.claude/settings.json", "{ not json"],
      ["home/.claude/plugins/installed_plugins.json", '{"plugins":{"a@b":[{}]}}'],
      ["home/.claude/plugins/synced/account/manifest.json", '{"plugins":[{}]}'],
      ["home/.claude/skills/tool/.claude-plugin/plugin.json", "{}"],
    ] as const) {
      yield* run(({ read, write }) =>
        Effect.gen(function* () {
          expect(yield* read(), file).toBeDefined();
          yield* write(file, text);
          expect(yield* read(), `${file} ${text}`).toBeUndefined();
        }),
      );
    }
    yield* run(({ read }) =>
      Effect.gen(function* () {
        for (const options of [
          { settings: "/a/file.json" },
          { settings: { hooks: { SessionStart: [{ hooks: [] }] } } },
          { plugins: [{ type: "local" as const, path: "/plugin" }] },
          { extraArgs: { "plugin-dir": "/plugin" } },
        ]) {
          expect(yield* read(options as never)).toBeUndefined();
        }
      }),
    );
  }),
);

it.effect("notices what a terminal added to the conversation", () =>
  run(({ project, read, write }) =>
    Effect.gen(function* () {
      const resume = "11111111-1111-4111-8111-111111111111";
      expect(yield* read({ resume })).toBeUndefined();
      const transcript = `home/.claude/projects/${project}/${resume}.jsonl`;
      yield* write(transcript, "{}\n");
      const before = yield* read({ resume });
      expect(before).toBeDefined();
      yield* write(transcript, "{}\n{}\n");
      expect(yield* read({ resume })).not.toBe(before);
    }),
  ),
);
