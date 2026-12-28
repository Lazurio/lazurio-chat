import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ServerConfig } from "@t3tools/contracts/server";

/**
 * The project where a thread started from `project` opens. The Environment's main Chat is alone in
 * its project, so there a new thread opens in the managed Folder.
 */
export function newThreadProject<
  TProject extends Pick<
    EnvironmentProject,
    "id" | "environmentId" | "workspaceRoot" | "archivedAt"
  >,
>(
  project: TProject,
  projects: ReadonlyArray<TProject>,
  config: Pick<ServerConfig, "lazurioMainChat" | "lazurioManagedFolder"> | undefined,
): TProject {
  if (config?.lazurioMainChat?.projectId !== project.id) return project;
  return (
    projects.find(
      (candidate) =>
        candidate.environmentId === project.environmentId &&
        candidate.workspaceRoot === config.lazurioManagedFolder &&
        candidate.archivedAt == null,
    ) ?? project
  );
}
