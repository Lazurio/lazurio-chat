import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { serverEnvironment } from "~/state/server";

/** The Coordinator's thread as its own server names it. Undefined where no Coordinator runs. */
export const coordinatorThreadIdAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) => get(serverEnvironment.configValueAtom(environmentId))?.lazurioCoordinatorThreadId,
  ).pipe(Atom.withLabel(`lazurio-coordinator-thread-id:${environmentId}`)),
);
