import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { previewThreads } from "@t3tools/client-runtime/thread-row-preview-threads";
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";
import type { ComponentProps } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { SidebarThreadRow } from "~/components/sidebar/SidebarThreadRow";
import { DEFAULT_SIDEBAR_ROW_LAYOUT } from "~/components/sidebar/sidebarRowLayout";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  applyThemePalette,
  environmentThemeDefinitionsAtom,
  publishedThemeDefinitions,
} from "~/themePalette";
import { render } from "../../test/render";
import { SERVER_THEME_ID } from "./palette";
import { PHONE_DRAWER } from "./PhoneDrawer";

/** The accents that an Environment can publish, for the light and the dark appearance. */
const ACCENTS = {
  quartz: ["0.520 0.200 260", "0.640 0.190 260"],
  onyx: ["0.280 0.020 265", "0.930 0.010 265"],
  lapis: ["0.420 0.270 266", "0.630 0.210 266"],
  "lapis, brighter": ["0.420 0.270 266", "0.715 0.210 266"],
  aquamarine: ["0.535 0.120 200", "0.800 0.130 200"],
  emerald: ["0.535 0.140 162", "0.790 0.170 162"],
  topaz: ["0.740 0.160 85", "0.850 0.160 85"],
  carnelian: ["0.630 0.190 45", "0.730 0.170 45"],
  ruby: ["0.550 0.220 15", "0.670 0.210 15"],
  amethyst: ["0.520 0.200 305", "0.710 0.170 305"],
} as const;
const THEMES = [...Object.keys(ACCENTS), ...BUILT_IN_THEMES.map(({ id }) => id), "none"];

const root = document.documentElement;

function wearTheme(name: string, mode: "light" | "dark"): Disposable {
  const accents = ACCENTS[name as keyof typeof ACCENTS];
  if (accents) {
    const [light, dark] = accents.map((accent) => ({ accent: `oklch(${accent})` }));
    const published = publishedThemeDefinitions([
      {
        id: SERVER_THEME_ID,
        name,
        appearance: "light",
        colors: light!,
        variants: { dark: dark! },
      },
    ]);
    localStorage.setItem("t3code:environment-themes:v1", JSON.stringify(published));
    appAtomRegistry.refresh(environmentThemeDefinitionsAtom);
  }
  root.classList.toggle("dark", mode === "dark");
  applyThemePalette(accents ? SERVER_THEME_ID : name === "none" ? mode : name, mode);
  return {
    [Symbol.dispose]() {
      localStorage.clear();
      appAtomRegistry.refresh(environmentThemeDefinitionsAtom);
      applyThemePalette("light", "light");
      root.classList.remove("dark");
    },
  };
}

const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;

interface Layer {
  readonly color: string;
  readonly opacity: number;
}

/** What `layers` look like painted over each other. */
function painted(layers: ReadonlyArray<Layer>): ReadonlyArray<number> {
  context.globalAlpha = 1;
  context.clearRect(0, 0, 1, 1);
  for (const { color, opacity } of layers) {
    context.globalAlpha = opacity;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
  }
  return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
}

const luminance = (layers: ReadonlyArray<Layer>) =>
  painted(layers)
    .map((value) => value / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index]!, 0);

/** The backgrounds under `element`, from the sidebar's own up. */
function backgrounds(element: Element): ReadonlyArray<Layer> {
  const layers: Array<Layer> = [];
  for (let node = element; ; node = node.parentElement!) {
    layers.unshift({ color: getComputedStyle(node).backgroundColor, opacity: 1 });
    if (node.matches("[data-ground]")) return layers;
  }
}

/** Every visible text of the row and its mark, with the contrast on what is painted under it. */
function contrasts(row: HTMLElement) {
  const parts: Array<{ part: string; ratio: number; needed: number }> = [];
  for (const element of row.querySelectorAll<HTMLElement | SVGElement>("*")) {
    const text = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent!.trim())
      .join("");
    const isMark = element.matches('[data-slot="main-chat-icon"]');
    // A phone's row says its status with an icon alone.
    const isIcon = element.matches('[data-testid="sidebar-row-phone"] svg');
    if (text === "" && !isMark && !isIcon) continue;
    const box = element.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    let opacity = 1;
    for (let node: Element = element; node !== row; node = node.parentElement!)
      opacity *= Number(getComputedStyle(node).opacity);
    if (opacity === 0 || getComputedStyle(element).visibility === "hidden") continue;
    const grounds = backgrounds(element);
    const under = luminance(grounds);
    const ink = luminance([...grounds, { color: getComputedStyle(element).color, opacity }]);
    const [low, high] = [under, ink].toSorted((a, b) => a - b);
    parts.push({
      part: isMark ? "mark" : text || "icon",
      ratio: (high! + 0.05) / (low! + 0.05),
      // WCAG 2.2 asks less of an icon (1.4.11) than of a text (1.4.3).
      needed: isIcon ? 3 : 4.5,
    });
  }
  return parts;
}

