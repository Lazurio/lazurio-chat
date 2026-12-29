/// <reference lib="dom" />
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./t3.ts";

const files = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  runPromise(Effect.flatMap(FileSystem.FileSystem, use));

/** A project one commit ahead of a remote that holds each push until `release` exists. */
async function heldPush(project: string) {
  const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
  const remote = `${project}/../remote.git`;
  await git("init", "--bare", "--quiet", "--initial-branch=main", remote);
  await git("remote", "add", "origin", remote);
  await git("push", "--quiet", "-u", "origin", "main");
  await git("remote", "set-head", "origin", "main");
  await git("switch", "--quiet", "-c", "feature");
  await git("push", "--quiet", "-u", "origin", "feature");
  await git(
    "-c",
    "user.name=Scenario",
    "-c",
    "user.email=scenario@example.invalid",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "Work to push",
  );
  const hook = `${remote}/hooks/pre-receive`;
  await files((fs) =>
    fs
      .writeFileString(
        hook,
        "#!/bin/sh\necho $$ > pushing\nfor _ in $(seq 300); do [ -e release ] && exit 0; sleep 0.1; done\nexit 1\n",
      )
      .pipe(Effect.andThen(fs.chmod(hook, 0o755))),
  );
  return {
    pushing: () => files((fs) => fs.exists(`${remote}/pushing`)),
    /** Whether the held push still runs. */
    held: async () => {
      const pid = (await files((fs) => fs.readFileString(`${remote}/pushing`))).trim();
      return (await runPromise(run("kill", ["-0", pid], { allowExit: [0, 1] }))).exitCode === 0;
    },
    release: () => files((fs) => fs.writeFileString(`${remote}/release`, "")),
    pushed: async () =>
      (await git("--git-dir", remote, "log", "-1", "--format=%s", "feature")).stdout.trim(),
  };
}

test("A push finishes when its connection closes", WEB, async ({ t3, app, browser, screen }) => {
  const remote = await heldPush(await t3.project("demo"));
  await browser.addInitScript(() => {
    const sockets = new Set<WebSocket>();
    const NativeWebSocket = WebSocket;
    globalThis.WebSocket = class extends NativeWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        // Vite reloads the page when its own socket closes.
        if (protocols?.includes("vite-hmr")) return;
        sockets.add(this);
        this.addEventListener("close", () => {
          sockets.delete(this);
          document.documentElement.dataset.scenarioSocket = "closed";
        });
      }
    };
    document.addEventListener("scenario-disconnect", () => {
      for (const socket of sockets) socket.close();
    });
  });

  await t3.open("/", { threadDetailsItems: { gitActions: true } });
  await screen.getByRole("button", "Git action options").tap();
  await screen.getByRole("menuitem", "Push", { exact: true }).tap();
  await expect.poll(remote.pushing).toBe(true);

  await browser.evaluate(() => {
    document.dispatchEvent(new Event("scenario-disconnect"));
    return null;
  });
  await browser.locator('html[data-scenario-socket="closed"]').waitFor({ state: "attached" });
  await app.screenshot("push-after-connection-closed");

  await remote.release();
  await expect.poll(remote.pushed).toBe("Work to push");
  await screen.getByRole("button", "Create PR", { exact: true }).waitFor();
  await app.screenshot("push-finished");
});

test("Cancel stops a push", WEB, async ({ t3, app, screen }) => {
  const remote = await heldPush(await t3.project("demo"));
  await t3.open("/", { threadDetailsItems: { gitActions: true } });
  await screen.getByRole("button", "Git action options").tap();
  await screen.getByRole("menuitem", "Push", { exact: true }).tap();
  await expect.poll(remote.pushing).toBe(true);
  expect(await remote.held()).toBe(true);
  await screen.getByRole("button", "Cancel", { exact: true }).tap();
  await expect.poll(remote.held).toBe(false);
  await app.screenshot("push-cancelled");
  expect(await remote.pushed()).toBe("Initial commit");
});
