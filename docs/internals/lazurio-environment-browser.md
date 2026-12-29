# The Environment's browser in the panel

This project's addition to upstream's [built-in browser](../user/browser.md). A Lazurio Environment runs one browser for everyone who works in it: its people, their agents and Lazurio's own view of it. Whoever signs in to a site there is signed in for all of them. Upstream's server starts a headless browser of its own instead. That one would have separate sign-ins, and an Environment does not run the [host setup](../user/remote-access.md#browser-host-setup) that it needs.

So in a Lazurio Environment the panel, its tabs and the agents' browser tools stay upstream's, and the pages behind them are windows of the Environment's browser. Outside an Environment, nothing changes.

| What                    | In a Lazurio Environment                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A tab                   | A window of the Environment's browser. Lazurio lists it as open in Lazurio Chat, and people and other agents can use it there. Closing it closes only that window. |
| Profiles                | Only the shared browser and incognito are on offer, as the Environment shares its sign-ins. A profile saved elsewhere opens the shared one. Clearing is refused.   |
| Clear cookies           | Signs out of the open site only.                                                                                                                                   |
| Clear cache             | Clears the cache of the whole browser. Sign-ins stay.                                                                                                              |
| A download              | Stays in the person's Downloads folder. The panel offers it as upstream does, and the agent sees it.                                                               |
| Permissions, user agent | The browser keeps its own. Sites see the browser that people signed in with.                                                                                       |
| Tabs of others          | Chat does not stay attached to them. Their dialogs stay open for whoever they belong to.                                                                           |
| Archiving a thread      | Closes its tabs, as deleting it does.                                                                                                                              |
| The server stops        | Its tabs end within seconds, and after a crash once the server runs again. The browser and everyone else's tabs stay.                                              |
| The browser restarts    | The panel's tabs end, as with upstream. The next one opens in the new browser.                                                                                     |

## Where it is

[`environmentBrowser.ts`](../../apps/server/src/lazurio/environmentBrowser.ts) takes the place of upstream's `ServerBrowserContexts` through upstream's own seam, `ServerBrowserContextsProvider`, and `server.ts` provides it. It is active only where Lazurio names its folder in `T3CODE_LAZURIO_FOLDER`. It connects to the browser's DevTools on `127.0.0.1:9222` when the first tab opens, and again after the browser restarts.

Playwright attaches to every page of a browser that it connects to and waits for each. A page that waits at a dialog would hold up the panel for everyone, and any page could tell that it is attached, because its console gets slower. [`ownPages.ts`](../../apps/server/src/lazurio/ownPages.ts) is therefore the connection that Playwright gets. It passes on only the pages that the server opens and the ones that those open, and lets go of any other as soon as the browser names it.

Lazurio closes a tab of the shared browser that nobody holds. The server therefore lists its open tabs in `$XDG_RUNTIME_DIR/lazurio-browser/holders/t3-chat.json`, and removes the file when it has none. The format is Lazurio's, described in [LazurioPlatform's `docs/environment-browser.md`](https://github.com/Lazurio/LazurioPlatform/blob/main/docs/environment-browser.md).

The browser writes a download under its GUID into `~/Downloads/.incoming`, and Lazurio's service moves it into Downloads under a free name as soon as it is complete. The server opens the file when the download begins and copies it for the panel through that handle. Names in Downloads may be alike, and the handle cannot take another file for this one. When it has no complete file, the panel offers nothing, and the person still has theirs in Downloads.

The seam in `preview/ServerBrowser.ts` has two members more than upstream's. Both are optional, and without them upstream's code runs as before:

- `clearCookies`, because upstream clears every cookie of the browser it owns.
- `keepPageSize`, because a window on a real screen lays its page out at its own size again after it has shown another tab, such as the one a link opens. The panel's picture and an agent's screenshots would keep that size, and clicks in the panel would miss. Upstream's code calls it when the browser says that the page is visible, before an agent's step, and for a picture of another size.

One correction in the same file helps every browser. Chromium can draw no frame after a resize, and an idle page never sends another. The panel then kept a blurred picture of the old size, and upstream refused the first click on it. A window on a real screen does this often. A viewer now gets a still 200 ms after a resize that brought no frame. Remove it when upstream does the same.

Three more are upstream's own fixes that it has not merged yet. A window that a page opens goes to whoever controls that page, also after a person has taken over from an agent ([pingdotgg/t3code#47878](https://github.com/pingdotgg/t3code/pull/47878)). Archiving a thread closes its tabs ([pingdotgg/t3code#61598](https://github.com/pingdotgg/t3code/pull/61598)). A tab that an agent opens belongs to its thread, not to one run of the agent, so an agent that waited more than two minutes for an answer can go on in it ([pingdotgg/t3code#59020](https://github.com/pingdotgg/t3code/pull/59020)). Drop each one with the upstream release that brings it.

## Limits

- A window that someone else's page opens, such as a link's, stays empty until the server has let go of it. That takes milliseconds, but a server that does not respond holds it up. Every Playwright client of the browser does this.
- A link that opens a new tab only to download leaves the file in Downloads, but the panel says nothing.
- Upstream minimizes the window of a page that nobody has watched for two minutes. The Environment's screen has no window manager, so nothing happens, and others who watch the tab keep their picture.
- Someone who works in the same tab in Lazurio's own view gives its window the size of theirs. If the page is still at that moment, the panel's picture can keep that size, and clicks miss, until the page changes or the person returns to the tab.
- `html_preview` still needs upstream's headless browser.

## Tests

`environmentBrowser.test.ts` runs upstream's real server browser against a real Chromium: a tab is a window of the shared browser and ends alone, someone else's open dialog, a page that a tab opens, a page keeps its size, downloads with similar and with equal names, the cookies of one site, and incognito. A server with `T3CODE_LAZURIO_FOLDER` set connects to the Environment's own browser, so by hand test it only on a machine or in a network namespace that has a browser for the test.

## Removal

Remove it when upstream can use a browser that the host already runs, and hold its tabs there without touching the data of others, or when Lazurio no longer shares one browser in an Environment. Removal needs no data migration: the server keeps nothing but the list of its open tabs.
