import {
  ApprovalsError,
  type ApprovalFinishInput,
  type ApprovalReassignInput,
  type ApprovalReassignResult,
  type ApprovalRequest,
  type ApprovalRequestRef,
  type ApprovalsResult,
} from "@t3tools/contracts/lazurioApprovals";
import {
  PullRequestOperationError,
  type PullRequestActivity,
  type PullRequestActor,
  type PullRequestDetail,
  type PullRequestRef,
} from "@t3tools/contracts/pullRequest";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { isSaid, missingOf } from "@t3tools/shared/lazurioApprovals";
import * as Effect from "effect/Effect";

import { answerRpc, installFakeEnvironment, PROJECT_ID } from "./fakeEnvironment";

const person = (login: string, name: string): PullRequestActor => ({
  login,
  name,
  avatarUrl: null,
});
export const PETRA = person("petra", "Petra Malá");
export const JAN = person("jan", "Jan Horák");
export const EVA = person("eva", "Eva Tichá");
const ME = { id: "1", login: "me" };
/** The two items the tests decide about. The others only fill the list. */
const REQUEST = 38;
const REVIEW = 42;

const at = (days: number, hours: number, minutes: number) => {
  const time = new Date();
  time.setDate(time.getDate() - days);
  time.setHours(hours, minutes, 0, 0);
  return time.toISOString();
};

type Item = ApprovalsResult["issues"]["items"][number];
type Comment = PullRequestActivity["comments"][number];

const SENT = /\n\n<!-- lazurio:sent [0-9a-f-]{36} -->$/;
/** What the person wrote. The line that tells its sending from others has to follow it. */
const words = (body: string) => (SENT.test(body) ? body.replace(SENT, "") : `unnamed ${body}`);

