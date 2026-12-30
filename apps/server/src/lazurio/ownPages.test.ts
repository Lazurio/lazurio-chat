// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Runs a real browser and a real site outside the Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { chromium } from "playwright-core";
import { expect, it } from "vite-plus/test";

import { connectToOwnPages } from "./ownPages.ts";

/** A site whose worker answers for all its pages but the one that installs it. */
const openSite = async () => {
  const server = NodeHttp.createServer((request, response) => {
    if (request.url === "/worker.js") {
      response.setHeader("content-type", "text/javascript");
      return response.end(`
        addEventListener("fetch", (event) => {
          const headers = { "content-type": "text/html" };
          event.respondWith(new Response("<title>from the worker</title>", { headers }));
        });`);
    }
    response.setHeader("content-type", "text/html");
    return response.end(`
      <title>from the site</title>
      <script type="module">
        await navigator.serviceWorker.register("/worker.js");
        const { active } = await navigator.serviceWorker.ready;
        if (active.state !== "activated")
          await new Promise((resolve) => active.addEventListener("statechange", resolve));
        document.title = "installed";
      </script>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as NodeNet.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    [Symbol.dispose]: () => server.close().closeAllConnections(),
  };
};

/** Playwright's browser, but nobody is attached to it. A Playwright would start every worker itself. */
const openBrowser = async () => {
  const launched = await chromium.launch({ headless: true });
  const session = await launched.newBrowserCDPSession();
  const { commandLine } = await session.send("SystemInfo.getInfo");
  await launched.close();
  const profile = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-own-pages-"));
  const browser = NodeChildProcess.spawn(
    commandLine.split(" ")[0]!,
    ["--headless", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${profile}`],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let said = "";
  for await (const part of browser.stderr) if ((said += part).includes("DevTools listening")) break;
  const endpoint = `http://${/ws:\/\/([^/]+)/.exec(said)![1]}`;
  const ask = async <A>(path: string, method = "GET") => {
    const response = await fetch(new URL(path, endpoint), { method });
    return (await response.json()) as A;
  };
  return {
    endpoint,
    open: (url: string) => ask<{ readonly id: string }>(`/json/new?${url}`, "PUT"),
    targets: () => ask<ReadonlyArray<{ id: string; type: string; title: string }>>("/json/list"),
    stop: (id: string) => fetch(new URL(`/json/close/${id}`, endpoint)),
    [Symbol.asyncDispose]: async () => {
      const ended = new Promise((resolve) => browser.once("exit", resolve));
      if (browser.kill("SIGKILL")) await ended;
      await NodeFSP.rm(profile, { recursive: true, force: true });
    },
  };
};

it("someone else's service worker starts while Chat is connected", async () => {
  using site = await openSite();
  await using browser = await openBrowser();
  const { transport } = await connectToOwnPages(browser.endpoint, 5_000, new Set());
  const chat = await chromium.connectOverCDP(transport, { noDefaults: true });
  const titleOf = async (id: string) =>
    (await browser.targets()).find((target) => target.id === id)?.title;

  const installing = await browser.open(site.url);
  await expect.poll(() => titleOf(installing.id), { timeout: 5_000 }).toBe("installed");

  // The next page waits until the worker has started again.
  const worker = (await browser.targets()).find(({ type }) => type === "service_worker")!;
  await browser.stop(worker.id);
  const next = await browser.open(site.url);
  await expect.poll(() => titleOf(next.id), { timeout: 5_000 }).toBe("from the worker");
  await chat.close();
});
