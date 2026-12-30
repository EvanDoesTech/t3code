import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotError, type Bot, type BotId } from "@t3tools/contracts/bot";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import {
  applyTidyUpDraft,
  localDate,
  parseTidyUpDraft,
  TIDY_UP_FAILURES_TO_TURN_OFF,
  TIDY_UP_FIRST_LOOKBACK_MS,
  TIDY_UP_RUN_LIMIT_MS,
  tidyUpOwed,
  tidyUpPrompt,
  tidyUpUnchanged,
  type TidyUpChat,
} from "./botMemory.ts";
import { BotService, type BotTidyUpState } from "./bots.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as TextGeneration from "./textGeneration/TextGeneration.ts";

// Tidy-up: once a night, a bot tidies its own memory from its new chats. The run has no tools: one
// prompt to the bot's own model, whose reply T3 Code checks (botMemory.ts) and writes itself.

const TICK = Duration.minutes(5);
/** Messages read back from each chat; a night's chats fit well within it. */
const MESSAGES_PER_CHAT = 400;
const ACTIVE_RUN_STATUSES = ["preparing", "queued", "starting", "running", "waiting"] as const;

const isBotError = Schema.is(BotError);

const fail = (message: string, botId: BotId, cause?: unknown) =>
  new BotError({ message, botId, ...(cause === undefined ? {} : { cause }) });

/** A message the bot's owner typed: not another agent, a schedule, a wake or a compaction. */
const isOwnerMessage = (message: OrchestrationV2ConversationMessage) =>
  message.role === "user" &&
  message.createdBy === "user" &&
  !message.streaming &&
  message.senderThreadId === undefined &&
  message.linkedSender === undefined &&
  message.scheduledTaskId === undefined &&
  message.delegatedCompletion === undefined &&
  message.notification === undefined &&
  message.idleCompaction === undefined &&
  message.text.trim() !== "" &&
  message.text.trim().toLowerCase() !== "/compact";

/**
 * The owner's own messages since `since`, and the bot's replies in turns only the owner asked, so
 * what an outside sender said never comes back as the bot's own words.
 */
const ownerChatLines = (
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  since: number,
): TidyUpChat["lines"] => {
  const ownerRuns = new Set(
    messages.flatMap((message) =>
      isOwnerMessage(message) && message.runId !== null ? [message.runId] : [],
    ),
  );
  return messages
    .filter((message) => DateTime.toEpochMillis(message.createdAt) >= since)
    .toSorted(
      (left, right) =>
        DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt),
    )
    .flatMap((message): Array<TidyUpChat["lines"][number]> => {
      if (isOwnerMessage(message)) return [{ by: "owner" as const, text: message.text.trim() }];
      if (
        message.role === "assistant" &&
        !message.streaming &&
        message.runId !== null &&
        ownerRuns.has(message.runId) &&
        message.text.trim() !== ""
      )
        return [{ by: "bot" as const, text: message.text.trim() }];
      return [];
    });
};

const busy = Effect.fn("botTidyUp.busy")(function* (bot: Bot) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { runs } = yield* orchestrator.getThreadRecords(bot.mainThreadId, ["runs"], {
    runStatuses: ACTIVE_RUN_STATUSES,
  });
  return runs.length > 0;
});

/** Each chat with something the owner said since `since`, newest first. */
const readChats = Effect.fn("botTidyUp.readChats")(function* (bot: Bot, since: number) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadIds: ThreadId[] = [bot.mainThreadId, ...bot.chats.map((chat) => chat.threadId)];
  const chats: Array<TidyUpChat & { readonly latest: number }> = [];
  for (const threadId of threadIds) {
    const records = yield* orchestrator
      .getThreadRecords(threadId, ["messages"], { recentMessageLimit: MESSAGES_PER_CHAT })
      .pipe(Effect.option);
    if (Option.isNone(records)) continue;
    const { thread, messages } = records.value;
    const lines = ownerChatLines(messages, since);
    if (!lines.some((line) => line.by === "owner")) continue;
    const latest = Math.max(
      ...messages.map((message) => DateTime.toEpochMillis(message.createdAt)),
    );
    chats.push({ title: thread.title, lines, latest });
  }
  return chats.toSorted((left, right) => right.latest - left.latest);
});