/** GitHub and the server in front of it, as far as Approvals uses them. Synthetic data only. */
export function fakeApprovals(threads: Parameters<typeof installFakeEnvironment>[0] = []) {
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
    request(REQUEST, "Doprava v nabídce dvakrát", PETRA, at(0, 0, 20)),
    request(35, "Termín montáže", JAN, at(1, 14, 5)),
  ];
  const pullRequests: ReadonlyArray<Item> = [
    review(REVIEW, "Počítat pouze jednu cestu", PETRA, at(0, 0, 10)),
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
    /** The login of who closed the request last. */
    closedBy: null as string | null,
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
      canFinish: true,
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
    /** What was written about the finished work. The request keeps its own. */
    comments: [
      {
        id: "r1",
        author: JAN,
        body: "Součet sedí.",
        createdAt: at(0, 0, 30),
        url: "https://github.com/acme/web/pull/42#issuecomment-1",
        kind: "issue-comment",
        path: null,
        reviewState: null,
      },
    ] as ReadonlyArray<Comment>,
    /** Everything GitHub took, in order, as "what: with what". */
    writes: [] as string[],
    /** How long a write takes. */
    answersAfterMs: 0,
    /** What a read of one item waits for. */
    reads: (() => Promise.resolve()) as () => Promise<unknown>,
    /** How many of them came back since the list did, which the app reads after every write. */
    itemReads: 0,
    /** Whom GitHub leaves out without a word when somebody adds them. */
    leavesOut: null as string | null,
    /** Refuses the next write with this start, with GitHub's words. */
    refuse: null as { readonly write: string; readonly says: string } | null,
    /**
     * Loses the answer to the next write with this start, before GitHub takes it or after. Either
     * the app loses its server, or only the server loses GitHub and says that it failed.
     */
    lose: null as {
      readonly write: string;
      readonly when: "before" | "after";
      readonly by: "app" | "server";
    } | null,
  };
  /** One write to GitHub. Fails with what the server learns of it, which is nothing without `says`. */
  const write = (name: string, take: () => void): Effect.Effect<void, { readonly says?: string }> =>
    Effect.suspend(() => {
      const { lose, refuse } = github;
      if (refuse !== null && name.startsWith(refuse.write)) {
        github.refuse = null;
        return Effect.fail({ says: refuse.says });
      }
      const lost = lose !== null && name.startsWith(lose.write) ? lose : null;
      if (lost !== null) github.lose = null;
      if (lost?.when !== "before") {
        github.writes.push(name);
        take();
      }
      if (lost !== null) return lost.by === "app" ? Effect.interrupt : Effect.fail({});
      return github.answersAfterMs === 0 ? Effect.void : Effect.sleep(github.answersAfterMs);
    });
  /** A write to the finished work, as the account the list was read with. */
  const writeReview = (name: string, reference: PullRequestRef, take: () => void) => {
    const { expectedAccountId, number, repository } = reference;
    return expectedAccountId === github.list.account.id &&
      repository === "acme/web" &&
      number === REVIEW
      ? write(name, take).pipe(
          Effect.mapError(
            ({ says }) =>
              new PullRequestOperationError({
                operation: "write",
                detail:
                  says === undefined
                    ? "Could not reach GitHub at github.com."
                    : `GitHub returned an error: ${says}`,
              }),
          ),
        )
      : Effect.die(new Error(`${name} went to ${repository}#${number} as ${expectedAccountId}`));
  };
  const comment = (body: string, kind: Comment["kind"], reviewState: string | null = null) => {
    const { login } = github.list.account;
    const id = `${kind}-${github.comments.length}`;
    const createdAt = new Date().toISOString();
    github.comments = [
      ...github.comments,
      {
        id,
        author: person(login, login),
        body,
        createdAt,
        url: null,
        kind,
        path: null,
        reviewState,
      },
    ];
  };
  // Like the server, answers a detail from its last read until it is told to forget it.
  const cache = new Map<number, PullRequestDetail>();
  /** The server does so by itself after a minute. */
  const forgetDetails = () => cache.clear();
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
      // GitHub names only those it still asks. The detail has people without their names.
      reviewers: [
        ...github.asked.map((login) => ({ login, name: null, avatarUrl: null })),
        ...(github.teamAsked ? [person("acme/checks", "Checks")] : []),
      ],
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
  const ask = (login: string, requested: boolean) => {
    if (requested && login === github.leavesOut) return;
    const others = github.asked.filter((asked) => asked !== login);
    github.asked = requested ? [...others, login] : others;
  };
  const stack = new DisposableStack();
  const answer = (method: string, handler: Parameters<typeof answerRpc>[1]) =>
    stack.use(answerRpc(method, handler));

  stack.use(installFakeEnvironment(threads));
  answer(WS_METHODS.approvalsList, () =>
    Effect.suspend(() => {
      github.listReads += 1;
      github.itemReads = 0;
      return github.listFailure === null
        ? Effect.succeed(github.list)
        : Effect.fail(github.listFailure);
    }),
  );
  /** The way GitHub is when the read comes back, not when it was asked. */
  const read = <A>(look: () => A) =>
    Effect.promise(() => github.reads()).pipe(
      Effect.map(() => {
        github.itemReads += 1;
        return look();
      }),
    );
  answer(WS_METHODS.approvalsRequest, ({ number }: ApprovalRequestRef) =>
    read(() => {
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
  const assign = (login: string, assigned: boolean) => {
    if (assigned && login === github.leavesOut) return;
    const others = github.request.assignees.filter((assignee) => assignee.login !== login);
    const known = [...github.colleagues, person("me", "Me")].find((one) => one.login === login);
    github.request = {
      ...github.request,
      assignees: assigned ? [...others, known ?? person(login, login)] : others,
    };
  };
  const say = (body: string) => {
    const { comments } = github.request;
    const { login } = github.list.account;
    const said = {
      id: `c${comments.length + 1}`,
      author: person(login, login),
      body,
      createdAt: new Date().toISOString(),
      url: `https://github.com/acme/web/issues/38#issuecomment-${comments.length + 1}`,
    };
    github.request = {
      ...github.request,
      comments: [...comments, said],
      commentCount: comments.length + 1,
    };
  };
  // The server's own order and rules, over the fake GitHub.
  answer(WS_METHODS.approvalsReassign, (input: ApprovalReassignInput) =>
    Effect.gen(function* () {
      const { account, message, number, repository } = input;
      if (
        account !== github.list.account.login ||
        repository !== "acme/web" ||
        number !== REQUEST ||
        (input.assign !== account && input.unassign !== account)
      ) {
        return yield* Effect.die(
          new Error(
            `Not a move of ${account}: ${input.unassign} to ${input.assign} in ${repository}#${number}`,
          ),
        );
      }
      const { assignees, comments, open } = github.request;
      const missing = missingOf(
        input,
        assignees.map(({ login }) => login),
      );
      if (!open || missing === null) return yield* new ApprovalsError({ reason: "moved" });
      const failure = ({ says }: { readonly says?: string }) =>
        says === undefined
          ? ({ reason: "failed" } as const)
          : ({ reason: "forbidden", detail: says } as const);
      if (missing.add) {
        yield* write(`assign: ${input.assign}`, () => assign(input.assign, true)).pipe(
          Effect.mapError((error) => new ApprovalsError(failure(error))),
        );
        if (input.assign === github.leavesOut)
          return yield* new ApprovalsError({ reason: "unassignable" });
      }
      const step = (name: "message" | "unassign", one: ReturnType<typeof write>) =>
        one.pipe(
          Effect.as(null),
          Effect.catch((error) => Effect.succeed({ step: name, ...failure(error) })),
        );
      const said = message === undefined || (!missing.add && isSaid(comments, account, message));
      const failed =
        (said
          ? null
          : yield* step(
              "message",
              write(`message: ${words(message)}`, () => say(message)),
            )) ??
        (missing.remove
          ? yield* step(
              "unassign",
              write(`unassign: ${input.unassign}`, () => assign(input.unassign, false)),
            )
          : null);
      return { added: missing.add, failed } satisfies ApprovalReassignResult;
    }),
  );
  answer(WS_METHODS.approvalsFinish, (input: ApprovalFinishInput) =>
    Effect.gen(function* () {
      const { account, done, message, number, repository, seen } = input;
      if (account !== github.list.account.login || repository !== "acme/web" || number !== REQUEST)
        return yield* Effect.die(new Error(`Not ${account}'s to close: ${repository}#${number}`));
      const { assignees, comments, open } = github.request;
      const unsaid = message === undefined || isSaid(comments, account, message) ? null : message;
      if (
        !assignees.some(({ login }) => login === account) ||
        !assignees.every(({ login }) => login === account || seen.includes(login)) ||
        (done && !open && (unsaid !== null || github.closedBy !== account))
      )
        return yield* new ApprovalsError({ reason: "moved" });
      const writes = [
        ...(unsaid === null ? [] : [write(`message: ${words(unsaid)}`, () => say(unsaid))]),
        ...(open === done
          ? [
              write(done ? "close" : "reopen", () => {
                github.request = { ...github.request, open: !done };
                if (done) github.closedBy = account;
              }),
            ]
          : []),
      ];
      for (const one of writes)
        yield* one.pipe(
          Effect.mapError(
            ({ says }) =>
              new ApprovalsError(
                says === undefined ? { reason: "failed" } : { reason: "forbidden", detail: says },
              ),
          ),
        );
    }),
  );
  answer(WS_METHODS.pullRequestsDetail, ({ number }: PullRequestRef) =>
    read(() => {
      const held = cache.get(number) ?? detail(number);
      cache.set(number, held);
      return held;
    }),
  );
  answer(WS_METHODS.pullRequestsInvalidate, () => Effect.sync(() => cache.clear()));
  answer(WS_METHODS.pullRequestsChecks, () => Effect.succeed(null));
  answer(WS_METHODS.pullRequestsActivity, () =>
    read(() => ({
      comments: github.comments,
      commentCount: github.comments.length,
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
    (input: PullRequestRef & { verdict: string; body: string; expectedHeadSha?: string }) =>
      Effect.suspend(() => {
        if (input.expectedHeadSha !== detail(REVIEW).headSha) {
          return Effect.fail(
            new PullRequestOperationError({
              operation: "submitReview",
              detail: "The pull request has new commits.",
            }),
          );
        }
        const { body, verdict } = input;
        const text = body === "" ? "" : ` ${words(body)}`;
        return writeReview(`${verdict}: ${input.expectedHeadSha}${text}`, input, () => {
          comment(body, "review", verdict === "approve" ? "APPROVED" : "CHANGES_REQUESTED");
          // GitHub no longer asks whoever has answered.
          ask("me", false);
        });
      }),
  );
  answer(
    WS_METHODS.pullRequestsRequestReviewers,
    (input: PullRequestRef & { reviewers: ReadonlyArray<{ id: string }>; requested: boolean }) => {
      const login = input.reviewers[0]!.id;
      return writeReview(`${input.requested ? "ask" : "unask"}: ${login}`, input, () =>
        ask(login, input.requested),
      );
    },
  );
  answer(WS_METHODS.pullRequestsComment, (input: PullRequestRef & { body: string }) =>
    writeReview(`message: ${words(input.body)}`, input, () => comment(input.body, "issue-comment")),
  );
  return Object.assign(github, { forgetDetails, [Symbol.dispose]: () => stack.dispose() });
}
