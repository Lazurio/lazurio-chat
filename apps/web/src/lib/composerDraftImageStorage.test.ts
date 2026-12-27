import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createComposerDraftImageStorage } from "./composerDraftImageStorage";
import type { StateStorage } from "./storage";

const DRAFTS = "drafts";
const PICTURE = "data:image/png;base64,first";
const OTHER_PICTURE = "data:image/png;base64,other";

const draftsWith = (...pictures: ReadonlyArray<string>) => ({
  draftsByThreadKey: { thread: { attachments: pictures.map((dataUrl) => ({ dataUrl })) } },
});

/** Storage whose entries are its own keys, as in a browser. `quota` counts keys and values. */
function browserStorage(entries: Record<string, string> = {}, quota = Infinity) {
  const steps: Array<Record<string, string>> = [];
  const storage = Object.create({
    getItem(this: Record<string, string>, name: string) {
      return Object.hasOwn(this, name) ? this[name] : null;
    },
    setItem(this: Record<string, string>, name: string, value: string) {
      const size = Object.entries({ ...this, [name]: value })
        .flat()
        .join("").length;
      if (size > quota) throw new Error("QuotaExceededError");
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

/** A tab that loads `storage`: its pictures, and what it leaves behind. */
function openTab(storage: StateStorage) {
  const images = createComposerDraftImageStorage(storage);
  const text = storage.getItem(DRAFTS) as string | null;
  const parsed =
    text === null ? null : { state: JSON.parse(text) as ReturnType<typeof draftsWith> };
  const named = parsed?.state.draftsByThreadKey.thread.attachments.length ?? 0;
  images.restore(parsed);
  images.removeUnused();
  return {
    /** How many pictures the saved drafts name. */
    named,
    /** The ones found for them. */
    pictures: (parsed?.state.draftsByThreadKey.thread.attachments ?? []).map((a) => a.dataUrl),
    save: (...pictures: ReadonlyArray<string>) => {
      const extracted = images.extract(draftsWith(...pictures));
      images.write(DRAFTS, JSON.stringify(extracted.state), extracted.images);
    },
  };
}

const savedWith = (...pictures: ReadonlyArray<string>) => {
  const { storage } = browserStorage();
  openTab(storage).save(...pictures);
  return { ...storage };
};
const olderSave = { [DRAFTS]: JSON.stringify(draftsWith(PICTURE)) };

afterEach(() => vi.useRealTimers());

describe("composer draft pictures", () => {
  it.each([
    ["the first picture is added", {}, [PICTURE], [[], [PICTURE]]],
    ["a picture is replaced", savedWith(PICTURE), [OTHER_PICTURE], [[PICTURE], [OTHER_PICTURE]]],
    ["a picture is removed", savedWith(PICTURE), [], [[PICTURE], []]],
    ["an older save is taken over", olderSave, [PICTURE], [[PICTURE]]],
  ] as const)(
    "stay whole for a tab that stops or reads at any point while %s",
    (_name, before, next, complete) => {
      const { storage, steps } = browserStorage(before);
      openTab(storage).save(...next);
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) {
        const { named, pictures } = openTab(browserStorage(step).storage);
        expect(pictures).toHaveLength(named);
        expect(complete).toContainEqual(pictures);
      }
      expect(openTab(storage).pictures).toEqual(next);
    },
  );

  it("survive another tab that loads before the drafts name them, and go once they are old", () => {
    vi.useFakeTimers();
    const { storage, steps } = browserStorage(savedWith());
    openTab(storage).save(PICTURE);
    // Only the picture is saved so far. The other tab loads, then the save goes on.
    const other = browserStorage(steps[0]).storage;
    expect(openTab(other).pictures).toEqual([]);
    other.setItem(DRAFTS, storage[DRAFTS]!);
    expect(openTab(other).pictures).toEqual([PICTURE]);

    const stopped = browserStorage(steps[0]).storage;
    vi.advanceTimersByTime(60 * 60 * 1000);
    openTab(stopped);
    expect(Object.values(stopped)).not.toContain(PICTURE);
  });

  it("still move out of an older save that leaves no room for a second copy", () => {
    const large = `data:image/png;base64,${"A".repeat(4_000)}`;
    const { storage } = browserStorage({ [DRAFTS]: JSON.stringify(draftsWith(large)) }, 5_000);
    openTab(storage).save(large);
    expect(storage[DRAFTS]).not.toContain(large);
    expect(openTab(storage).pictures).toEqual([large]);
  });

  it("leave storage as it was when the save does not fit at all", () => {
    const before = savedWith(PICTURE);
    const { storage } = browserStorage(before, 500);
    const tab = openTab(storage);
    expect(() => tab.save(`data:image/png;base64,${"A".repeat(4_000)}`)).toThrow("Quota");
    expect({ ...storage }).toEqual(before);
  });
});
