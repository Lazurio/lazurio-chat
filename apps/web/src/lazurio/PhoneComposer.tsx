import {
  isReasoningSelect,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, XIcon } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { composerFloatingLayerProps, takeOpenTarget } from "~/components/chat/composerEventScope";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "~/components/chat/TraitsPicker";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup } from "~/components/ui/popover";
import { PHONE_MEDIA_QUERY, useMediaQuery } from "~/hooks/useMediaQuery";
import { useStableCallback } from "~/hooks/useStableCallback";
import type { MessageResolver } from "~/i18n/messages";
import styles from "./phoneComposer.module.css";

// The phone's own composer, after the ChatGPT app. docs/internals/lazurio-phone-composer.md says
// what it changes in T3's composer and when all of it goes away.

/** A press on a control must not take the focus from the text: the keyboard would close. */
export const keepComposerFocus = (event: MouseEvent) => event.preventDefault();

/**
 * What stands at the right of the field: the microphone, or sending once there is something to
 * send. Null leaves both as T3 has them, which is while someone dictates or answers a question.
 */
export function phoneComposerSlot(state: {
  phone: boolean;
  /** Not idle: someone is dictating, or answering a question of the agent. */
  busy: boolean;
  hasMic: boolean;
  hasSomethingToSend: boolean;
}): "mic" | "send" | null {
  if (!state.phone || state.busy) return null;
  return state.hasMic && !state.hasSomethingToSend ? "mic" : "send";
}

/**
 * Runs T3's check whether to fold the field once a press has ended, not when it takes the focus:
 * folding moves the page, and the button under the pointer would miss its click.
 */
export function useFoldAfterPress(check: () => void): () => void {
  const pressed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows presses anywhere on the page
  useEffect(() => {
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const end = () => {
      pressed.current = false;
      check();
    };
    window.addEventListener("pointerdown", () => void (pressed.current = true), options);
    window.addEventListener("pointerup", end, options);
    window.addEventListener("pointercancel", end, options);
    return () => controller.abort();
  }, [check]);
  return useStableCallback(() => {
    if (!pressed.current) check();
  });
}

/** The text of the message while someone writes in it. */
const focusedEditor = () =>
  document.activeElement?.closest<HTMLElement>('[data-testid="composer-editor"]') ?? null;

/** The model's levels of effort, or null where there is nothing to choose with a slider. */
function effortLevels(traits: TraitsSelectionInput | null, resolve: MessageResolver) {
  if (!traits) return null;
  const shown = getTraitsSectionVisibility({ ...traits, resolve });
  const descriptor = shown.selectDescriptors.find(isReasoningSelect);
  // "Ultrathink" written in the text decides instead of the levels.
  if (!descriptor || shown.modelIsUnavailable || shown.ultrathinkPromptControlled) return null;
  if (shown.ultrathinkInBodyText) return null;
  const choices = selectableProviderOptionChoices(descriptor);
  return choices.length > 1 ? { descriptor, choices } : null;
}

/**
 * On a phone the model button opens a slider of the effort over the field; the model's name above
 * it leads to T3's picker, which the styles turn into a sheet from below.
 */
export function usePhoneModelPicker(props: {
  traits: TraitsSelectionInput | null;
  /** Several models at once have no effort in common. */
  several: boolean;
  onPickerOpenChange: (open: boolean) => void;
}) {
  const phone = useMediaQuery(PHONE_MEDIA_QUERY);
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const { traits, onPickerOpenChange } = props;
  const slides = phone && !props.several && effortLevels(traits, messages) !== null;
  const text = useRef<HTMLElement | null>(null);
  const showPicker = (next: boolean) => {
    if (phone && next) text.current = focusedEditor();
    onPickerOpenChange(next);
    if (next) return;
    // Back to the text within the tap itself, which is when a phone lets the keyboard open again.
    text.current?.focus({ preventScroll: true });
    text.current = null;
  };
  return {
    phone,
    onPickerOpenChange: (next: boolean) => {
      if (next && slides) setOpen(true);
      else showPicker(next);
    },
    slider: (modelName: string) =>
      slides && traits ? (
        <EffortSlider
          traits={traits}
          modelName={modelName}
          open={open}
          onOpenChange={setOpen}
          onChooseModel={() => {
            setOpen(false);
            showPicker(true);
          }}
        />
      ) : null,
    sheet: (footer: ReactNode) =>
      phone ? (
        <ModelSheet slides={slides} onClose={() => showPicker(false)}>
          {footer}
        </ModelSheet>
      ) : (
        footer
      ),
  };
}

/** What T3's picker gets as a sheet: a heading and a way to close it, around its own footer. */
function ModelSheet(props: { slides: boolean; onClose: () => void; children: ReactNode }) {
  const gt = useGT();
  return (
    <>
      <div className={styles.sheetHead} data-effort-in-slider={props.slides || undefined}>
        <h2>{gt`Choose model`}</h2>
        {/* "Done" below does the same, so a screen reader and the keyboard have just that one. */}
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={props.onClose}>
          <XIcon />
        </button>
      </div>
      {props.children}
      <div className={styles.sheetDone}>
        <Button type="button" size="lg" onClick={props.onClose}>
          {gt`Done`}
        </Button>
      </div>
    </>
  );
}

