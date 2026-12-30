import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createComposerDraftImageStorage } from "./composerDraftImageStorage";
import type { StateStorage } from "./storage";

const DRAFTS = "drafts";
const FIRST = `data:image/png;base64,first${"A".repeat(4_000)}`;
const OTHER = `data:image/png;base64,other${"A".repeat(4_000)}`;

interface Draft {
  readonly prompt: string;
  readonly pictures: ReadonlyArray<string>;
}
const stateOf = ({ prompt, pictures }: Draft) => ({
  draftsByThreadKey: { thread: { prompt, attachments: pictures.map((dataUrl) => ({ dataUrl })) } },
});

const sizeOf = (entries: Record<string, string>) => Object.entries(entries).flat().join("").length;

/** Storage whose entries are its own keys, as in a browser. `quota` counts keys and values. */
function browserStorage(entries: Record<string, string> = {}, quota = Infinity) {
  const steps: Array<Record<string, string>> = [];
  const storage = Object.create({
    getItem(this: Record<string, string>, name: string) {
      return Object.hasOwn(this, name) ? this[name] : null;
    },
    setItem(this: Record<string, string>, name: string, value: string) {
      if (sizeOf({ ...this, [name]: value }) > quota) throw new Error("QuotaExceededError");
      this[name] = value;
      steps.push({ ...this });
    },
    removeItem(this: Record<string, string>, name: string) {
      delete this[name];
      steps.push({ ...this });
    },
  }) as StateStorage & Record<string, string>;
  Object.assign(storage, entries);
  /** `steps` holds what storage held after each single write. */
  return { storage, steps };
}

/** A tab that loads `storage`, or goes on with a `text` it had read before. */
function openTab(storage: StateStorage & Record<string, string>, text = storage[DRAFTS]) {
  const images = createComposerDraftImageStorage(storage);
  const read = (saved: string | undefined): Draft | undefined => {
    const parsed = saved === undefined ? null : { state: JSON.parse(saved) };
    images.restore(parsed);
    const thread = (parsed?.state as ReturnType<typeof stateOf> | undefined)?.draftsByThreadKey
      .thread;
    return thread && { prompt: thread.prompt, pictures: thread.attachments.map((a) => a.dataUrl) };
  };
  const draft = read(text);
  images.removeUnused();
  return {
    draft,
    reread: () => read(storage[DRAFTS]),
    save: (next: Draft) => {
      const extracted = images.extract(stateOf(next));
      images.write(DRAFTS, JSON.stringify(extracted.state), extracted.images);
    },
  };
}

/** What storage holds once `draft` was saved, now or by a version that kept pictures in the text. */
const savedAs = (draft: Draft) => {
  const { storage } = browserStorage();
  openTab(storage).save(draft);
  return { ...storage };
};
const olderSaveOf = (draft: Draft) => ({ [DRAFTS]: JSON.stringify(stateOf(draft)) });

const old = { prompt: "old", pictures: [FIRST] };

afterEach(() => vi.useRealTimers());

