import { vcsActionLabelText, vcsActionResultTitle } from "@t3tools/client-runtime/state/vcs";
import type { GitRunStackedActionResult } from "@t3tools/contracts/git";
import { useMessages } from "gt-react";
import { expect, it } from "vite-plus/test";

import { render } from "../../test/render";

/** What the server sends, and what the Czech interface shows. */
const steps = [
  ["Preparing feature branch...", "Příprava nové větve…"],
  ["Generating commit message...", "Generování zprávy commitu…"],
  ["Committing...", "Vytváření commitu…"],
  ["Pushing...", "Odesílání commitů…"],
  ["Preparing PR...", "Příprava PR…"],
  ["Generating MR content...", "Generování textu MR…"],
  ["Creating pull request...", "Vytváření pull requestu…"],
  ["Creating change request...", "Vytváření change requestu…"],
  ["A step of a newer server...", "A step of a newer server..."],
] as const;
const results = [
  ["Committed 1a2b3c4", "Commit 1a2b3c4 je vytvořený"],
  ["Pushed 1a2b3c4 to origin/notes", "Commit 1a2b3c4 je odeslaný do origin/notes"],
  ["Pushed to origin/notes", "Odesláno do origin/notes"],
  ["Opened PR #1234", "PR #1234 je otevřený"],
  ["Done", "Hotovo"],
  ["A result of a newer server", "A result of a newer server"],
] as const;

const result = (title: string): GitRunStackedActionResult => ({
  action: "commit_push",
  branch: { status: "skipped_not_requested" },
  commit: { status: "created", commitSha: "1a2b3c4d5e6f" },
  push: { status: "pushed", branch: "notes", upstreamBranch: "origin/notes" },
  pr: { status: "opened_existing", number: 1234 },
  toast: { title, cta: { kind: "none" } },
});

function Shown() {
  const m = useMessages();
  return [
    ...steps.map(([label]) => vcsActionLabelText({ currentLabel: label, hookName: null }, m)),
    ...results.map(([title]) => vcsActionResultTitle(result(title), m)),
  ].map((text) => <p key={text}>{text}</p>);
}

it("shows the server's Git steps and results in the user's language", async () => {
  await using screen = await render(<Shown />, { router: false, locale: "cs" });

  expect([...screen.container.querySelectorAll("p")].map((line) => line.textContent)).toEqual(
    [...steps, ...results].map(([, czech]) => czech),
  );
});
