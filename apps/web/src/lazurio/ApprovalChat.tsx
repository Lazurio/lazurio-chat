import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { collectInlineContextIds } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, MessageCircleIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Skeleton } from "~/components/ui/skeleton";
import { Textarea } from "~/components/ui/textarea";
import { useComposerDraftStore } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { questionAttachmentDraftId, usePendingUserInputAnswers } from "~/questionAttachments";
import { derivePendingUserInputs } from "~/session-logic";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import styles from "./approvals.module.css";
import type { ChatRow } from "./approvals.logic";
import { keepOwnAnswer, useOwnAnswers } from "./approvalsState";
import { useApprovalTime } from "./approvalTime";

export function ChatMark() {
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
    >
      <MessageCircleIcon className="size-4" />
    </span>
  );
}

const choice = cn(
  styles.card,
  "flex cursor-pointer items-start gap-3 bg-card px-4 py-3 ring-1 ring-border hover:bg-accent has-data-checked:bg-info/10 has-data-checked:ring-info/40 has-data-disabled:cursor-default has-data-disabled:opacity-64",
);
/** As tall as the first line of its label. */
const markSlot = "flex h-5 items-center";
const OWN = "own";

/** One question, drawn on the answer that the Chat's own composer draws too. */
function Question({
  question,
  thread,
  answerKey,
  answer,
  disabled,
  onAnswer,
}: {
  readonly question: ThreadUserInputQuestion;
  readonly thread: ScopedThreadRef;
  /** Names this question among the own answers that are kept. */
  readonly answerKey: string;
  readonly answer: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly onAnswer: (answer: PendingUserInputDraftAnswer) => void;
}) {
  const gt = useGT();
  const questionId = useId();
  const ownId = useId();
  const own = useOwnAnswers().get(answerKey);
  const { options, multiSelect } = question;
  const written = answer?.customAnswer ?? "";
  const takesOwn = question.allowCustomAnswer !== false;
  const picked = options.map((option) =>
    isPendingUserInputOptionSelected(question, answer, option.value ?? option.label),
  );
  const ownIsPicked =
    takesOwn && (written.trim() !== "" || (own?.picked === true && !picked.includes(true)));

  const pick = (index: number) => {
    const option = options[index];
    if (option === undefined) return;
    // The choice takes the place of the person's words, which wait here until they return to them.
    keepOwnAnswer(answerKey, { picked: false, text: written || (own?.text ?? "") });
    onAnswer(togglePendingUserInputOptionSelection(question, answer, option.value ?? option.label));
  };
  const write = (text: string) => {
    keepOwnAnswer(answerKey, { picked: true, text });
    onAnswer(setPendingUserInputCustomAnswer(question, { customAnswer: "" }, text));
  };
  const leaveOwn = () => {
    keepOwnAnswer(answerKey, { picked: false, text: written || (own?.text ?? "") });
    onAnswer({ customAnswer: "" });
  };

  const labelOf = (index: number) => `${questionId}-${index}`;
  const choices = options.map((option, index) => (
    <div key={option.value ?? option.label} className="flex flex-col gap-1.5">
      <label className={choice}>
        <span className={markSlot}>
          {multiSelect ? (
            <Checkbox
              checked={picked[index] === true}
              disabled={disabled}
              aria-labelledby={labelOf(index)}
              onCheckedChange={() => pick(index)}
            />
          ) : (
            <Radio value={index} aria-labelledby={labelOf(index)} />
          )}
        </span>
        <span id={labelOf(index)} className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium wrap-anywhere" dir={textDirection(option.label)}>
            {option.label}
          </span>
          {option.description === option.label ? null : (
            <span
              className="text-sm text-muted-foreground wrap-anywhere"
              dir={textDirection(option.description)}
            >
              {option.description}
            </span>
          )}
        </span>
      </label>
      {option.preview ? (
        <ChatMarkdown
          text={option.preview}
          cwd={undefined}
          threadRef={thread}
          lineBreaks
          className="px-4 text-sm text-muted-foreground"
        />
      ) : null}
    </div>
  ));
  const ownLabel = gt`My own answer`;
  const ownField = (
    <Textarea
      rows={3}
      maxLength={60_000}
      aria-label={ownLabel}
      placeholder={ownLabel}
      value={written || (own?.text ?? "")}
      disabled={disabled}
      onChange={(event) => write(event.currentTarget.value)}
    />
  );
  const ownChoice =
    options.length === 0 || !takesOwn ? null : (
      <label className={choice}>
        <span className={markSlot}>
          {multiSelect ? (
            <Checkbox
              checked={ownIsPicked}
              disabled={disabled}
              aria-labelledby={ownId}
              onCheckedChange={(next) => (next ? write(own?.text ?? "") : leaveOwn())}
            />
          ) : (
            <Radio value={OWN} aria-labelledby={ownId} />
          )}
        </span>
        <span id={ownId} className="text-sm font-medium">
          {ownLabel}
        </span>
      </label>
    );

  return (
    <div className="flex flex-col gap-2.5">
      <div
        id={questionId}
        dir={markdownProseDirection(question.question)}
        className="text-base font-semibold wrap-anywhere"
      >
        <ChatMarkdown
          text={question.question}
          cwd={undefined}
          threadRef={thread}
          lineBreaks
          className="text-base"
        />
      </div>
      {options.length === 0 ? null : multiSelect ? (
        <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
          {choices}
          {ownChoice}
        </div>
      ) : (
        <RadioGroup
          aria-labelledby={questionId}
          disabled={disabled}
          value={ownIsPicked ? OWN : picked.includes(true) ? picked.indexOf(true) : null}
          onValueChange={(next) =>
            next === OWN ? write(own?.text ?? "") : pick(typeof next === "number" ? next : -1)
          }
        >
          {choices}
          {ownChoice}
        </RadioGroup>
      )}
      {takesOwn && (options.length === 0 || ownIsPicked) ? ownField : null}
    </div>
  );
}

