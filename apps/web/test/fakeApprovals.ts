import {
  ApprovalsError,
  type ApprovalReassignInput,
  type ApprovalReassignResult,
  type ApprovalRequest,
  type ApprovalRequestRef,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import {
  PullRequestOperationError,
  type PullRequestActor,
  type PullRequestDetail,
  type PullRequestRef,
} from "@t3tools/contracts/pullRequest";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as Effect from "effect/Effect";

import { answerRpc, installFakeEnvironment, PROJECT_ID } from "./fakeEnvironment";

const person = (login: string, name: string): PullRequestActor => ({
  login,
  name,
  avatarUrl: null,
});
export const PETRA = person("petra", "Petra Malá");
export const JAN = person("jan", "Jan Horák");
const EVA = person("eva", "Eva Tichá");
const ME = { id: "1", login: "me" };

const at = (days: number, hours: number, minutes: number) => {
  const time = new Date();
  time.setDate(time.getDate() - days);
  time.setHours(hours, minutes, 0, 0);
  return time.toISOString();
};

type Item = ApprovalsResult["issues"]["items"][number];

/** GitHub and the server in front of it, as far as Approvals uses them. Synthetic data only. */
export function fakeApprovals() {
  const request = (number: number, title: string, author: PullRequestActor, createdAt: string) => ({
    number,
    title,
    author,
    createdAt,
    repository: "acme/web",
    url: `https://github.com/acme/web/issues/${number}`,
  });
  const review = (...input: Parameters<typeof request>): Item => ({
    ...request(...input),
    url: `https://github.com/acme/web/pull/${input[0]}`,
  });
  const issues: ReadonlyArray<Item> = [
    request(38, "Doprava v nabídce dvakrát", PETRA, at(0, 0, 20)),
    request(35, "Termín montáže", JAN, at(1, 14, 5)),
  ];
  const pullRequests: ReadonlyArray<Item> = [
    review(42, "Počítat pouze jednu cestu", PETRA, at(0, 0, 10)),
    review(40, "Doplnit platnost nabídky", JAN, at(3, 11, 30)),
  ];
  const github = {
    list: {
      account: ME,
      issues: { items: issues, hasMore: false, url: "https://github.com/search?q=issues" },
      pullRequests: { items: pullRequests, hasMore: false, url: "https://github.com/search?q=prs" },
    } as ApprovalsResult,
    listFailure: null as ApprovalsError | null,
    listReads: 0,
    colleagues: [JAN, EVA, PETRA] as ReadonlyArray<PullRequestActor>,
    /** Who is asked for a review: people by login, and a team of the person's. */
    asked: ["me"] as ReadonlyArray<string>,
    teamAsked: false,
    request: {
      body: "V nabídce č. 104 je doprava **dvakrát** po 2 400 Kč. Ověřte prosím, jestli instalace a předání proběhnou ve stejný den.",
      open: true,
      assignees: [person("me", "Me")],
      comments: [
        {
          id: "c1",
          author: JAN,
          body: "Instalace i předání jsou ve čtvrtek.",
          createdAt: at(0, 0, 25),
          url: "https://github.com/acme/web/issues/38#issuecomment-1",
        },
      ] as ReadonlyArray<ApprovalRequest["comments"][number]>,
      commentCount: 1,
      canReassign: true,
      canReturnToAuthor: true,
    },
    detail: {
      body: "Instalace a předání proběhnou ve stejný den, proto je v nabídce č. 104 jen jedna cesta.",
      headSha: "sha-1",
      viewer: "me",
      state: "open",
      changedFiles: 3,
      headBranch: "jedna-cesta",
      autoMergeEnabled: false,
      checks: [{ name: "Tests", status: "success", description: null, url: null }],
      viewerPermissions: {
        comment: true,
        actions: [],
        requestReviewers: true,
        labels: false,
        resolve: false,
        verdicts: ["comment", "approve", "request-changes"],
      },
    } as Partial<PullRequestDetail>,
    /** Every write in the order it came, as "what: with what". */
    writes: [] as string[],
    /** Refuses the next write with this start, with GitHub's words. */
    refuse: null as { readonly write: string; readonly says: string } | null,
  };
  const write = (name: string) => {
    if (github.refuse !== null && name.startsWith(github.refuse.write)) {
      const { says } = github.refuse;
      github.refuse = null;
      return Effect.fail(new PullRequestOperationError({ operation: "write", detail: says }));
    }
    github.writes.push(name);
    return Effect.void;
  };
  // Like the server, answers a detail from its last read until it is told to forget it.
  const cache = new Map<number, PullRequestDetail>();
  const detail = (number: number): PullRequestDetail => {
    const item = [...github.list.pullRequests.items, ...pullRequests].find(
      (candidate) => candidate.number === number,
    )!;
    return {
      provider: SourceControlProviderKind.make("github"),
      projectId: PROJECT_ID,
      projectTitle: "render",
      workspaceRoot: "/workspace/render",
      repository: item.repository,
      number,
      title: item.title,
      url: item.url,
      author: item.author,
      isDraft: false,
      mergeability: "mergeable",
      additions: 12,
      deletions: 4,
      baseBranch: "main",
      createdAt: item.createdAt,
      updatedAt: item.createdAt,
      mergedAt: null,
      closedAt: null,
      reviewers: [],
      labels: [],
      mergeCapabilities: { merge: true, squash: true, rebase: true },
      capabilities: {
        diff: true,
        comment: true,
        search: true,
        actions: [],
        mergeMethods: [],
        review: {
          inlineComment: true,
          reply: true,
          resolve: true,
          verdicts: ["comment", "approve", "request-changes"],
        },
        reviewers: { request: true, listCandidates: true },
      },
      ...github.detail,
    } as PullRequestDetail;
  };
  const stack = new DisposableStack();
  const answer = (method: string, handler: Parameters<typeof answerRpc>[1]) =>
    stack.use(answerRpc(method, handler));

  stack.use(installFakeEnvironment([]));
  answer(WS_METHODS.approvalsList, () =>
    Effect.suspend(() => {
      github.listReads += 1;
      return github.listFailure === null
        ? Effect.succeed(github.list)
        : Effect.fail(github.listFailure);
    }),
  );
  answer(WS_METHODS.approvalsRequest, ({ number }: ApprovalRequestRef) =>
    Effect.sync(() => {
      const item = [...github.list.issues.items, ...issues].find(
        (candidate) => candidate.number === number,
      )!;
      return { ...item, ...github.request } satisfies ApprovalRequest;
    }),
  );
  answer(WS_METHODS.approvalsColleagues, ({ query = "" }: { query?: string }) =>
    Effect.sync(() => ({
      people: github.colleagues.filter(({ login, name }) =>
        `${login} ${name}`.toLowerCase().includes(query.toLowerCase()),
      ),
      truncated: false,
    })),
  );
  answer(WS_METHODS.approvalsReassign, (input: ApprovalReassignInput) =>
    Effect.suspend(() => {
      const steps = [
        ...(input.resume === true ? [] : [`assign: ${input.assign}`]),
        // What an earlier attempt already removed is not removed again.
        ...(input.unassign === undefined ||
        (input.resume === true && github.writes.includes(`unassign: ${input.unassign}`))
          ? []
          : [`unassign: ${input.unassign}`]),
        ...(input.message === undefined ? [] : [`message: ${input.message}`]),
      ];
      const refused = github.refuse;
      for (const step of steps) {
        if (refused !== null && step.startsWith(refused.write)) {
          github.refuse = null;
          const name = step.startsWith("message") ? "message" : "unassign";
          if (step.startsWith("assign"))
            return Effect.fail(new ApprovalsError({ reason: "forbidden", detail: refused.says }));
          return Effect.succeed<ApprovalReassignResult>({
            added: input.resume !== true,
            failed: { step: name, reason: "failed", detail: refused.says },
          });
        }
        github.writes.push(step);
      }
      return Effect.succeed<ApprovalReassignResult>({
        added: input.resume !== true,
        failed: null,
      });
    }),
  );
  answer(WS_METHODS.pullRequestsDetail, ({ number }: PullRequestRef) =>
    Effect.sync(() => {
      const read = cache.get(number) ?? detail(number);
      cache.set(number, read);
      return read;
    }),
  );
  answer(WS_METHODS.pullRequestsInvalidate, () => Effect.sync(() => cache.clear()));
  answer(WS_METHODS.pullRequestsChecks, () => Effect.succeed(null));
  answer(WS_METHODS.pullRequestsActivity, () =>
    Effect.sync(() => ({
      comments: [
        {
          id: "r1",
          author: JAN,
          body: "Součet sedí.",
          createdAt: at(0, 0, 30),
          url: "https://github.com/acme/web/pull/42#issuecomment-1",
          kind: "comment",
        },
      ],
      commentCount: 1,
      commentsTruncated: false,
      reviewThreads: [],
      commits: [],
    })),
  );
  answer(WS_METHODS.pullRequestsReviewerCandidates, ({ query = "" }: { query?: string }) =>
    Effect.sync(() => ({
      truncated: false,
      candidates: [
        ...[person("me", "Me"), ...github.colleagues]
          .filter(({ login, name }) =>
            `${login} ${name}`.toLowerCase().includes(query.toLowerCase()),
          )
          .map((actor) => ({
            ...actor,
            id: actor.login,
            kind: "user",
            isRequested: github.asked.includes(actor.login),
          })),
        ...(github.teamAsked
          ? [{ ...person("acme/checks", "Checks"), id: "checks", kind: "team", isRequested: true }]
          : []),
      ],
    })),
  );
  answer(
    WS_METHODS.pullRequestsSubmitReview,
    (input: { verdict: string; body: string; expectedHeadSha?: string }) =>
      Effect.suspend(() =>
        input.expectedHeadSha === detail(42).headSha
          ? write(`${input.verdict}: ${input.expectedHeadSha} ${input.body}`.trim())
          : Effect.fail(
              new PullRequestOperationError({
                operation: "submitReview",
                detail: "The pull request has new commits.",
              }),
            ),
      ),
  );
  answer(
    WS_METHODS.pullRequestsRequestReviewers,
    (input: { reviewers: ReadonlyArray<{ id: string }>; requested: boolean }) =>
      Effect.suspend(() =>
        write(`${input.requested ? "ask" : "unask"}: ${input.reviewers[0]!.id}`),
      ),
  );
  answer(WS_METHODS.pullRequestsComment, ({ body }: { body: string }) =>
    Effect.suspend(() => write(`message: ${body}`)),
  );
  return Object.assign(github, { [Symbol.dispose]: () => stack.dispose() });
}
