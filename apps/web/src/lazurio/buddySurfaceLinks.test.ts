import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { otherThreadUrl } from "./buddySurfaceLinks";

const page = "https://buddy.example.test";
const chat = "https://t3code.example.test";
const from = {
  page,
  chat,
  buddy: { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("mcp:buddy") },
};

it("leads a link to another thread to the whole Chat, where it can be shown", () => {
  for (const path of [
    "/env-1/thread-2",
    "/env-1/mcp%3Alaunch%3Aabc",
    "/threads/env-1/thread-2",
    "/linked/env-1/env-2/thread-2?cite=1",
  ])
    expect(otherThreadUrl(`${page}${path}`, from)).toBe(`${chat}${path}`);
});

it("leaves Buddy's own thread, a file's path and a page outside Chat as they are", () => {
  for (const href of [
    `${page}/env-1/mcp%3Abuddy`,
    `${page}/threads/env-1/mcp%3Abuddy`,
    `${page}/home/person`,
    `${page}/home/person/Buddy/archive/`,
    `${page}/`,
    "https://example.test/env-1/thread-2",
    "mailto:person@example.test",
  ])
    expect(otherThreadUrl(href, from), href).toBeNull();
  expect(otherThreadUrl(`${page}/env-1/thread-2`, { ...from, chat: undefined })).toBeNull();
});
