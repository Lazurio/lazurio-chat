import { XIcon } from "lucide-react";

/** A panel tab's own close button, always in sight at the end of the tab. */
export function TabClose({
  label,
  onClose,
}: {
  readonly label: string;
  readonly onClose: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      // A press here must not start dragging the tab.
      onPointerDown={(event) => event.stopPropagation()}
      // Nor take the focus: a tab opened again would get it back on this button.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClose}
      className="flex h-full w-6 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent pointer-coarse:w-8"
    >
      <XIcon className="size-3.5" />
    </button>
  );
}