const endRun = (startedAt: number, endedAt: number, error?: string) => (state: BotTidyUpState) => ({
  ...state,
  runs: state.runs.map((run) =>
    run.startedAt === startedAt && run.endedAt === undefined
      ? { ...run, endedAt, ...(error === undefined ? {} : { error }) }
      : run,
  ),
});

/** One tidy-up of one bot, start to end. Its failures are recorded on the bot, not raised. */
const tidyUp = Effect.fn("botTidyUp.tidyUp")(function* (id: BotId) {
  const bots = yield* BotService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const nowMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

  const bot = yield* bots.get(id);
  const startedAt = yield* nowMs;
  const state = yield* bots.tidyUpState(id);
  yield* bots.setTidyUpRunning(id, true);
  yield* bots.setTidyUpState(id, (current) => ({
    ...current,
    runs: [...current.runs, { startedAt }],
  }));

  const run = Effect.gen(function* () {
    const since = state.through ?? startedAt - TIDY_UP_FIRST_LOOKBACK_MS;
    const chats = yield* readChats(bot, since);
    if (chats.length === 0) {
      // Nothing new: wait for the next night.
      yield* bots.setTidyUpState(id, (current) => ({
        ...endRun(startedAt, startedAt)(current),
        checkedAt: startedAt,
        failures: 0,
      }));
      return;
    }
    const { thread } = yield* orchestrator.getThreadRecords(bot.mainThreadId, []);
    const project = yield* projects.get(bot.projectId);
    if (Option.isNone(project)) return yield* fail("The bot's project no longer exists.", id);
    const today = localDate(startedAt);
    const topics = new Map(bot.topics.map((topic) => [topic.name, topic.text]));
    const prompt = tidyUpPrompt({ memory: bot.memory, topics: bot.topics, chats, today });
    const generated = yield* textGeneration
      .generateTranscriptionPostProcessing({
        cwd: project.value.workspaceRoot,
        prompt,
        modelSelection: thread.modelSelection,
      })
      .pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(TIDY_UP_RUN_LIMIT_MS),
          orElse: () =>
            Effect.fail(
              fail(`The tidy-up took longer than ${TIDY_UP_RUN_LIMIT_MS / 60_000} minutes.`, id),
            ),
        }),
        Effect.mapError((cause) =>
          isBotError(cause) ? cause : fail(`The tidy-up could not run: ${cause.detail}`, id, cause),
        ),
      );
    const reply = generated.transcription;
    const endedAt = yield* nowMs;
    const unchanged = () =>
      bots.setTidyUpState(id, (current) => ({
        ...endRun(startedAt, endedAt)(current),
        through: startedAt,
        checkedAt: startedAt,
        failures: 0,
      }));
    if (tidyUpUnchanged(reply)) return yield* unchanged();
    const draft = parseTidyUpDraft(reply);
    if (draft === null) return yield* fail("The tidy-up replied without a MEMORY.md block.", id);
    const outcome = applyTidyUpDraft({ memory: bot.memory, topics, draft, today });
    if ("refused" in outcome) return yield* fail(outcome.refused, id);
    const { result } = outcome;
    if (result.memory === bot.memory && result.topics.size === 0) return yield* unchanged();
    const beforeTopics: Record<string, string | null> = {};
    for (const name of result.topics.keys()) beforeTopics[name] = topics.get(name) ?? null;
    yield* bots.writeTidyUp(id, {
      expectedMemory: bot.memory,
      memory: result.memory,
      topics: result.topics,
      state: (current) => ({
        ...endRun(startedAt, endedAt)(current),
        // Lines cut tonight are still in these chats; the next tidy-up reads them again.
        ...(result.moreToAdd ? {} : { through: startedAt }),
        checkedAt: startedAt,
        failures: 0,
        last: {
          at: endedAt,
          tookMs: endedAt - startedAt,
          chats: chats.length,
          learned: result.learned,
          replaced: result.replaced,
          filed: result.filed,
          moved: result.moved,
          merged: result.merged,
          undone: false,
          before: { memory: bot.memory, topics: beforeTopics },
          after: { memory: result.memory, topics: Object.fromEntries(result.topics) },
        },
      }),
    });
  });

  yield* run.pipe(
    Effect.catch((cause) =>
      Effect.gen(function* () {
        const message = isBotError(cause) ? cause.message : "The tidy-up failed unexpectedly.";
        const endedAt = yield* nowMs;
        let turnOff = false;
        yield* bots.setTidyUpState(id, (current) => {
          const failures = current.failures + 1;
          turnOff = failures >= TIDY_UP_FAILURES_TO_TURN_OFF;
          return {
            ...endRun(startedAt, endedAt, message)(current),
            failures,
            ...(turnOff ? { turnedOff: `It failed ${failures} times in a row: ${message}` } : {}),
          };
        });
        if (turnOff) yield* bots.update({ id, tidyUp: { on: false } });
        yield* Effect.logWarning("bot tidy-up failed", { botId: id, cause });
      }),
    ),
    Effect.ensuring(bots.setTidyUpRunning(id, false)),
    Effect.catch((cause) =>
      Effect.logWarning("bot tidy-up bookkeeping failed", { botId: id, cause }),
    ),
  );
});