function EffortSlider(props: {
  traits: TraitsSelectionInput;
  modelName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChooseModel: () => void;
}) {
  const markRef = useRef<HTMLSpanElement>(null);
  const rangeRef = useRef<HTMLInputElement>(null);
  const field = () =>
    markRef.current?.closest<HTMLElement>("[data-chat-composer-main-surface]") ?? null;
  return (
    <>
      <span ref={markRef} hidden data-phone-effort-open={props.open || undefined} />
      <Popover
        open={props.open}
        onOpenChange={props.onOpenChange}
        onOpenChangeComplete={() => {
          // The shortcut marks the button so that T3's picker opens at the effort. This is it.
          takeOpenTarget(field()?.querySelector("[data-open-to-effort]") ?? null);
        }}
      >
        <PopoverPopup
          {...composerFloatingLayerProps}
          variant="panel"
          padding="none"
          touchBackdrop
          anchor={field}
          side="top"
          align="center"
          sideOffset={({ anchor }) => -anchor.height}
          collisionAvoidance={{ side: "none", align: "none" }}
          // While someone writes, the focus stays in the text and the keyboard stays open.
          initialFocus={() => (focusedEditor() ? false : rangeRef.current)}
          ref={(popup) => {
            if (!popup) return;
            const controller = new AbortController();
            const options = { capture: true, signal: controller.signal };
            popup.ownerDocument.addEventListener(
              "mousedown",
              (event) => {
                // Neither a press on the slider nor one beside it closes the keyboard.
                if (focusedEditor()) event.preventDefault();
              },
              options,
            );
            popup.ownerDocument.addEventListener(
              "keydown",
              (event) => {
                if (event.key !== "Tab" || !focusedEditor()) return;
                event.preventDefault();
                event.stopPropagation();
                rangeRef.current?.focus();
              },
              options,
            );
            return () => controller.abort();
          }}
        >
          <EffortTrack {...props} rangeRef={rangeRef} />
        </PopoverPopup>
      </Popover>
    </>
  );
}

/** The track takes the whole gesture. Otherwise Chromium swallows the next tap after a drag. */
function ownTouches(track: HTMLElement | null) {
  const own = (event: TouchEvent) => event.preventDefault();
  track?.addEventListener("touchstart", own, { passive: false });
  return () => track?.removeEventListener("touchstart", own);
}

function EffortTrack(props: {
  traits: TraitsSelectionInput;
  modelName: string;
  onChooseModel: () => void;
  rangeRef: React.RefObject<HTMLInputElement | null>;
}) {
  const messages = useMessages();
  const traits = useTraitsSelection(props.traits);
  const levels = effortLevels(props.traits, messages);
  const [dragged, setDragged] = useState<number | null>(null);
  if (!levels) return null;
  const { descriptor, choices } = levels;
  const last = choices.length - 1;
  const chosen = choices.findIndex((choice) => choice.id === traits.selectValue(descriptor));
  const at = dragged ?? Math.max(0, chosen);
  const level = choices[at]!;
  const pick = (index: number) => {
    if (index !== chosen) traits.changeSelect(descriptor, choices[index]!.id);
  };
  const levelUnder = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The middle of the knob travels between the ends of the track, 23px from each.
    const part = (event.clientX - box.left - 23) / (box.width - 46);
    const towards = getComputedStyle(event.currentTarget).direction === "rtl" ? 1 - part : part;
    return Math.round(Math.min(1, Math.max(0, towards)) * last);
  };
  return (
    <div className={styles.effort}>
      <button
        type="button"
        className={styles.effortName}
        aria-haspopup="dialog"
        onClick={props.onChooseModel}
      >
        <strong>{props.modelName}</strong>
        <span>{level.label}</span>
        <ChevronRightIcon aria-hidden="true" />
      </button>
      <div className={styles.effortTrack}>
        <div
          ref={ownTouches}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragged(levelUnder(event));
          }}
          onPointerMove={(event) => {
            if (dragged !== null) setDragged(levelUnder(event));
          }}
          onPointerUp={(event) => {
            if (dragged === null) return;
            setDragged(null);
            pick(levelUnder(event));
          }}
          onPointerCancel={() => setDragged(null)}
        >
          {choices.map((choice, index) => (
            <i key={choice.id} style={{ "--at": index / last } as CSSProperties} />
          ))}
          <b style={{ "--at": at / last } as CSSProperties} />
          {/* For the keyboard and screen readers. A finger drags the track, so nothing takes focus. */}
          <input
            ref={props.rangeRef}
            type="range"
            min={0}
            max={last}
            value={at}
            aria-label={descriptor.label}
            aria-valuetext={level.label}
            onChange={(event) => pick(event.currentTarget.valueAsNumber)}
          />
        </div>
      </div>
    </div>
  );
}
