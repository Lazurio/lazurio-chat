import { cn } from "~/lib/utils";
import symbol from "./lazurio-symbol.svg";

/** Lazurio's symbol, the same drawing the shell puts on the browser tab. */
export function LazurioStone({ className }: { readonly className?: string | undefined }) {
  return (
    <img src={symbol} alt="" draggable={false} className={cn("size-3.5 shrink-0", className)} />
  );
}