const running = new Set<BotId>();

/** Runs one tidy-up unless that bot already has one going. */
const tidyUpOnce = (id: BotId) =>
  Effect.suspend(() => {
    if (running.has(id)) return Effect.void;
    running.add(id);
    return tidyUp(id).pipe(Effect.ensuring(Effect.sync(() => running.delete(id))));
  });

/** Tidy now: starts a run in the background, refusing while one runs or the bot is busy. */
export const tidyUpNow = Effect.fn("botTidyUp.tidyUpNow")(function* (id: BotId) {
  const bots = yield* BotService;
  const bot = yield* bots.get(id);
  if (running.has(id)) return yield* fail("A tidy-up is already running.", id);
  if (yield* busy(bot).pipe(Effect.orElseSucceed(() => false)))
    return yield* fail("The bot is working. Tidy up when it is done.", id);
  yield* Effect.forkDetach(tidyUpOnce(id));
  return bot;
});

/**
 * Every few minutes, runs each bot's tidy-up that is owed, one at a time. A run a restart cut short
 * is forgotten first, so its night is tried again.
 */
export const runTidyUps = Effect.gen(function* () {
  const bots = yield* BotService;
  const nowMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

  const { bots: all } = yield* bots.list();
  const startedAt = yield* nowMs;
  for (const bot of all) {
    yield* bots
      .setTidyUpState(bot.id, (state) => ({
        ...state,
        runs: state.runs.filter((run) => run.endedAt !== undefined || run.startedAt > startedAt),
      }))
      .pipe(Effect.ignore);
  }

  const tick = Effect.gen(function* () {
    const { bots: current } = yield* bots.list();
    for (const bot of current) {
      const schedule = yield* bots.tidyUpSchedule(bot);
      const timing = yield* bots.tidyUpState(bot.id);
      const owed = tidyUpOwed({
        botId: bot.id,
        createdAt: Date.parse(bot.createdAt),
        schedule,
        timing,
        now: yield* nowMs,
      });
      if (!owed || timing.turnedOff !== undefined) continue;
      if (yield* busy(bot).pipe(Effect.orElseSucceed(() => true))) continue;
      yield* tidyUpOnce(bot.id);
    }
  }).pipe(Effect.catch((cause) => Effect.logWarning("bot tidy-up tick failed", { cause })));

  yield* tick.pipe(Effect.delay(Duration.minutes(1)), Effect.repeat(Schedule.spaced(TICK)));
});
