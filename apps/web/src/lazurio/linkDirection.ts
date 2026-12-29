import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";

interface Environment {
  readonly serverConfig: {
    readonly environment: Pick<ServerConfig["environment"], "lazurioEnvironmentTier">;
  } | null;
}

/**
 * Whether the environment's links go one way, Personal to Work to Team. Its server then refuses
 * linking back and linking through another environment, so neither is offered.
 */
export const linksOneWay = (environment: Environment | undefined) =>
  environment?.serverConfig?.environment.lazurioEnvironmentTier !== undefined;

/** The environments `sourceId` may be linked back from, or linked through. */
export const linkingBothWays = <E extends Environment & { readonly environmentId: EnvironmentId }>(
  environments: ReadonlyArray<E>,
  sourceId: EnvironmentId,
): ReadonlyArray<E> =>
  linksOneWay(environments.find((environment) => environment.environmentId === sourceId))
    ? []
    : environments.filter((environment) => !linksOneWay(environment));
