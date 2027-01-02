import { ApprovalsError } from "@t3tools/contracts/lazurioApprovals";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import type { SourceControlApprovals } from "@t3tools/source-control-core/server/driver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";

/** What waits on GitHub for the account this server is signed in with. Nothing is stored. */
export class Approvals extends Context.Service<Approvals, SourceControlApprovals>()(
  "t3/lazurio/Approvals",
) {}

const make = Effect.gen(function* () {
  const drivers = yield* SourceControlBuiltInDrivers.SourceControlDrivers;
  const github = drivers
    .get(SourceControlProviderKind.make("github"))
    .pipe(
      Effect.flatMap((driver) =>
        driver?.approvals === undefined
          ? Effect.fail(new ApprovalsError({ reason: "failed" }))
          : Effect.succeed(driver.approvals),
      ),
    );
  return Approvals.of({
    list: Effect.fn("Approvals.list")(function* () {
      return yield* (yield* github).list();
    }),
    request: Effect.fn("Approvals.request")(function* (input) {
      return yield* (yield* github).request(input);
    }),
    colleagues: Effect.fn("Approvals.colleagues")(function* (input) {
      return yield* (yield* github).colleagues(input);
    }),
    reassign: Effect.fn("Approvals.reassign")(function* (input) {
      return yield* (yield* github).reassign(input);
    }),
    finish: Effect.fn("Approvals.finish")(function* (input) {
      return yield* (yield* github).finish(input);
    }),
  });
});

export const layer = Layer.effect(Approvals, make);
