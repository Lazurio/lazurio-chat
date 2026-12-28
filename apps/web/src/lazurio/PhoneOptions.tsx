import { useGT } from "gt-react";
import { EllipsisIcon, XIcon, type LucideIcon } from "lucide-react";
import { createContext, use, useRef, useState, type ReactNode, type RefObject } from "react";

import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import styles from "./phone.module.css";

const ChooseOption = createContext<(run: () => void) => void>((run) => run());

/** The "…" button of the phone's header and the sheet with its options. */
export function PhoneOptions({
  title,
  buttonRef,
  children,
}: {
  readonly title: string;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [open, setOpen] = useState(false);
  const chosen = useRef<(() => void) | null>(null);
  const choose = (run: () => void) => {
    chosen.current = run;
    setOpen(false);
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={styles.round}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          chosen.current = null;
          setOpen(true);
        }}
      >
        <EllipsisIcon />
      </button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={(nowOpen) => {
          // Kept until the next opening: the sheet asks for its final focus only after this.
          const run = chosen.current;
          if (nowOpen || run === null) return;
          // What the option opens gives the focus back to the button, so the button has it first.
          buttonRef.current?.focus({ preventScroll: true });
          run();
        }}
      >
        <SheetPopup
          side="bottom"
          showCloseButton={false}
          finalFocus={() => (chosen.current === null ? buttonRef.current : false)}
          {...(reducedMotion ? { transitionDurationMs: 0 } : {})}
          style={{ borderRadius: "1.375rem 1.375rem 0 0", boxShadow: "var(--phone-sheet-shadow)" }}
        >
          <div className={styles.sheet}>
            <div aria-hidden className={styles.sheetHandle} />
            <div className={styles.sheetHead}>
              <SheetTitle>{title}</SheetTitle>
              <button
                type="button"
                className={styles.round}
                aria-label={gt({ context: "button, closes the panel" })`Close`}
                onClick={() => setOpen(false)}
              >
                <XIcon />
              </button>
            </div>
            <div className={styles.options}>
              <ChooseOption value={choose}>{children}</ChooseOption>
            </div>
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/** One option. The sheet closes first, so it never covers what the option opens. */
export function PhoneOption({
  Icon,
  pressed,
  disabled,
  onSelect,
  children,
}: {
  readonly Icon: LucideIcon;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  const choose = use(ChooseOption);
  return (
    <button
      type="button"
      className={styles.option}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => choose(onSelect)}
    >
      <Icon />
      <span>{children}</span>
    </button>
  );
}
