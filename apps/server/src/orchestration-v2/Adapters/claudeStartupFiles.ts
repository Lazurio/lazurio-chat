import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { claudeSettingsPaths } from "../../provider/Drivers/ClaudeSkills.ts";
import { claudeLocalSettingsDirectory } from "../../provider/Drivers/ClaudeHome.ts";
import { parseGitfileTarget } from "../../project/worktreeContainer.ts";
import type { ClaudeAgentSdkQueryOptions } from "./ClaudeAdapterSupport.ts";

/** Hooks that Claude Code runs only once it has a message. Every other one can run before. */
const TURN_HOOKS: ReadonlySet<string> = new Set([
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "Stop",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
]);
const INSTRUCTION_FILES = [
  "CLAUDE.md",
  "CLAUDE.local.md",
  "AGENTS.md",
  ".claude/CLAUDE.md",
  ".mcp.json",
];
const CUSTOMIZATION_FOLDERS = ["rules", "agents", "commands", "output-styles", "skills"];
/** Past this many files the comparison costs more than the start it saves. */
const MAX_FILES = 2_000;
const MAX_FOLDER_DEPTH = 3;
const MAX_IMPORT_DEPTH = 5;
const CONCURRENCY = 32;

const decodeRecord = Schema.decodeUnknownOption(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const isFilled = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : Predicate.isObject(value)
      ? Object.values(value).some((entry) => entry !== false)
      : value !== undefined && value !== null && value !== false;

/** Whether these settings can make Claude Code run something of the user's before a message. */
function runsSomethingEarly(settings: Readonly<Record<string, unknown>>): boolean {
  return (
    isFilled(settings.enabledPlugins) ||
    (Predicate.isObject(settings.hooks) &&
      Object.entries(settings.hooks).some(
        ([event, hooks]) => !TURN_HOOKS.has(event) && isFilled(hooks),
      ))
  );
}

/**
 * What a Claude Code process reads once, when it starts, as one key. Two equal keys mean that a
 * process started at the first reading knows the same as one started at the second.
 *
 * `undefined` when a process must not start before its message: a hook or a plugin could act, or
 * something here cannot be read.
 */
export const readClaudeStartupFiles = Effect.fn("readClaudeStartupFiles")(
  function* (options: ClaudeAgentSdkQueryOptions) {
    const fileSystem = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const { cwd, env } = options;
    if (
      cwd === undefined ||
      env === undefined ||
      typeof options.settings === "string" ||
      (options.settings !== undefined &&
        runsSomethingEarly(options.settings as Readonly<Record<string, unknown>>)) ||
      (options.plugins?.length ?? 0) > 0 ||
      ["plugin-dir", "plugin-url", "settings", "setting-sources", "mcp-config", "worktree"].some(
        (flag) => Object.hasOwn(options.extraArgs ?? {}, flag),
      )
    ) {
      return undefined;
    }
    const home = yield* HostProcess.HomeDirectory;
    const realCwd = yield* fileSystem.realPath(cwd);
    const project = realCwd.replace(/[^a-zA-Z0-9]/g, "-");
    const configDir = paths.resolve(cwd, env.CLAUDE_CONFIG_DIR ?? paths.join(home, ".claude"));
    const accountFile = env.CLAUDE_CONFIG_DIR
      ? paths.join(configDir, ".claude.json")
      : paths.join(home, ".claude.json");

    const read = (file: string) =>
      fileSystem
        .readFileString(file)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
    const entries: Array<string> = [];
    const stamped = new Set<string>();
    const stamp = Effect.fnUntraced(function* (files: ReadonlyArray<string>) {
      const fresh = files.filter((file) => !stamped.has(file));
      for (const file of fresh) stamped.add(file);
      if (stamped.size > MAX_FILES) return yield* Effect.fail("too many files" as const);
      const stats = yield* Effect.forEach(fresh, (file) => Effect.option(fileSystem.stat(file)), {
        concurrency: CONCURRENCY,
      });
      stats.forEach((stat, index) => {
        if (Option.isNone(stat)) return;
        const { ino, mtime, size } = stat.value;
        entries.push(
          `${fresh[index]}\0${Option.getOrUndefined(ino)}\0${Option.getOrUndefined(mtime)?.getTime()}\0${size}`,
        );
      });
      return fresh.filter((_, index) => Option.isSome(stats[index]!));
    });

    // Settings, in every place that Claude Code takes them from.
    const localDirectory = yield* claudeLocalSettingsDirectory(cwd);
    const platform = yield* HostProcess.Platform;
    const settingsFiles = [
      ...claudeSettingsPaths(paths, configDir, cwd, platform, env, localDirectory),
      paths.join(configDir, "remote-settings.json"),
    ];
    const dropIns = yield* Effect.forEach(
      settingsFiles.filter((file) => paths.basename(file) === "managed-settings.json"),
      (file) =>
        fileSystem.readDirectory(paths.join(paths.dirname(file), "managed-settings.d")).pipe(
          Effect.map((names) =>
            names.map((name) => paths.join(paths.dirname(file), "managed-settings.d", name)),
          ),
          Effect.orElseSucceed(() => []),
        ),
    );
    for (const file of yield* stamp([...settingsFiles, ...dropIns.flat()])) {
      const settings = decodeRecord((yield* read(file)) ?? "{}");
      if (Option.isNone(settings) || runsSomethingEarly(settings.value)) return undefined;
    }

    // Plugins that no settings file has to name.
    const plugins = paths.join(configDir, "plugins");
    const synced = yield* fileSystem
      .readDirectory(paths.join(plugins, "synced"))
      .pipe(Effect.orElseSucceed(() => []));
    for (const file of [
      paths.join(plugins, "installed_plugins.json"),
      ...synced.map((name) => paths.join(plugins, "synced", name, "manifest.json")),
    ]) {
      const contents = yield* read(file).pipe(
        // A marker beside the folders is a file.
        Effect.catchReason("PlatformError", "BadResource", () => Effect.undefined),
        Effect.orElseSucceed(() => (file.includes(`${paths.sep}.`) ? undefined : "unreadable")),
      );
      if (contents === undefined) continue;
      const manifest = decodeRecord(contents);
      if (Option.isNone(manifest) || isFilled(manifest.value.plugins)) return undefined;
    }

    // Instructions and servers of the folder and of those above it.
    const folders: Array<string> = [];
    for (let folder = cwd; ; folder = paths.dirname(folder)) {
      folders.push(folder);
      if (paths.dirname(folder) === folder) break;
    }
    let instructions = yield* stamp([
      paths.join(configDir, "CLAUDE.md"),
      paths.join(configDir, "projects", project, "memory", "MEMORY.md"),
      ...[...folders, ...(options.additionalDirectories ?? [])].flatMap((folder) =>
        INSTRUCTION_FILES.map((name) => paths.join(folder, name)),
      ),
    ]);
    for (let depth = 0; instructions.length > 0 && depth < MAX_IMPORT_DEPTH; depth++) {
      const imported = yield* Effect.forEach(
        instructions.filter((file) => !file.endsWith(".json")),
        (file) =>
          read(file).pipe(
            Effect.map((text) =>
              [...(text ?? "").matchAll(/(?:^|\s)@([^\s`]+)/g)].map(([, target]) =>
                target!.startsWith("~/")
                  ? paths.join(home, target!.slice(2))
                  : paths.resolve(paths.dirname(file), target!),
              ),
            ),
            Effect.orElseSucceed(() => []),
          ),
        { concurrency: CONCURRENCY },
      );
      instructions = yield* stamp(imported.flat());
    }

    // Skills, agents, commands and rules, the user's and the project's.
    const repositoryAt = folders.findIndex((folder) => folder === localDirectory);
    let pending = [
      configDir,
      ...folders.slice(0, repositoryAt + 1 || 1).map((folder) => paths.join(folder, ".claude")),
    ].flatMap((folder) => CUSTOMIZATION_FOLDERS.map((name) => paths.join(folder, name)));
    for (let depth = 0; pending.length > 0 && depth < MAX_FOLDER_DEPTH; depth++) {
      const listed = yield* Effect.forEach(
        yield* stamp(pending),
        (folder) =>
          fileSystem.readDirectory(folder).pipe(
            Effect.map((names) => ({ folder, names })),
            Effect.orElseSucceed(() => ({ folder, names: [] as ReadonlyArray<string> })),
          ),
        { concurrency: CONCURRENCY },
      );
      // A skill can be a plugin of its own, with hooks.
      if (listed.some(({ names }) => names.includes(".claude-plugin"))) return undefined;
      pending = listed.flatMap(({ folder, names }) =>
        // Claude Code reads a skill's other files when it uses the skill.
        (names.includes("SKILL.md") ? ["SKILL.md"] : names)
          .filter((name) => ["", ".md"].includes(paths.extname(name)))
          .map((name) => paths.join(folder, name)),
      );
    }
    yield* stamp(pending);

    // The branch and its last commit, which Claude Code puts in the prompt.
    const repository = yield* Effect.findFirst(folders, (folder) =>
      fileSystem.exists(paths.join(folder, ".git")),
    );
    if (Option.isSome(repository)) {
      const git = paths.join(repository.value, ".git");
      const pointer = yield* fileSystem.readFileString(git).pipe(Effect.orElseSucceed(() => ""));
      const target = parseGitfileTarget(pointer);
      const gitDir = target === undefined ? git : paths.resolve(repository.value, target);
      const common = yield* read(paths.join(gitDir, "commondir")).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      const head = (yield* read(paths.join(gitDir, "HEAD")))?.trim() ?? "";
      entries.push(head);
      yield* stamp([
        paths.join(gitDir, "index"),
        paths.join(gitDir, "logs", "HEAD"),
        ...(head.startsWith("ref: ")
          ? [paths.resolve(gitDir, common?.trim() ?? ".", head.slice(5))]
          : []),
      ]);
    }

    // Claude Code rewrites this file all the time, so only the part about servers counts.
    const account = decodeRecord((yield* read(accountFile)) ?? "{}");
    if (Option.isNone(account)) return undefined;
    const { mcpServers, projects } = account.value;
    entries.push(
      encodeJson([
        mcpServers,
        folders.map((folder) => {
          const own = Predicate.isObject(projects) ? Reflect.get(projects, folder) : undefined;
          return !Predicate.isObject(own)
            ? []
            : Object.entries(own)
                .filter(([name, value]) => /mcp/i.test(name) && isFilled(value))
                .toSorted(([left], [right]) => left.localeCompare(right));
        }),
      ]),
    );

    // An update replaces the program, and a terminal can add to the same conversation.
    const program = options.pathToClaudeCodeExecutable;
    if (program !== undefined && paths.isAbsolute(program)) {
      yield* stamp([yield* fileSystem.realPath(program).pipe(Effect.orElseSucceed(() => program))]);
    }
    if (options.resume !== undefined) {
      const transcript = paths.join(configDir, "projects", project, `${options.resume}.jsonl`);
      // It only ever grows, and Claude Code renews its time when it resumes.
      entries.push(`${options.resume}\0${(yield* fileSystem.stat(transcript)).size}`);
    }
    return entries.join("\n");
  },
  Effect.orElseSucceed(() => undefined),
);
