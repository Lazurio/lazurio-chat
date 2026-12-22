import { expect, it, vi } from "vite-plus/test";

import { showBootError } from "./bootError";

it("keeps startup diagnostics on screen without a report link or triage command", () => {
  const shell = document.createElement("div");
  shell.id = "boot-shell";
  document.body.append(shell);
  using _shell = { [Symbol.dispose]: () => shell.remove() };
  using _log = vi.spyOn(console, "error").mockImplementation(() => {});

  showBootError(new Error("Cannot load https://test.invalid/app.js?token=SECRET"));

  const details = shell.querySelector("pre")?.textContent;
  expect(details).toContain("Cannot load /app.js");
  expect(details).not.toMatch(/test\.invalid|SECRET/);
  expect(shell.textContent).toContain("Copy error details");
  expect(shell.textContent).toContain("Reload");
  expect(shell.textContent).not.toMatch(/bug report|triage|GitHub/i);
  expect(shell.querySelector("a, form, code, [aria-label='Copy command']")).toBeNull();
});
