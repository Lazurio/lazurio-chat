import type { ServerConfig } from "@t3tools/contracts/server";

/**
 * Whether every Chat of an Environment works in its one Folder. The server starts none anywhere
 * else and agents make their own worktrees, so nobody is asked where a Chat should work.
 */
export const worksInFolder = (
  config: Pick<ServerConfig, "lazurioManagedFolder"> | null | undefined,
) => config?.lazurioManagedFolder !== undefined;