const NO_ANSWERS: Record<string, PendingUserInputDraftAnswer> = {};

/** What the Chat asked at once, answered at once. */
function Request({
  request,
  thread,
  onAnswered,
}: {
  readonly request: ThreadPendingUserInput;
  readonly thread: ScopedThreadRef;
  readonly onAnswered: () => void;
}) {
  const m = useMessages();
  const key = userInputDraftKey(thread.environmentId, thread.threadId, request.requestId);
  const stored = usePendingUserInputAnswers((state) => state[key] ?? NO_ANSWERS);
  const answers = seedUserInputDraftAnswers(request.questions, stored);
  const ownAnswers = useOwnAnswers();
  const answerKeyOf = (questionId: string) => JSON.stringify([key, questionId]);
  const send = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A file and a piece of the Chat belong to the composer, which alone can send them.
  const filesInChat = useComposerDraftStore(({ draftsByThreadKey }) =>
    request.questions.some(({ id }) => {
      const draft =
        draftsByThreadKey[
          questionAttachmentDraftId(thread.environmentId, thread.threadId, request.requestId, id)
        ];
      return draft !== undefined && draft.images.length + draft.files.length > 0;
    }),
  );
  const onlyInChat =
    filesInChat ||
    Object.values(answers).some(
      ({ customAnswer = "" }) => collectInlineContextIds(customAnswer).length > 0,
    );
  if (request.responseCapability === "not_resumable" || onlyInChat)
    return (
      <div className="flex flex-col gap-2.5">
        {request.questions.map(({ id, question }) => (
          <ChatMarkdown key={id} text={question} cwd={undefined} threadRef={thread} lineBreaks />
        ))}
        <p className="text-sm text-muted-foreground">
          {onlyInChat ? (
            <T>You have attached something to this answer in the Chat. Send it from there.</T>
          ) : (
            <T>The agent no longer listens for this answer. Write to it in the Chat.</T>
          )}
        </p>
      </div>
    );
  // Nothing picked means "none of these". Not so while the person is about to write their own.
  const awaitsWords = request.questions.some(
    ({ id }) =>
      ownAnswers.get(answerKeyOf(id))?.picked === true &&
      (answers[id]?.customAnswer ?? "").trim() === "" &&
      (stored[id]?.selectedOptionValues ?? []).length === 0,
  );
  const complete = awaitsWords ? null : buildPendingUserInputAnswers(request.questions, answers);
  const submit = async () => {
    if (complete === null || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setProblem(null);
    const result = await send({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, requestId: request.requestId, answers: complete },
    });
    if (result._tag === "Success") {
      // The question goes once the Chat says so. Until then it takes no other answer.
      onAnswered();
      return;
    }
    inFlight.current = false;
    setSending(false);
    setProblem(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        m(msg("Failed to submit user input.")),
    );
  };
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {request.questions.map((question) => (
        <Question
          key={question.id}
          question={question}
          thread={thread}
          answerKey={answerKeyOf(question.id)}
          answer={answers[question.id]}
          disabled={sending}
          onAnswer={(answer) =>
            usePendingUserInputAnswers.setState((state) => ({
              [key]: { ...state[key], [question.id]: answer },
            }))
          }
        />
      ))}
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground wrap-anywhere">
          {problem}
        </p>
      )}
      <Button type="submit" size="touch" disabled={complete === null || sending}>
        {request.questions.length > 1 ? <T>Submit answers</T> : <T>Submit answer</T>}
      </Button>
    </form>
  );
}

