import { DEFAULT_MESSAGES, parsePatchFiles } from "@pierre/diffs";
import { setLocale } from "gt-react";
import { expect, it, vi } from "vite-plus/test";

import { StyledDiffCodeView } from "~/components/diffs/StyledDiffCodeView";
import { act, render } from "../../test/render";
import { DIFF_TEXTS } from "./diffTexts";

const patch = `diff --git a/notes.txt b/notes.txt
--- a/notes.txt
+++ b/notes.txt
@@ -1,2 +1,2 @@
-line 1
+changed 1
 line 2
@@ -5,2 +5,2 @@
 line 5
-line 6
+changed 6
`;

it("knows every text of the diff library as the library writes it", () => {
  // An update that adds a text or rewords one would leave it in English.
  expect(DIFF_TEXTS).toEqual(DEFAULT_MESSAGES);
});

it("writes the rows between changes in the user's language", async () => {
  const fileDiff = parsePatchFiles(patch)[0]!.files[0]!;
  await using screen = await render(
    <StyledDiffCodeView
      style={{ height: 300, width: 800, overflow: "auto" }}
      items={[{ type: "diff", id: "notes", fileDiff }]}
      options={{
        theme: "pierre-dark",
        diffStyle: "unified",
        // With it, the end of a partial diff offers the rest of the file.
        loadDiffFiles: () => Promise.reject(new Error("This test loads no file.")),
      }}
    />,
    // This viewer fixture does not navigate or read router state.
    { router: false, locale: "cs" },
  );
  const text = () =>
    screen.container.querySelector("diffs-container")?.shadowRoot?.querySelector("[data-diff]")
      ?.textContent;

  await vi.waitFor(() => expect(text()).toContain("2 nezměněné řádky"));
  expect(text()).toContain("Mohou tu být další nezměněné řádky");

  await act(() => setLocale("en"));

  await vi.waitFor(() => expect(text()).toContain("2 unmodified lines"));
  expect(text()).toContain("More unchanged context may be available");
});