const environmentId = EnvironmentId.make("environment-colors");
const samples = previewThreads({
  environmentId,
  providerInstanceId: ProviderInstanceId.make("codex"),
  now: Date.parse("2026-03-17T19:12:28.000Z"),
  random: null,
});
const idle = samples.find(({ wokeAt, thread }) => wokeAt === null && thread.latestRun === null)!;
const like = (name: string, thread: Partial<EnvironmentThreadShell>) => ({
  ...idle,
  thread: { ...idle.thread, title: name, ...thread },
});
const working = samples.find(({ thread }) => thread.runtime?.status === "running")!;
const failed = samples.find(({ thread }) => thread.runtime?.status === "failed")!;
/** One row for each status that a row can show. */
const rows = [
  // The one with the main Chat's own project, so with its mark.
  { ...idle, project: { ...idle.project, title: "Coordinator", projectIcon: null } },
  ...samples,
  like("asks for an action", {
    hasPendingUserInput: true,
    pendingBackgroundTasks: [{ taskId: "task", kind: "subagent", needsUserAction: true }],
  } as Partial<EnvironmentThreadShell>),
  like("guest", { pendingGuestMessageCount: 1 }),
  like("offline", {
    connectionPhase: "offline",
    runtime: { ...working.thread.runtime! },
  }),
  {
    ...failed,
    thread: {
      ...failed.thread,
      title: "limited",
      runtime: { ...failed.thread.runtime!, lastErrorClass: "usage_limit" as const },
    },
  },
];

const noop = () => {};
type RowProps = ComponentProps<typeof SidebarThreadRow>;
const Row = ({
  sample,
  ...props
}: { sample: (typeof rows)[number] } & Pick<RowProps, "variant" | "isActive">) => (
  <SidebarThreadRow
    preview
    mainChat
    thread={sample.thread}
    layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
    variantAction="settle"
    settlementSupported={false}
    snoozeSupported={false}
    pinningSupported={false}
    multiplePullRequestsSupported
    isPinned
    dropVerb={null}
    dragOverPinned={false}
    sweepAction={null}
    snoozedUntil={null}
    wokeAt={sample.wokeAt}
    isRouteThread={props.isActive}
    readOpensPullRequestsInRightPanel={() => false}
    jumpLabel={null}
    environmentLabel="Workspace"
    environmentMachine="server"
    project={sample.project}
    projectDisplayName={sample.project.title}
    providerEntryByInstanceId={new Map()}
    timestampFormat="24-hour"
    onThreadClick={noop}
    onThreadActivate={noop}
    onStartRename={noop}
    onRenameTitleChange={noop}
    onCommitRename={noop}
    onCancelRename={noop}
    isRenaming={false}
    renamingTitle=""
    onContextMenu={noop}
    onSettle={noop}
    onActionSweepStart={noop}
    onUnsettle={noop}
    onSnooze={noop}
    onUnsnooze={noop}
    onUnpin={noop}
    onAcknowledgeWoke={noop}
    {...props}
  />
);

it.each(THEMES.flatMap((theme) => (["light", "dark"] as const).map((mode) => ({ theme, mode }))))(
  "is readable on $theme $mode in every state",
  async ({ theme, mode }) => {
    await page.viewport(2400, 1200);
    using _theme = wearTheme(theme, mode);
    await using screen = await render(
      <div className="flex">
        {(["desktop", "phone", "drawer"] as const).map((place) => (
          <div
            key={place}
            data-ground
            className="flex bg-sidebar"
            // On a phone the sheet around the sidebar paints its background, beside the Lazurio
            // panel another one.
            {...(place === "desktop" ? { "data-app-sidebar": "" } : {})}
            {...(place === "drawer"
              ? { style: { backgroundColor: PHONE_DRAWER.style.backgroundColor } }
              : {})}
          >
            {(place === "drawer" ? (["phone"] as const) : (["card", "folder"] as const)).map(
              (variant) =>
                [false, true].map((isActive) => (
                  <ul key={`${variant}:${isActive}`} data-app-sidebar className="w-72 p-1">
                    {rows.map((sample) => (
                      <Row
                        key={sample.thread.title}
                        sample={sample}
                        variant={variant}
                        isActive={isActive}
                      />
                    ))}
                  </ul>
                )),
            )}
          </div>
        ))}
      </div>,
    );
    const shown = [...screen.container.querySelectorAll<HTMLElement>("[data-sidebar-row]")];
    const unreadable: Array<string> = [];
    let measured = 0;
    const measure = (row: HTMLElement, state: string) => {
      const ground = painted(backgrounds(row));
      expect(ground).not.toEqual(painted(backgrounds(row.closest("[data-ground]")!)));
      for (const { part, ratio, needed } of contrasts(row)) {
        measured += 1;
        if (ratio < needed) unreadable.push(`${state}: ${part} ${ratio.toFixed(2)}`);
      }
      return ground;
    };
    // The pointer changes only the background, so one real hover gives it for every row.
    const ground = measure(shown[0]!, "rest");
    await userEvent.hover(shown[0]!);
    expect(measure(shown[0]!, "hovered")).not.toEqual(ground);
    const hovered = getComputedStyle(shown[0]!).backgroundColor;
    await userEvent.unhover(shown[0]!);
    // One color for a state, whatever the row is like. The pointer rests on one of them.
    const colors = shown
      .filter((row) => !row.matches(":hover"))
      .map((row) => `${row.ariaCurrent} ${getComputedStyle(row).backgroundColor}`);
    expect(new Set(colors).size).toBe(2);
    for (const row of shown) {
      if (row.hasAttribute("aria-current")) {
        measure(row, "open");
        continue;
      }
      measure(row, "rest");
      row.style.backgroundColor = hovered;
      measure(row, "hovered");
    }
    expect(unreadable).toEqual([]);
    expect(measured).toBeGreaterThan(rows.length * 2 * 8);
  },
);
