import { part, plural, T, useGT } from "gt-react";

/** "Steps · 4 steps", or how the reply was cut short in place of the first word. */
export function StepsLabel({
  steps,
  stopped,
}: {
  readonly steps: number;
  readonly stopped: string | null;
}) {
  const gt = useGT();
  return (
    <>
      {stopped ?? <T context="heading of the collapsed list of what the agent did">Steps</T>}
      {" · "}
      {gt`${plural({ steps }, { one: part`${{ steps }} step`, other: part`${{ steps }} steps` })}`}
    </>
  );
}
