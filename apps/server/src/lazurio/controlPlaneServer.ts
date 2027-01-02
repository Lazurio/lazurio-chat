import * as Layer from "effect/Layer";

import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as ToolFailures from "../mcp/ToolFailures.ts";
import * as BuddySignal from "./buddySignal.ts";
import * as BuddyTaskFailures from "./buddyTaskFailures.ts";
import * as ControlPlane from "./controlPlane.ts";
import * as ControlPlaneRoute from "./controlPlaneRoute.ts";
import * as ControlPlaneTool from "./controlPlaneTool.ts";
import { folders, isBuddyMain } from "./folder.ts";

// One store for the route and the tools, by layer memoization.
const mcpWithControlPlane = McpHttpServer.layerMcpTransport(
  Layer.mergeAll(
    McpHttpServer.layerTools,
    McpHttpServer.layerToolSearch,
    McpHttpServer.layerMilestoneEvents,
    McpHttpServer.toolkitRegistration(
      ControlPlaneTool.ControlPlaneToolkit,
      ControlPlaneTool.handlersLayer,
    ).pipe(Layer.provide(ControlPlane.layer)),
  ).pipe(Layer.provide(ToolFailures.layer)),
);

/** T3's MCP server, where Buddy is the main Chat with the tools of his Control Plane beside its own. */
export const layerMcp: typeof mcpWithControlPlane = isBuddyMain(folders)
  ? mcpWithControlPlane
  : McpHttpServer.layer;

export const layerRoute = isBuddyMain(folders)
  ? Layer.mergeAll(
      ControlPlaneRoute.layer,
      BuddySignal.layer.pipe(Layer.provide(BuddyTaskFailures.layer)),
    ).pipe(Layer.provide(ControlPlane.layer))
  : Layer.empty;
