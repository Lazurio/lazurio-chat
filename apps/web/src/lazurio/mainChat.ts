import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ServerConfig } from "@t3tools/contracts/server";

import { useEnvironment } from "~/state/environments";

type Project = Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot" | "archivedAt">;
type Config = Pick<ServerConfig, "lazurioMainChat" | "lazurioManagedFolder">;

const managedProject = <TProject extends Project>(
  { environmentId }: TProject,
  projects: ReadonlyArray<TProject>,
  folder: string | undefined,
) =>
  projects.find(
    (candidate) =>
      candidate.environmentId === environmentId &&
      candidate.workspaceRoot === folder &&
      candidate.archivedAt == null,
  );

/**
 * The project where a thread started from `project` opens. The Environment's main Chat is alone in
 * its project, so there a new thread opens in the managed Folder.
 */
export function newThreadProject<TProject extends Project>(
  project: TProject,
  projects: ReadonlyArray<TProject>,
  config: Config | undefined,
): TProject {
  if (config?.lazurioMainChat?.projectId !== project.id) return project;
  return managedProject(project, projects, config.lazurioManagedFolder) ?? project;
}

/**
 * Where the home page starts its draft when it picked `project`: in a managed Environment only the
 * Folder's project takes one. Null until the Environment with several projects has said which that
 * is, so the page waits for it instead of trying a project that cannot open.
 */
export function homeStartProject<TProject extends Project>(
  project: TProject,
  projects: ReadonlyArray<TProject>,
  config: Config | null,
  phase: EnvironmentConnectionPhase,
): TProject | null {
  if (config === null) {
    // A main Chat's project is listed beside the Folder's, so a lone project needs no waiting.
    const alone = !projects.some(
      (candidate) =>
        candidate.id !== project.id &&
        candidate.environmentId === project.environmentId &&
        candidate.archivedAt == null,
    );
    // A first connection still brings the config. An unreachable Environment does not.
    const pending = phase === "available" || phase === "connecting" || phase === "connected";
    return pending && !alone ? null : project;
  }
  if (config.lazurioManagedFolder === undefined) return project;
  return managedProject(project, projects, config.lazurioManagedFolder) ?? null;
}

export function useHomeStartProject(
  project: EnvironmentProject | null,
  projects: ReadonlyArray<EnvironmentProject>,
): EnvironmentProject | null {
  const environment = useEnvironment(project?.environmentId ?? null);
  if (project === null || environment === null) return project;
  const { serverConfig, connection } = environment;
  return homeStartProject(project, projects, serverConfig, connection.phase);
}
