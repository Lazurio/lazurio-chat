import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([undefined, "Desktop Preview"])(
  "uses the same visible and accessible name with desktop base name %s",
  async (baseName) => {
    if (baseName) {
      vi.stubGlobal("window", { desktopBridge: { getAppBranding: () => ({ baseName }) } });
    }
    const { StandalonePageHeader } = await import("./standalone-page");
    const html = renderToStaticMarkup(
      <StandalonePageHeader context="Agent sign-in" title="Pair" description="Enter a token" />,
    );
    const name = baseName ?? "Lazurio Chat";
    expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain(`>${name}</span>`);
    expect(html).toContain("Agent sign-in");
  },
);
