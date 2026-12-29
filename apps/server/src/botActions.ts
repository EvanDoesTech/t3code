import { CommandId, MessageId, type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BotError,
  type Bot,
  type BotCreateInput,
  type BotId,
  type BotUpdateInput,
} from "@t3tools/contracts/bot";
import { IDLE_COMPACTION_TEXT } from "@t3tools/contracts/orchestrationV2";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { BotService } from "./bots.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";

// Bot actions that touch threads. They sit outside BotService because the provider runtime reads
// BotService for turn context, and BotService depending on thread management would form a cycle.

/** Past this many tokens of context, a bot's main thread compacts after its turn. */
export const BOT_AUTO_COMPACT_MIN_TOKENS = 120_000;

const COMPACTING_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

const toBotError = (message: string, botId?: BotId) => (cause: unknown) =>
  new BotError({ message, cause, ...(botId === undefined ? {} : { botId }) });

const newId = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return yield* random.uuidV4();
});

/** Creates the bot's main thread, then the bot. */
export const createBot = Effect.fn("botActions.createBot")(function* (input: BotCreateInput) {
  const bots = yield* BotService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const threadId = ThreadId.make(yield* newId);
  yield* threads
    .dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`bot-create:${threadId}`),
      threadId,
      projectId: input.projectId,
      title: input.name,
      titleRenamed: true,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      branch: null,
      worktreePath: null,
    })
    .pipe(Effect.mapError(toBotError("Could not create the bot's thread.")));
  return yield* bots.insert({
    name: input.name,
    icon: input.icon,
    projectId: input.projectId,
    mainThreadId: threadId,
  });
});

/** Renames the main thread along with the bot, so the two never disagree. */
export const renameMainThread = Effect.fn("botActions.renameMainThread")(function* (bot: Bot) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  yield* threads
    .dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(`bot-rename:${bot.id}:${bot.updatedAt}`),
      threadId: bot.mainThreadId,
      title: bot.name,
    })
    .pipe(Effect.mapError(toBotError("Could not rename the bot's thread.", bot.id)));
});

/** Saves the bot's name, icon or settings, renaming its main thread with it. */
export const updateBot = Effect.fn("botActions.updateBot")(function* (input: BotUpdateInput) {
  const bots = yield* BotService;
  const before = yield* bots.get(input.id);
  const bot = yield* bots.update(input);
  if (bot.name !== before.name) yield* renameMainThread(bot);
  return bot;
});

/** The Compact button: queues `/compact` on the bot's main thread now. */
export const compactBotNow = Effect.fn("botActions.compactBotNow")(function* (id: BotId) {
  const bots = yield* BotService;
  const bot = yield* bots.get(id);
  yield* compactBot(bot, { createdBy: "user", key: yield* newId });
  return bot;
});

/** Queues `/compact` on the bot's main thread. */
export const compactBot = Effect.fn("botActions.compactBot")(function* (
  bot: Bot,
  source: { readonly createdBy: "user" | "agent"; readonly key: string },
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  yield* threads
    .sendToThread({
      projectId: bot.projectId,
      commandId: CommandId.make(`bot-compact:${bot.id}:${source.key}`),
      messageId: MessageId.make(`bot-compact:${bot.id}:${source.key}`),
      threadId: bot.mainThreadId,
      text: IDLE_COMPACTION_TEXT,
      attachments: [],
      mode: "queue",
      createdBy: source.createdBy,
      creationSource: source.createdBy === "user" ? "web" : "server",
    })
    .pipe(Effect.mapError(toBotError("Could not compact the bot's thread.", bot.id)));
});

/** Sends a message from one thread's agent to a bot's main thread. */
export const sendToBot = Effect.fn("botActions.sendToBot")(function* (
  bot: Bot,
  input: { readonly text: string; readonly senderThreadId: ThreadId | undefined },
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const id = yield* newId;
  const sent = yield* threads
    .sendToThread({
      projectId: bot.projectId,
      commandId: CommandId.make(`bot-send:${id}`),
      messageId: MessageId.make(`bot-send:${id}`),
      threadId: bot.mainThreadId,
      ...(input.senderThreadId === undefined ? {} : { senderThreadId: input.senderThreadId }),
      text: input.text,
      attachments: [],
      mode: "auto",
      createdBy: "agent",
      creationSource: "mcp",
    })
    .pipe(Effect.mapError(toBotError("Could not message the bot.", bot.id)));
  return sent.delivery;
});

/**
 * Compacts a bot's main thread after a completed turn once its context passes the threshold, so
 * the one long-lived thread stays small. The bot's memory carries what compaction drops.
 */
export const runAutoCompaction = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const bots = yield* BotService;

  const compactIfDue = Effect.fn("botActions.compactIfDue")(
    function* (threadId: ThreadId, run: { readonly id: RunId; readonly userMessageId: MessageId }) {
      const { bots: all } = yield* bots.list();
      const bot = all.find((candidate) => candidate.mainThreadId === threadId);
      if (bot === undefined || !bot.autoCompact) return;
      const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
      if (thread.activeProviderThreadId === null) return;
      const active = [thread.activeProviderThreadId];
      // The main thread lives forever, so read only this run's message and the latest usage.
      const records = yield* orchestrator.getThreadRecords(
        threadId,
        ["messages", "providerThreads", "providerTurns"],
        {
          messageRunIds: [run.id],
          providerThreadIds: active,
          providerTurnThreadIds: active,
          latestProviderTurnUsageOnly: true,
        },
      );
      const message = records.messages.find((candidate) => candidate.id === run.userMessageId);
      if (message === undefined || message.text.trim().toLowerCase() === IDLE_COMPACTION_TEXT)
        return;
      const providerThread = records.providerThreads.find(
        (candidate) => candidate.id === records.thread.activeProviderThreadId,
      );
      if (providerThread === undefined || !COMPACTING_DRIVERS.has(providerThread.driver)) return;
      const latestUsage = records.providerTurns
        .filter((turn) => turn.providerThreadId === providerThread.id)
        .flatMap((turn) => (turn.tokenUsage === undefined ? [] : [turn.tokenUsage]))
        .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0];
      if ((latestUsage?.usedTokens ?? 0) < BOT_AUTO_COMPACT_MIN_TOKENS) return;
      yield* compactBot(bot, { createdBy: "agent", key: `auto:${run.id}` });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("bot auto-compaction skipped", { threadId, cause }),
        ),
      ),
  );

  yield* Stream.runForEach(orchestrator.streamReactorEvents("lifecycle"), (event) =>
    event.type === "run.updated" && event.payload.status === "completed"
      ? compactIfDue(event.threadId, event.payload)
      : Effect.void,
  );
});
