import { describe, expect, it } from "vite-plus/test";

import { isSaid, missingOf, sentBody, type ApprovalMove } from "./lazurioApprovals.ts";

const handOver = { assign: "jan", unassign: "me", seen: ["me"] };
const takeBack = { assign: "me", unassign: "jan", seen: ["me", "jan"] };
/** Only a team is asked, so the person has nothing of their own to give up or get back. */
const forTeam = { assign: "jan", unassign: "acme/checks", keep: true, seen: ["me", "acme/checks"] };
const fromTeam = { assign: null, unassign: "jan", seen: ["me", "jan", "acme/checks"] };
const nothing = { add: false, remove: false };

describe("missingOf", () => {
  it.each<[string, ApprovalMove, ReadonlyArray<string>, ReturnType<typeof missingOf>]>([
    ["nothing was written yet", handOver, ["me"], { add: true, remove: true }],
    ["the colleague was added", handOver, ["me", "Jan"], { add: false, remove: true }],
    ["everything was written", handOver, ["jan"], nothing],
    ["the colleague gave it back", handOver, ["Me"], { add: true, remove: true }],
    ["somebody else took it", handOver, ["eva"], null],
    ["nobody has it", handOver, [], null],
    ["somebody else got it too", handOver, ["me", "eva"], null],
    ["somebody else got it after the colleague", handOver, ["jan", "eva"], null],
    [
      "the person saw who else has it",
      { ...handOver, seen: ["me", "Eva"] },
      ["me", "eva"],
      { add: true, remove: true },
    ],
    ["only a team has it", forTeam, ["acme/checks"], { add: true, remove: false }],
    ["the colleague has it beside a team", forTeam, ["acme/checks", "jan"], nothing],
    ["another team got it", forTeam, ["acme/checks", "acme/leads"], null],
    ["the team has it no longer", forTeam, [], null],
    ["the colleague has it instead of the team", forTeam, ["jan"], nothing],
    ["it is with the colleague", takeBack, ["jan"], { add: true, remove: true }],
    [
      "the colleague had it before",
      { ...takeBack, keep: true },
      ["jan"],
      { add: true, remove: false },
    ],
    [
      "the person is back beside the colleague",
      takeBack,
      ["jan", "me"],
      { add: false, remove: true },
    ],
    ["it is back with the person", takeBack, ["me"], nothing],
    ["the colleague passed it on", takeBack, ["eva"], null],
    ["the colleague gave it up", takeBack, [], null],
    ["somebody else got it beside the colleague", takeBack, ["jan", "eva"], null],
    [
      "the colleague has it from the person's team",
      fromTeam,
      ["acme/checks", "jan"],
      { add: false, remove: true },
    ],
    ["the team has it alone again", fromTeam, ["acme/checks"], nothing],
    ["somebody else got it from the team", fromTeam, ["acme/checks", "eva"], null],
  ])("when %s", (_when, move, holders, missing) => {
    expect(missingOf(move, holders)).toEqual(missing);
  });
});

describe("isSaid", () => {
  const body = sentBody("Mrkneš na to?\n\nDíky.", "7");
  const said = (login: string | null, text: string) =>
    isSaid([{ author: login === null ? null : { login }, body: text }], "me", body);

  it("finds the text of this one sending", () => {
    expect(said("Me", body)).toBe(true);
    expect(said("me", `${body}\n`)).toBe(true);
  });

  it.each([
    ["the same words without the line", "me", "Mrkneš na to?\n\nDíky."],
    ["the same words sent another time", "me", sentBody("Mrkneš na to?\n\nDíky.", "8")],
    ["other words of this sending", "me", sentBody("Mrkneš na to?", "7")],
    ["a copy by somebody else", "jan", body],
    ["a copy by a deleted account", null, body],
  ])("does not take for it %s", (_what, login, text) => {
    expect(said(login, text)).toBe(false);
  });

  it("adds a line that GitHub does not show", () => {
    expect(body.replace(/<!--.*?-->/gs, "").trim()).toBe("Mrkneš na to?\n\nDíky.");
  });
});
