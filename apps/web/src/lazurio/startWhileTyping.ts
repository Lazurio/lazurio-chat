import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2StartWhileTypingInput,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";
import { makeTypingReports, mayBeMetered } from "./startWhileTyping.logic";

const startWhileTypingCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "lazurio:start-while-typing",
  tag: ORCHESTRATION_V2_WS_METHODS.startWhileTyping,
});

const reports = makeTypingReports();

/**
 * Call when a person changes the text of a message. Tells the server once which agent the message
 * would start, so that it can start already. Without the setting this does nothing.
 */
export function startAgentWhileTyping(
  registry: AtomRegistry.AtomRegistry,
  config: Pick<ServerConfig, "settings"> | null | undefined,
  environmentId: EnvironmentId,
  text: string,
  input: OrchestrationV2StartWhileTypingInput,
): void {
  if (config?.settings.lazurioStartWhileTyping !== true || text.trim() === "") return;
  const key = JSON.stringify([environmentId, input]);
  const { connection } = navigator as Navigator & {
    readonly connection?: Parameters<typeof mayBeMetered>[0];
  };
  const once = mayBeMetered(connection, window.matchMedia("(pointer: fine)").matches);
  if (!reports.isDue(key, Date.now(), once)) return;
  void runAtomCommand(
    registry,
    startWhileTypingCommand,
    { environmentId, input },
    { reportFailure: false },
  );
}
