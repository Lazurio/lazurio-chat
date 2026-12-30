# Reading ahead of a large database migration

Chat migrates its database at the first start after an update, and people wait for it. Some of upstream's steps read a whole table, one page at a time. While the database fits in memory, upstream's prefetch covers that. When it does not, every page waits for the disk: 15 GB took 6 to 8 minutes with 8 GB of memory.

On Linux, when the database is larger than three quarters of the memory that is available, up to 16 threads read the same rows a little ahead of the step, so that it finds them in the system's file cache. The steps themselves run unchanged.

- **What is available** is the machine's own number or what the tightest cgroup limit leaves, whichever is less. File cache counts as available. Under 512 MB there is no reading ahead.
- **The threads follow the step.** They start with the statement that reads the table and stop when the step ends, fails, or the server is asked to stop. They keep at most 256 MB ahead, or an eighth of the available memory. Further ahead, the system would drop the pages again before the step comes.
- **They only read.** Each has a read-only connection, and each of its transactions ends after a quarter of a second or after one row, so a checkpoint is never held back for long. When a thread fails, the step is slower and nothing else changes.

## Where it is

`apps/server/src/lazurio/migrationReadAhead.ts` and its test. Upstream's `persistence/Migrations.ts` calls it in one place, around the run of each step in `runMigrations`.

## When a new upstream version comes

1. A new migration that reads turn items, events, messages or nodes from end to end works without a change here, at upstream's speed. To speed it up, add it to `READS`: a part of the statement, the table, and an expression that touches what the statement reads. The test fails if a listed step no longer has that statement.
2. When upstream reads ahead of its steps itself, or nobody comes from a version before migration 185 any more, remove the two files, the call, this page and its link in the [documentation index](../README.md). No data is involved.