/**
 * The button that sent an answer goes with its question, once that is no longer among the `shown`.
 * The focus then goes to the next question or to the result.
 */
function useFocusOnWhatFollows(shown: string, answered: boolean) {
  const region = useRef<HTMLDivElement>(null);
  const shownBefore = useRef(shown);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the DOM focus once the next question or the result is on screen
  useLayoutEffect(() => {
    if (shownBefore.current === shown) return;
    shownBefore.current = shown;
    const { activeElement, body } = region.current!.ownerDocument;
    if (answered && (activeElement === null || activeElement === body))
      region.current!.querySelector<HTMLElement>("[data-approval-focus]")?.focus();
  }, [answered, shown]);
  return region;
}

/** Everything a Chat asks. The answer goes straight to it, as from its own composer. */
export function ApprovalChat({
  row: { thread, title, createdAt },
  waiting: listed,
}: {
  readonly row: ChatRow;
  /** False once nobody has to answer any more. */
  readonly waiting: boolean;
}) {
  const gt = useGT();
  const time = useApprovalTime();
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(thread));
  const [answered, setAnswered] = useState(false);
  const open = listed ? derivePendingUserInputs(requests?.userInputs ?? []) : [];
  // The Chat itself knows of the answer a moment before the list does.
  const waiting = listed && !(answered && requests !== null && open.length === 0);
  const shown = open.map(({ requestId }) => requestId).join(" ");

  const region = useFocusOnWhatFollows(shown, answered);

  return (
    <div ref={region} className="flex flex-1 flex-col gap-4">
      <div className="flex min-w-0 items-center gap-2">
        <ChatMark />
        <div className="flex min-w-0 flex-col">
          <span className="text-sm font-medium">{gt({ context: "a thread" })`Chat`}</span>
          <span className="truncate text-xs text-muted-foreground">
            {gt`A question for you`}
            {" · "}
            {time(createdAt)}
          </span>
        </div>
      </div>
      <h2
        tabIndex={-1}
        data-approval-focus={waiting ? "" : undefined}
        className="text-xl font-bold outline-none wrap-anywhere"
        dir={textDirection(title)}
      >
        {title}
      </h2>
      <div role="status" className="empty:hidden">
        {waiting ? null : (
          <div
            tabIndex={-1}
            data-approval-focus
            className={cn(
              styles.card,
              "flex items-start gap-3 bg-muted px-4 py-3.5 text-sm focus-visible:outline-2 focus-visible:outline-ring",
            )}
          >
            <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            {answered ? (
              <T>Your answer is in the Chat, which goes on with it.</T>
            ) : (
              <T>This Chat no longer waits for your answer.</T>
            )}
          </div>
        )}
      </div>
      {/* Buddy's figure keeps off it. */}
      <div data-approval-decision className="flex flex-col gap-6 pb-4">
        {!waiting ? null : requests === null ? (
          <div
            role="status"
            aria-label={gt`Loading what the Chat asks`}
            className="flex flex-col gap-2"
          >
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {open.map((request) => (
              <Request
                key={request.requestId}
                request={request}
                thread={thread}
                onAnswered={() => setAnswered(true)}
              />
            ))}
          </div>
        )}
        <div className="flex flex-col gap-2">
          {open.length === 0 ? null : (
            <p className="text-sm text-muted-foreground">
              <T>The answer goes straight to this Chat.</T>
            </p>
          )}
          <Button
            size="touch"
            variant="outline"
            render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(thread)} />}
          >
            <MessageCircleIcon aria-hidden />
            <T>Open chat</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
