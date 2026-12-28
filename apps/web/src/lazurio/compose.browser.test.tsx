import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { RightPanelSheet } from "~/components/RightPanelSheet";
import { ToastProvider } from "~/components/ui/toast";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { appAtomRegistry, AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { environmentProjects } from "~/state/projects";
import * as fakeShell from "../../test/fakeShell";
import { render } from "../../test/render";
import { folderProjectAtom } from "./compose";
import { ScreenView } from "./ScreenView";
import { ShellPanelHost } from "./ShellPanelHost";

const PROJECT = {
  id: ProjectId.make("folder"),
  environmentId: EnvironmentId.make("environment"),
  title: "Folder",
  workspaceRoot: "/folder",
};
const FOLDER = scopeProjectRef(PROJECT.environmentId, PROJECT.id);
const PLACE = "/screen?at=new%2Fexample%2Fdescribe";
const loadFakeShell = async (): Promise<unknown> => ({ subscribePanel: fakeShell.subscribePanel });

/** A screen on its page, or in the sheet of a phone, beside the page of a new thread. */
async function openScreen({
  folder = FOLDER,
  sheet,
}: {
  readonly folder?: typeof FOLDER | null;
  readonly sheet?: () => void;
} = {}) {
  const get = appAtomRegistry.get.bind(appAtomRegistry);
  const registry = vi.spyOn(appAtomRegistry, "get").mockImplementation(((atom: never) => {
    if (atom === folderProjectAtom) return folder;
    if (atom === environmentProjects.projectsAtom) return [PROJECT];
    return get(atom);
  }) as never);
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  fakeShell.defineScreen();
  fakeShell.resetShell();
  const root = createRootRoute({
    component: () => (
      <AppAtomRegistryProvider>
        <ToastProvider timeout={0}>
          <ShellPanelHost load={loadFakeShell}>
            <Outlet />
          </ShellPanelHost>
        </ToastProvider>
      </AppAtomRegistryProvider>
    ),
  });
  const Screen = () => {
    const { at } = screenRoute.useSearch();
    const view = <ScreenView screen="apps" at={at} onNavigate={() => {}} />;
    return sheet ? (
      <RightPanelSheet animationDurationMs={0} open onClose={sheet}>
        {view}
      </RightPanelSheet>
    ) : (
      view
    );
  };
  const screenRoute = createRoute({
    getParentRoute: () => root,
    path: "/screen",
    validateSearch: ({ at }: Record<string, unknown>) => ({ at: String(at) }),
    component: Screen,
  });
  const Draft = () => {
    const { draftId } = draftRoute.useParams();
    const prompt = useComposerDraftStore(
      (store) => store.getComposerDraft(DraftId.make(draftId))?.prompt,
    );
    return <textarea aria-label="Message" readOnly value={prompt ?? ""} />;
  };
  const draftRoute = createRoute({
    getParentRoute: () => root,
    path: "/draft/$draftId",
    component: Draft,
  });
  const router = createRouter({
    routeTree: root.addChildren([screenRoute, draftRoute]),
    history: createMemoryHistory({ initialEntries: [PLACE] }),
    disableGlobalCatchBoundary: true,
  });
  await router.load();
  const screen = await render(<RouterProvider router={router as never} />, { router: false });
  return {
    router,
    async [Symbol.asyncDispose]() {
      await screen[Symbol.asyncDispose]();
      registry.mockRestore();
    },
  };
}

const compose = page.getByRole("button", { name: "Compose", exact: true });
const message = page.getByRole("textbox", { name: "Message" });

it("opens the screen's message in one new thread, and Back returns to its place", async () => {
  await using app = await openScreen();
  await compose.dblClick();
  await expect.element(message).toHaveValue(fakeShell.PREPARED);
  expect(app.router.state.location.state.__TSR_index).toBe(1);
  app.router.history.back();
  await expect
    .element(page.getByRole("heading", { name: "App: new/example/describe" }))
    .toBeVisible();
});

it("stays on the screen and says so where no thread can take the message", async () => {
  const onClose = vi.fn();
  await using app = await openScreen({ sheet: onClose });
  vi.spyOn(app.router, "navigate").mockRejectedValue(new Error("The page did not load."));
  await compose.click();
  await expect.element(page.getByText("Lazurio Chat could not open a new thread.")).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  expect(app.router.state.location.href).toBe(PLACE);
});

it("offers the screen no message where Chat keeps no Folder", async () => {
  await using _app = await openScreen({ folder: null });
  await expect.element(page.getByRole("button", { name: "Close", exact: true })).toBeVisible();
  await expect.element(compose).not.toBeInTheDocument();
});
