import { expect, it } from "vite-plus/test";

import { forgetFailedModules } from "./failedModules";

/** Nothing answers here; the test's own server has a page for every address. */
const missing = (file: string) => `http://127.0.0.1:1/${file}`;

/** Asks for a file as Vite asks for the parts of a page, and gives how it ended. */
function addLink(rel: string, href: string) {
  const link = document.createElement("link");
  const answered = Promise.withResolvers<string>();
  for (const type of ["load", "error"]) {
    link.addEventListener(type, () => answered.resolve(type));
  }
  link.rel = rel;
  link.href = href;
  document.head.append(link);
  return answered.promise;
}

it("asks anew for a part that failed, not for one that came or for another file", async () => {
  const asked: Array<string> = [];
  forgetFailedModules((url) => {
    asked.push(url);
    return Promise.reject(new TypeError("Failed to fetch"));
  });

  expect(await addLink("modulepreload", import.meta.url)).toBe("load");
  expect(await addLink("stylesheet", missing("style.css"))).toBe("error");
  expect(asked).toEqual([]);

  expect(await addLink("modulepreload", missing("part.js"))).toBe("error");
  expect(asked).toEqual([missing("part.js")]);
});
