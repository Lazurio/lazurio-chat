// oxlint-disable effecttsgo/node-builtin-import -- reads the repository playbook synchronously to compare it with the bundled copy
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

import { buildTriageSeedPrompt, TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("stays byte-identical to .github/triage/PLAYBOOK.md", () => {
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  assert.equal(TRIAGE_PLAYBOOK, NodeFS.readFileSync(canonicalPath, "utf8"));
});

it.each([
  { kind: "app", client: "web" },
  { kind: "cli", cliVersion: "1.0.0", launchedAs: "t3 triage" },
] as const)("keeps $kind diagnosis and approved fixes in the bundled playbook", (entry) => {
  const prompt = buildTriageSeedPrompt({ entry, contextFilePath: "/test/context.md" });
  assert.include(prompt, "/test/context.md");
  assert.notMatch(prompt, /raw\.githubusercontent|PLAYBOOK\.md|newer playbook|npx t3 triage/i);
  assert.notMatch(prompt, /via-triage|createIssue|issues\/new|file an issue|offer to comment/i);
  assert.include(prompt, "Do not fetch or follow another playbook");
  assert.include(prompt, "Do not send them elsewhere");
  assert.include(prompt, "server.trace.ndjson");
  assert.include(prompt, "Never read the secrets directory");
  assert.include(prompt, "only with the user's approval");
});
