# The Environment's browser in the panel

This project's addition to upstream's [built-in browser](../user/browser.md). A Lazurio Environment runs one browser for everyone who works in it: its people, their agents and Lazurio's own view of it. Whoever signs in to a site there is signed in for all of them. Upstream's server starts a headless browser of its own instead. That one would have separate sign-ins, and an Environment does not run the [host setup](../user/remote-access.md#browser-host-setup) that it needs.

So in a Lazurio Environment the panel, its tabs and the agents' browser tools stay upstream's, and the pages behind them are windows of the Environment's browser. Outside an Environment, nothing changes.

| What                    | In a Lazurio Environment                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A tab                   | A window of the Environment's browser. Lazurio lists it as open in Lazurio Chat, and people and other agents can use it there. Closing it closes only that window.  |
| Profiles                | Only the shared browser and incognito are on offer, as the Environment shares its sign-ins. A profile saved elsewhere opens the shared one. Clearing is refused.    |
| Clear cookies           | Signs out of the open site only.                                                                                                                                    |
| Clear cache             | Clears the cache of the whole browser. Sign-ins stay.                                                                                                               |
| A download              | Stays in the person's Downloads folder. The panel offers it as upstream does, and the agent sees it.                                                                |
| Permissions, user agent | The browser keeps its own. Sites see the browser that people signed in with.                                                                                        |
| Tabs of others          | Chat does not stay attached to them. Their dialogs stay open for whoever they belong to.                                                                            |
| Archiving a thread      | Closes its tabs, as deleting it does.                                                                                                                               |
| An agent's idle page    | Up to five stay open for 48 hours after an agent last used them, so that a person may answer the next day. Upstream closes a page after half an hour.               |
| The server stops        | Its tabs stay as they are, with what was typed in them, also when it crashes or is updated. The next server shows them in the same threads and loads nothing again. |
| The browser ends        | The panel's tabs end, as with upstream. When no server runs just then, the next one shows them as closed. It loads such a page only when someone asks for it.       |

## Where it is

[`environmentBrowser.ts`](../../apps/server/src/lazurio/environmentBrowser.ts) takes the place of upstream's `ServerBrowserContexts` through upstream's own seam, `ServerBrowserContextsProvider`, and `server.ts` provides it. It is active only where Lazurio names its folder in `T3CODE_LAZURIO_FOLDER`. It connects to the browser's DevTools on `127.0.0.1:9222` when the first tab opens, and again after the browser restarts.

Playwright attaches to every page of a browser that it connects to and waits for each. A page that waits at a dialog would hold up the panel for everyone, and any page could tell that it is attached, because its console gets slower. [`ownPages.ts`](../../apps/server/src/lazurio/ownPages.ts) is therefore the connection that Playwright gets. It passes on only the pages that the server opens and the ones that those open, and lets go of any other as soon as the browser names it. A new page or worker waits for the connection at its start, so it is told to go on first and let go of once the browser has confirmed that. Let go of at once, a worker would never start, and a site that has one would not load.

When the browser ends, `ownPages.ts` also answers what Playwright still waits for. Playwright alone would wait forever for an answer about a page, and a server that stops at the same moment would wait with it.

The server leaves its pages open when it stops, and the next one takes them over. [`heldTabs.ts`](../../apps/server/src/lazurio/heldTabs.ts) keeps two lists of them for that, which only the Environment's own account can read:

- `$XDG_RUNTIME_DIR/lazurio-browser/holders/t3-chat.json` is for Lazurio, which closes a tab of the shared browser that nobody holds. It names the pages and the server's process. The ones that this server has not taken over yet are also in `free`, so that a person can work in them in Lazurio's own view meanwhile. Without a page there is no file. The format is Lazurio's, described in [LazurioPlatform's `docs/environment-browser.md`](https://github.com/Lazurio/LazurioPlatform/blob/main/docs/environment-browser.md).
- `server-browser/lazurio-tabs.json` in the server's state folder is for the next server. It names each tab's thread, page, address and settings, and nothing from inside the page.

At its start the server puts the tabs back whose threads are neither archived nor deleted, and takes over their pages one by one, so that one that waits at a dialog holds up no other. A tab whose page is gone says `ERR_BROWSER_CLOSED` instead. To load the address again could repeat what an agent or a person did there, so that stays up to them. A page without an address stays as well, because another page may have written a form into it. If the server stopped before a tab's page went anywhere, the tab is empty. When the server stops, it cancels the dialogs that are open in its own pages, because the next one could neither see nor answer them.

The browser writes a download under its GUID into `~/Downloads/.incoming`, and Lazurio's service moves it into Downloads under a free name as soon as it is complete. The server opens the file when the download begins and copies it for the panel through that handle. Names in Downloads may be alike, and the handle cannot take another file for this one. When it has no complete file, the panel offers nothing, and the person still has theirs in Downloads.

An agent fills in a form or a draft and asks whether to send it. Upstream closes the page of an agent after half an hour in which no agent used it and nobody watched it, so an answer in the evening or the next morning found nothing to go on with. [`waitingPages.ts`](../../apps/server/src/lazurio/waitingPages.ts) says which of these pages stay: five at the most, because every page takes memory from everyone in the Environment. The ones in which an agent did more than look go first, then the ones used last. The rest close as with upstream. This part can go once upstream lets a server set how long such a page stays, or closes none that waits for an answer.

The seam in `preview/ServerBrowser.ts` has six members more than upstream's. All are optional, and without them upstream's code runs as before:

- `kept` and `keptPage`, the tabs that an earlier server left and the page of each. `grantPreviewPermissions` also gets the tab, to list its page. `PreviewManager` has `restore`, which puts the tabs back.
- `keepIdle`, which picks the idle pages of agents that stay open.
- `pagePainting`, because this browser cannot minimize a window, as the next section says. It is only there when the host asks for it.
- `clearCookies`, because upstream clears every cookie of the browser it owns.
- `keepPageSize`, because a window on a real screen lays its page out at its own size again after it has shown another tab, such as the one a link opens. The panel's picture and an agent's screenshots would keep that size, and clicks in the panel would miss. Upstream's code calls it when the browser says that the page is visible, before an agent's step, and for a picture of another size.

Two corrections help every browser. Remove each when upstream does the same. While someone else controls a tab, such as an agent, Reload on its page that cannot be shown is off, like the one in the toolbar. It used to do nothing (`PreviewUnreachable.tsx`). The other is in `ServerBrowser.ts`. Chromium can draw no frame after a resize, and an idle page never sends another. The panel then kept a blurred picture of the old size, and upstream refused the first click on it. A window on a real screen does this often. A viewer now gets a still 200 ms after a resize that brought no frame.

Three more are upstream's own fixes that it has not merged yet. A window that a page opens goes to whoever controls that page, also after a person has taken over from an agent ([pingdotgg/t3code#47878](https://github.com/pingdotgg/t3code/pull/47878)). Archiving a thread closes its tabs ([pingdotgg/t3code#61598](https://github.com/pingdotgg/t3code/pull/61598)). A tab that an agent opens belongs to its thread, not to one run of the agent, so an agent that waited more than two minutes for an answer can go on in it ([pingdotgg/t3code#59020](https://github.com/pingdotgg/t3code/pull/59020)). Drop each one with the upstream release that brings it.

## Pages that nobody watches

This is off. A host turns it on with `T3CODE_LAZURIO_STOP_UNWATCHED=1` in the environment of the server, and it holds from the server's next start. Without it the server does upstream's minimizing, which changes nothing on this screen, and every page goes on drawing.

A page that moves, such as a loading screen, is drawn on the processor, and one alone can take a whole core. Upstream minimizes the window of a page that nobody has watched for two minutes. The Environment's screen has no window manager, and Lazurio does not want one, so Chrome cannot minimize anything there. [`unwatchedWindows.ts`](../../apps/server/src/lazurio/unwatchedWindows.ts) writes on the page's window what a window manager would write, `_NET_WM_STATE_HIDDEN`. Chrome believes it and stops drawing. Timers, connections, sound and downloads go on. The server speaks the few X11 requests for this itself, so it needs no other program.

DevTools does not say which window of the screen is a page's. The server therefore moves the page's window once to a place where no other window is, and takes the one that appears there. It never writes on any other.

Others can use the same page, so it stops only while nobody at all looks at it:

- Chrome says when a page becomes visible, also because of another DevTools client. Lazurio's own view and everyone who takes a picture do that. The server then lets the page draw at once, and leaves it so until Chat itself has used the page again. A page that someone already watches does not stop.
- agent-browser makes no page visible, and its input would wait for a picture. It writes the page of each session into `$XDG_RUNTIME_DIR/agent-browser/<session>.target`. A page that is named there does not stop, and a stopped one draws as soon as it is named.
- A mouse move, a click or a key over DevTools from anyone else ends the stop too. A script in a world of its own, which the page cannot see, tells the server of it, and it is there only while the page is stopped. DevTools itself does not say that another client has attached. Lazurio's view service is attached to every page all the time, so that alone would say nothing.
- A page that loads another address draws again for up to a minute, because a new page may need a picture before it is ready.
- Anything unexpected leaves the page drawing: a screen that does not answer, a window that is not found, a page in fullscreen. The same goes for a page whose scripts do not answer once it has stopped. Chrome can hide a window in the middle of a frame, and the scripts then wait for the end of that frame. Such a page draws again after two seconds, and the next attempt is a minute later.

To draw again, a DevTools command is enough, so a page comes back also when the screen does not answer. A server that ends lets its pages draw, and one that starts does so with those that a crash left stopped.

Remove this when the screen gets a window manager, or when Chrome can stop a page's drawing over DevTools.

## Limits

- A window that someone else's page opens, such as a link's, stays empty until the server has let go of it. That takes milliseconds, but a server that does not respond holds it up. Every Playwright client of the browser does this.
- A link that opens a new tab only to download leaves the file in Downloads, but the panel says nothing.
- A stopped page is hidden from its own point of view, like a background tab. Its work in animation frames pauses. Input over DevTools that says nothing before a picture waits: a scroll or a touch without a mouse move, a mouse move on a site without HTTPS, and one in a frame of another site. A program that works on the Environment's screen itself sees an old or an empty picture of the page there, and its clicks do not reach the page.
- A page goes on drawing after someone has watched it in Lazurio's own view, until the view service restarts, and so does an incognito tab. The view service keeps the page focused. If it let go, the page would lose its focus, also while a person or an agent works in it in Chat, and an open menu could close.
- The floating preview counts as watching, and Chat shows it when the panel closes. So does a panel behind an open Settings dialog.
- Someone who works in the same tab in Lazurio's own view gives its window the size of theirs. If the page is still at that moment, the panel's picture can keep that size, and clicks miss, until the page changes or the person returns to the tab.
- A site may sign the person out, or let a form expire, before the 48 hours are over.
- What an agent did in a page does not outlive the server. The next one takes over a page that waits, for another 48 hours, but no longer prefers it to those that agents have only read.
- Control does not outlive the server. An agent's tab is the agent's again, also where a person had taken it over.
- An incognito tab ends with the server.
- A page that was loading when the server stopped, and failed before the next one took it over, keeps saying that it loads until someone loads it again. The panel's picture shows the browser's error.
- A window that a page opens while no server runs does not come to the panel. Lazurio's own view shows it.
- A window that a page filled without an address and without `document.write` looks empty in the panel, because T3 takes it for a new tab. A restart changes nothing about that. Lazurio's own view shows it.
- After a crash, a page that waits at a dialog is missing in the panel until someone answers the dialog in Lazurio's own view.
- A download that is under way when the server stops ends in Downloads, but the panel says nothing.
- `html_preview` still needs upstream's headless browser.

## Tests

`environmentBrowser.test.ts` runs upstream's real server browser against a real Chromium: a tab is a window of the shared browser and ends alone, someone else's open dialog, a page that a tab opens, a page keeps its size, a page that waits until the next day, downloads with similar and with equal names, the cookies of one site, and incognito. `unwatchedWindows.test.ts` stops and starts pages of a real Chromium on a scripted screen. That a real window without a window manager behaves the same can only be tried on Xvfb with the full Chrome, which CI does not have. Several of the tests of `environmentBrowser.test.ts` end a server and start the next one, or end the browser: tabs that stay, also with a page that has no address, pages that closed meanwhile or went nowhere, archived threads, and dialogs. They reach into code that upstream changes often, so they also guard every update to a new upstream version. A server with `T3CODE_LAZURIO_FOLDER` set connects to the Environment's own browser, so by hand test it only on a machine or in a network namespace that has a browser for the test.

## Removal

Remove it when upstream can use a browser that the host already runs, and hold its tabs there without touching the data of others, or when Lazurio no longer shares one browser in an Environment. Removal needs no data migration: the server keeps nothing but the list of its open tabs.
