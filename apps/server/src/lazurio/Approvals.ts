import { ApprovalsError, type ApprovalsResult } from "@t3tools/contracts/lazurioApprovals";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";

/** What waits on GitHub for the account this server is signed in with. Nothing is stored. */
export class Approvals extends Context.Service<
  Approvals,
  { readonly list: () => Effect.Effect<ApprovalsResult, ApprovalsError> }
>()("t3/lazurio/Approvals") {}

const make = Effect.gen(function* () {
  const drivers = yield* SourceControlBuiltInDrivers.SourceControlDrivers;
  return Approvals.of({
    list: Effect.fn("Approvals.list")(function* () {
      const read = (yield* drivers.get(SourceControlProviderKind.make("github")))?.approvals;
      return yield* read === undefined
        ? Effect.fail(new ApprovalsError({ reason: "failed" }))
        : read();
    }),
  });
});

export const layer = Layer.effect(Approvals, make);
