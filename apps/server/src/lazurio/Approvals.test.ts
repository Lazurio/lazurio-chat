import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";

import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";

describe("Approvals", () => {
  it("is readable by the sessions that can read the pull request list, and no others", () => {
    // Guest links have no RPC session, so a scope here also keeps them out.
    expect(requiredScopeForRpcMethod(WS_METHODS.approvalsList)).toBe(AuthOrchestrationReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.approvalsList)).toBe(
      requiredScopeForRpcMethod(WS_METHODS.pullRequestsList),
    );
  });
});
