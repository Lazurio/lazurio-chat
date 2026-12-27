import type { StateStorage } from "./storage";
import { randomUUID } from "./utils";

const IMAGE_KEY_PREFIX = "t3code:composer-draft-image:v1:";
// A picture is saved before the draft that names it, so another tab can find it unnamed.
const UNUSED_MIN_AGE_MS = 60 * 60 * 1000;
// Another tab may have just read drafts that still name a replaced picture.
const RETIRED_FOR_MS = 5_000;

interface DraftWithImages {
  readonly attachments: ReadonlyArray<{ readonly dataUrl: string }>;
}
interface DraftsWithImages {
  readonly draftsByThreadKey: Readonly<Record<string, DraftWithImages>>;
}
type ImagesByKey = ReadonlyMap<string, string>;
type Change = readonly [key: string, previous: string | null, next: string | null];

/**
 * Keeps each draft picture in a storage entry of its own that is written once, so that saving
 * text does not write every picture again. The saved drafts hold the entry's key as `dataUrl`;
 * drafts saved by older versions hold the picture itself there, and keep it while storage has no
 * room for a second copy. Wherever a save stops, the drafts in storage name no missing picture.
 */
export function createComposerDraftImageStorage(storage: StateStorage) {
  /** The pictures named by the drafts text last read from or written to storage. */
  let saved: ImagesByKey = new Map();
  /** Entries this tab's saves stopped naming that are still there. */
  const retired = new Set<string>();

  const put = (key: string, value: string | null) => {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  };

  /** Makes every change, or undoes those already made and throws. */
  const apply = (changes: ReadonlyArray<Change>) => {
    let applied = 0;
    try {
      for (const [key, , next] of changes) {
        put(key, next);
        applied += 1;
      }
    } catch (cause) {
      for (const [key, previous] of changes.slice(0, applied).reverse()) put(key, previous);
      throw cause;
    }
  };

  const removeRetired = (name: string, keys: ReadonlyArray<string>) => {
    const text = storage.getItem(name);
    for (const key of keys) {
      if (!retired.delete(key)) continue;
      // Another tab can have named it again.
      if (typeof text !== "string" || !text.includes(key)) storage.removeItem(key);
    }
  };

  return {
    /** Puts the pictures back into freshly parsed drafts. Throws when storage cannot be read. */
    restore: (parsed: { state?: Partial<DraftsWithImages> | null } | null): void => {
      const images = new Map<string, string>();
      for (const draft of Object.values(parsed?.state?.draftsByThreadKey ?? {})) {
        if (!Array.isArray(draft?.attachments)) continue;
        const mutable = draft as { attachments: Array<{ dataUrl?: unknown } | null> };
        mutable.attachments = mutable.attachments.filter((attachment) => {
          const key = attachment?.dataUrl;
          if (!attachment || typeof key !== "string" || !key.startsWith(IMAGE_KEY_PREFIX)) {
            return true;
          }
          const dataUrl = images.get(key) ?? saved.get(key) ?? storage.getItem(key);
          if (typeof dataUrl !== "string") return false;
          images.set(key, dataUrl);
          attachment.dataUrl = dataUrl;
          return true;
        });
      }
      saved = images;
    },
    /** Swaps each picture for its key, reusing the entries storage already has. */
    extract: <S extends DraftsWithImages>(state: S): { state: S; images: ImagesByKey } => {
      const images = new Map<string, string>();
      const keyOf = (dataUrl: string) => {
        for (const entries of [images, saved]) {
          for (const [key, value] of entries) if (value === dataUrl) return key;
        }
        return `${IMAGE_KEY_PREFIX}${Date.now()}-${randomUUID()}`;
      };
      const draftsByThreadKey = Object.fromEntries(
        Object.entries(state.draftsByThreadKey).map(([threadKey, draft]) => {
          if (!draft.attachments?.length) return [threadKey, draft];
          const attachments = draft.attachments.map((attachment) => {
            const key = keyOf(attachment.dataUrl);
            images.set(key, attachment.dataUrl);
            return { ...attachment, dataUrl: key };
          });
          return [threadKey, { ...draft, attachments }];
        }),
      );
      return { state: { ...state, draftsByThreadKey }, images };
    },
    /** Saves the drafts text and the pictures it names, or throws and leaves the last save whole. */
    write: (name: string, text: string, images: ImagesByKey): void => {
      const previousText = storage.getItem(name);
      const previous = typeof previousText === "string" ? previousText : null;
      // Another tab can have removed a picture since this one last read or wrote it.
      const isStored = (key: string) => saved.has(key) && typeof storage.getItem(key) === "string";
      const save = (drafts: string, named: ImagesByKey) => {
        const added = [...named].flatMap(([key, dataUrl]): Change[] =>
          isStored(key) ? [] : [[key, null, dataUrl]],
        );
        apply([...added, [name, previous, drafts]]);
        const unnamed = [...saved.keys()].filter((key) => !named.has(key));
        saved = named;
        if (unnamed.length === 0) return;
        for (const key of unnamed) retired.add(key);
        setTimeout(() => {
          try {
            removeRetired(name, unnamed);
          } catch {
            // They only take space; a later load removes them.
          }
        }, RETIRED_FOR_MS);
      };
      try {
        save(text, images);
      } catch {
        // No room for a second copy. A picture inside the last save stays inside, so that a single
        // write replaces it with itself.
        removeRetired(name, [...retired]);
        const named = new Map(images);
        let drafts = text;
        for (const [key, dataUrl] of images) {
          const inside = JSON.stringify(dataUrl);
          if (isStored(key) || !previous?.includes(inside)) continue;
          named.delete(key);
          drafts = drafts.replaceAll(JSON.stringify(key), () => inside);
        }
        save(drafts, named);
      }
    },
    /** Drops entries the drafts just read do not name, such as those an older version left behind. */
    removeUnused: (): void => {
      for (const key of Object.keys(storage)) {
        if (!key.startsWith(IMAGE_KEY_PREFIX) || saved.has(key)) continue;
        const savedAt = Number.parseInt(key.slice(IMAGE_KEY_PREFIX.length), 10);
        if (Date.now() - savedAt < UNUSED_MIN_AGE_MS) continue;
        storage.removeItem(key);
      }
    },
    clear: (): void => {
      for (const key of [...saved.keys(), ...retired]) storage.removeItem(key);
      saved = new Map();
      retired.clear();
    },
  };
}