describe("composer draft pictures", () => {
  it.each([
    { what: "a first picture", before: {}, pictures: [FIRST], fitsFull: false },
    { what: "a replaced picture", before: savedAs(old), pictures: [OTHER], fitsFull: false },
    { what: "a removed picture", before: savedAs(old), pictures: [], fitsFull: true },
    { what: "text", before: savedAs(old), pictures: [FIRST], fitsFull: true },
    {
      what: "text over an older save",
      before: olderSaveOf(old),
      pictures: [FIRST],
      fitsFull: true,
    },
    {
      what: "one more picture over an older save",
      before: olderSaveOf(old),
      pictures: [FIRST, OTHER],
      fitsFull: false,
    },
  ])(
    "are whole for a tab that stops or reads at any point of saving $what",
    ({ before, pictures, fitsFull }) => {
      const next = { prompt: "new", pictures };
      for (const quota of [Infinity, sizeOf(before) + 200]) {
        const { storage, steps } = browserStorage(before, quota);
        const tab = openTab(storage);
        const fits = quota === Infinity || fitsFull;
        if (fits) tab.save(next);
        else expect(() => tab.save(next)).toThrow("QuotaExceededError");
        for (const step of steps) {
          expect([tab.draft, next]).toContainEqual(openTab(browserStorage(step).storage).draft);
        }
        expect(openTab(storage).draft).toEqual(fits ? next : tab.draft);
      }
    },
  );

  it("survive another tab that loads before the drafts name them, and go once they are old", () => {
    vi.useFakeTimers();
    const { storage, steps } = browserStorage();
    openTab(storage).save(old);
    // Only the picture is saved so far. The other tab loads, then the save goes on.
    const other = browserStorage(steps[0]).storage;
    expect(openTab(other).draft).toBeUndefined();
    other.setItem(DRAFTS, storage[DRAFTS]!);
    expect(openTab(other).draft).toEqual(old);

    const stopped = browserStorage(steps[0]).storage;
    vi.advanceTimersByTime(60 * 60 * 1000);
    openTab(stopped);
    expect(Object.values(stopped)).not.toContain(FIRST);
  });

  it("stay for a tab that had just read the drafts naming them, unless their room is needed", () => {
    vi.useFakeTimers();
    const before = savedAs(old);
    const { storage } = browserStorage(before);
    const tab = openTab(storage);
    tab.save({ prompt: "new", pictures: [OTHER] });
    expect(openTab(storage, before[DRAFTS]).draft).toEqual(old);
    vi.advanceTimersByTime(5_000);
    expect(Object.values(storage)).not.toContain(FIRST);
    expect(openTab(storage).draft).toEqual({ prompt: "new", pictures: [OTHER] });

    const full = browserStorage(before, sizeOf(before) + 200).storage;
    const fullTab = openTab(full);
    fullTab.save({ prompt: "removed", pictures: [] });
    expect(Object.values(full)).toContain(FIRST);
    fullTab.save({ prompt: "other", pictures: [OTHER] });
    expect(openTab(full).draft).toEqual({ prompt: "other", pictures: [OTHER] });
    expect(Object.values(full)).not.toContain(FIRST);
  });

  it("stay when another tab names them again", () => {
    vi.useFakeTimers();
    const before = savedAs(old);
    const { storage } = browserStorage(before);
    const tab = openTab(storage);
    tab.save({ prompt: "removed", pictures: [] });
    storage.setItem(DRAFTS, before[DRAFTS]!);
    vi.advanceTimersByTime(5_000);
    expect(tab.reread()).toEqual(old);
    tab.save({ prompt: "typed", pictures: [FIRST] });
    expect(openTab(storage).draft).toEqual({ prompt: "typed", pictures: [FIRST] });
  });

  it.each([
    { what: "removed", replacement: [] },
    { what: "replaced", replacement: [OTHER] },
  ])("are saved again by a tab that still holds one another tab $what", ({ replacement }) => {
    vi.useFakeTimers();
    const before = savedAs(old);
    // The third storage has room for the pictures the other tab leaves, and for nothing more.
    for (const [quota, room] of [
      [Infinity, true],
      [2 * sizeOf(before) + 200, true],
      [sizeOf(before) + 200, replacement.length === 0],
    ] as const) {
      const { storage, steps } = browserStorage(before, quota);
      const stale = openTab(storage);
      const other = openTab(storage);
      const theirs = { prompt: "theirs", pictures: replacement };
      // A full storage needs the room of the picture it replaces, which goes without a delay.
      if (replacement.length > 0 && quota !== Infinity) other.save({ prompt: "", pictures: [] });
      other.save(theirs);
      vi.advanceTimersByTime(5_000);
      expect(Object.values(storage)).not.toContain(FIRST);

      steps.length = 0;
      const mine = { prompt: "mine", pictures: [FIRST] };
      if (room) stale.save(mine);
      else expect(() => stale.save(mine)).toThrow("QuotaExceededError");
      for (const step of steps) {
        expect([theirs, mine]).toContainEqual(openTab(browserStorage(step).storage).draft);
      }
      expect(openTab(storage).draft).toEqual(room ? mine : theirs);
    }
  });

  it("stay inside an older save while storage is full, and move out once there is room", () => {
    const before = olderSaveOf(old);
    const { storage } = browserStorage(before, sizeOf(before) + 200);
    openTab(storage).save({ prompt: "typed", pictures: [FIRST] });
    expect(storage[DRAFTS]).toContain(FIRST);

    const roomy = browserStorage({ ...storage }).storage;
    openTab(roomy).save({ prompt: "typed more", pictures: [FIRST] });
    expect(roomy[DRAFTS]).not.toContain(FIRST);
    expect(openTab(roomy).draft).toEqual({ prompt: "typed more", pictures: [FIRST] });
  });
});
