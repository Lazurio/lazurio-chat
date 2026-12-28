import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

interface ProjectOption {
  readonly projectKey: string;
  readonly memberProjects: ReadonlyArray<EnvironmentProject>;
}

/** A new Chat asks for a project only when there is one besides where it already starts. */
export const offersProjectChoice = (
  groups: ReadonlyArray<ProjectOption>,
  activeProjectKey: string,
  isScratch: (project: EnvironmentProject) => boolean,
): boolean =>
  groups.some(
    ({ projectKey, memberProjects }) =>
      projectKey !== activeProjectKey &&
      memberProjects.some((project) => isPickableProjectMember(project) && !isScratch(project)),
  );
