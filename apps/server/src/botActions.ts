import { CommandId, MessageId, type ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BotError,
  type Bot,
  type BotCreateInput,
  type BotId,
  type BotUpdateInput,
} from "@t3tools/contracts/bot";
import {
  IDLE_COMPACTION_TEXT,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts/orchestrationV2";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { BotService } from "./bots.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import { userFacingDispatchErrorMessage } from "./orchestration-v2/UserFacingErrors.ts";
import * as ProjectService from "./project/ProjectService.ts";

// Bot actions that touch threads. They sit outside BotService because the provider runtime reads
// BotService for turn context, and BotService depending on thread management would form a cycle.

/** A finished separate chat closes after this long without a turn. Main threads never close. */
const QUIET_BOT_CHAT_CLOSE_MS = 7 * 24 * 60 * 60 * 1000;
const ACTIVE_RUN_STATUSES = ["preparing", "queued", "starting", "running", "waiting"] as const;

const toBotError = (message: string, botId?: BotId) => (cause: unknown) =>
  new BotError({ message, cause, ...(botId === undefined ? {} : { botId }) });

const newId = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return yield* random.uuidV4();
});

const createThread = Effect.fn("botActions.createThread")(function* (input: {
  readonly projectId: BotCreateInput["projectId"];
  readonly title: string;
  readonly titleRenamed: boolean;
  readonly modelSelection: BotCreateInput["modelSelection"];
  readonly runtimeMode: BotCreateInput["runtimeMode"];
  readonly interactionMode: BotCreateInput["interactionMode"];
}) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const threadId = ThreadId.make(yield* newId);
  yield* threads
    .dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make(`bot-thread-create:${threadId}`),
      threadId,
      projectId: input.projectId,
      title: input.title,
      titleRenamed: input.titleRenamed,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      branch: null,
      worktreePath: null,
    })
    .pipe(Effect.mapError(toBotError("Could not create the bot's thread.")));
  return threadId;
});

/** A main thread never settles on its own, so the bot is always where you left it. */
const keepMainThreadOpen = Effect.fn("botActions.keepMainThreadOpen")(function* (
  threadId: ThreadId,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  yield* threads
    .dispatch({
      type: "thread.auto-settle.set",
      commandId: CommandId.make(`bot-keep-open:${threadId}:${yield* newId}`),
      threadId,
      enabled: false,
    })
    .pipe(Effect.mapError(toBotError("Could not keep the bot's thread open.")));
});

/** Creates the bot's main thread, then the bot. */
export const createBot = Effect.fn("botActions.createBot")(function* (input: BotCreateInput) {
  const bots = yield* BotService;
  const threadId = yield* createThread({ ...input, title: input.name, titleRenamed: true });
  yield* keepMainThreadOpen(threadId);
  return yield* bots.insert({
    name: input.name,
    icon: input.icon,
    projectId: input.projectId,
    mainThreadId: threadId,
  });
});

/** Renames the main thread along with the bot, so the two never disagree. */
const renameMainThread = Effect.fn("botActions.renameMainThread")(function* (bot: Bot) {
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

/**
 * Where a bot thread is after a move: there now, still working (it moves when its turn ends), or
 * kept where it is because it is archived, a side chat or a subagent.
 */
type BotThreadMove = "moved" | "already" | "afterTurn" | "stays";

/** Moves one of the bot's threads to the root folder of `projectId`, unless it is busy. */
const moveBotThread = Effect.fn("botActions.moveBotThread")(function* (
  threadId: ThreadId,
  projectId: ProjectId,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const records = yield* threads.getThreadRecords(
    threadId,
    ["runs", "runtimeRequests"],
    Orchestrator.UNFINISHED_WORK_RECORD_FILTER,
  );
  const { thread } = records;
  if (thread.projectId === projectId) return "already" satisfies BotThreadMove;
  if (
    thread.archivedAt !== null ||
    thread.lineage.sideChat ||
    thread.lineage.relationshipToParent === "subagent"
  )
    return "stays" satisfies BotThreadMove;
  if ((yield* threads.getWorkspaceMoveBlocker(records)) !== null)
    return "afterTurn" satisfies BotThreadMove;
  yield* threads.dispatch({
    type: "thread.workspace.move",
    commandId: CommandId.make(`bot-move:${threadId}:${yield* newId}`),
    threadId,
    projectId,
    worktreePath: null,
    expectedProjectId: thread.projectId,
    expectedWorktreePath: thread.worktreePath,
  });
  return "moved" satisfies BotThreadMove;
});

const moveError = (message: string, botId: BotId) => (cause: unknown) =>
  new BotError({
    message: userFacingDispatchErrorMessage(cause) ?? message,
    cause,
    botId,
  });

/** What a project change did to the bot's threads. */
export interface BotMoveResult {
  readonly moved: ReadonlyArray<ThreadId>;
  /** Still working; each moves when its current turn ends. */
  readonly afterTurn: ReadonlyArray<ThreadId>;
  /** Archived, side chats or threads that failed to move; they keep their project. */
  readonly stayed: ReadonlyArray<ThreadId>;
}

/**
 * Saves the bot's name, icon, project or settings. A new name renames its main thread; a new
 * project moves its main thread and open chats there, each busy one once its turn ends.
 */
export const updateBot = Effect.fn("botActions.updateBot")(function* (input: BotUpdateInput) {
  const bots = yield* BotService;
  const before = yield* bots.get(input.id);
  const projectId =
    input.projectId !== undefined && input.projectId !== before.projectId
      ? input.projectId
      : undefined;
  const moves: Record<keyof BotMoveResult, ThreadId[]> = { moved: [], afterTurn: [], stayed: [] };
  const note = (threadId: ThreadId, move: BotThreadMove) => {
    if (move === "moved") moves.moved.push(threadId);
    else if (move === "afterTurn") moves.afterTurn.push(threadId);
    else if (move === "stays") moves.stayed.push(threadId);
  };
  if (projectId !== undefined) {
    const projects = yield* ProjectService.ProjectService;
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(toBotError("Could not read the project.", before.id)));
    if (Option.isNone(project) || project.value.archivedAt != null)
      return yield* new BotError({
        message: "That project doesn't exist or is archived.",
        botId: before.id,
      });
    // The main thread goes first: if it can't move, the bot keeps its project.
    note(
      before.mainThreadId,
      yield* moveBotThread(before.mainThreadId, projectId).pipe(
        Effect.mapError(moveError("Could not move the bot's main thread.", before.id)),
      ),
    );
  }
  const bot = yield* bots.update(input);
  if (bot.name !== before.name) yield* renameMainThread(bot);
  if (projectId !== undefined) {
    for (const chat of bot.chats) {
      if (chat.threadId === bot.mainThreadId) continue;
      const move = yield* moveBotThread(chat.threadId, projectId).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("could not move a bot chat", { botId: bot.id, cause }).pipe(
            Effect.as<BotThreadMove>("stays"),
          ),
        ),
      );
      note(chat.threadId, move);
    }
  }
  return { bot, moves: moves as BotMoveResult };
});

/**
 * A bot thread that was busy when its bot changed project moves once it is free. Called after
 * each of its turns ends, and from the daily sweep in case the server restarted in between.
 */
const followBotProject = Effect.fn("botActions.followBotProject")(
  function* (bot: Bot, threadId: ThreadId) {
    const move = yield* moveBotThread(threadId, bot.projectId).pipe(
      // The run's end can reach this before its records settle; ask again shortly.
      Effect.filterOrFail(
        (result) => result !== "afterTurn",
        () => "busy" as const,
      ),
      Effect.retry({ times: 3, schedule: Schedule.spaced(Duration.seconds(2)) }),
      Effect.catchIf(
        (cause) => cause === "busy",
        () => Effect.succeed<BotThreadMove>("afterTurn"),
      ),
    );
    if (move === "moved")
      yield* Effect.logInfo("moved a bot thread to its project", { botId: bot.id, threadId });
  },
  (effect, bot, threadId) =>
    effect.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("could not move a bot thread to its project", {
          botId: bot.id,
          threadId,
          cause,
        }),
      ),
    ),
);

/** The model and modes the bot's main thread runs on now, for a thread it starts. */
const mainThreadSettings = Effect.fn("botActions.mainThreadSettings")(function* (bot: Bot) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const { thread } = yield* threads
    .getThreadRecords(bot.mainThreadId, [])
    .pipe(Effect.mapError(toBotError("Could not read the bot's main thread.", bot.id)));
  return {
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
  };
});

/** Starts a separate chat: a thread that shares the bot's memory, apart from its main thread. */
export const newBotChat = Effect.fn("botActions.newBotChat")(function* (id: BotId) {
  const bots = yield* BotService;
  const bot = yield* bots.get(id);
  const threadId = yield* createThread({
    projectId: bot.projectId,
    title: `${bot.name} chat`,
    titleRenamed: false,
    ...(yield* mainThreadSettings(bot)),
  });
  return { bot: yield* bots.addChat(id, threadId), threadId };
});

/** Starts a fresh main thread. The old one stays in history as one of the bot's chats. */
export const newBotMainThread = Effect.fn("botActions.newBotMainThread")(function* (id: BotId) {
  const bots = yield* BotService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bot = yield* bots.get(id);
  const threadId = yield* createThread({
    projectId: bot.projectId,
    title: bot.name,
    titleRenamed: true,
    ...(yield* mainThreadSettings(bot)),
  });
  yield* keepMainThreadOpen(threadId);
  const next = yield* bots.replaceMainThread(id, threadId);
  yield* threads
    .dispatch({
      type: "thread.settle",
      commandId: CommandId.make(`bot-old-main-settle:${bot.mainThreadId}:${yield* newId}`),
      threadId: bot.mainThreadId,
    })
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not settle the bot's old main thread.", { cause }),
      ),
    );
  return next;
});

/** The Compact button: queues `/compact` on the bot's main thread now. */
export const compactBotNow = Effect.fn("botActions.compactBotNow")(function* (id: BotId) {
  const bots = yield* BotService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bot = yield* bots.get(id);
  const key = yield* newId;
  yield* threads
    .sendToThread({
      projectId: bot.projectId,
      commandId: CommandId.make(`bot-compact:${bot.id}:${key}`),
      messageId: MessageId.make(`bot-compact:${bot.id}:${key}`),
      threadId: bot.mainThreadId,
      text: IDLE_COMPACTION_TEXT,
      attachments: [],
      mode: "queue",
      createdBy: "user",
      creationSource: "web",
    })
    .pipe(Effect.mapError(toBotError("Could not compact the bot's thread.", bot.id)));
  return bot;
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

const isBotChatThread = (bot: Bot, threadId: ThreadId) =>
  bot.mainThreadId === threadId || bot.chats.some((chat) => chat.threadId === threadId);

/**
 * After each finished turn of a bot's main thread or separate chat, notes its title and last
 * reply, which the bot's other chats read as their recent-chats note.
 */
export const runChatActivity = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const bots = yield* BotService;

  const record = Effect.fn("botActions.recordChatActivity")(
    function* (threadId: ThreadId) {
      const { bots: all } = yield* bots.list();
      if (!all.some((bot) => isBotChatThread(bot, threadId))) return;
      const { thread, messages } = yield* orchestrator.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["assistant"],
        recentMessageLimit: 1,
      });
      const reply = messages.findLast((message) => !message.streaming);
      yield* bots.recordChatActivity({
        threadId,
        title: thread.title,
        lastReply: reply?.text ?? null,
        at: DateTime.toEpochMillis(yield* DateTime.now),
      });
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("bot chat activity skipped", { threadId, cause }),
        ),
      ),
  );

  /** The bot whose main thread or open chat this is, when one's project changed under it. */
  const follow = Effect.fn("botActions.followAfterTurn")(
    function* (threadId: ThreadId) {
      const { bots: all } = yield* bots.list();
      const bot = all.find((candidate) => isBotChatThread(candidate, threadId));
      if (bot !== undefined) yield* followBotProject(bot, threadId);
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("bot project follow skipped", { threadId, cause }),
        ),
      ),
  );

  yield* Stream.runForEach(orchestrator.streamReactorEvents("lifecycle"), (event) => {
    if (event.type !== "run.updated") return Effect.void;
    const status = event.payload.status;
    if ((ACTIVE_RUN_STATUSES as ReadonlyArray<string>).includes(status)) return Effect.void;
    // Its retries wait a few seconds, so it runs beside the stream instead of holding it up.
    return Effect.andThen(
      status === "completed" ? record(event.threadId) : Effect.void,
      Effect.forkChild(follow(event.threadId)),
    );
  });
});

/** True when the thread has nothing running, waiting or asking, so closing it loses nothing. */
const threadIsIdle = Effect.fn("botActions.threadIsIdle")(function* (
  thread: OrchestrationV2AppThread,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const { runs, runtimeRequests } = yield* orchestrator.getThreadRecords(
    thread.id,
    ["runs", "runtimeRequests"],
    { runStatuses: ACTIVE_RUN_STATUSES },
  );
  return runs.length === 0 && !runtimeRequests.some((request) => request.status === "pending");
});

/**
 * At start and then daily: closes (settles) a bot's finished separate chats once they have been
 * quiet for a week, and keeps every main thread from settling on its own.
 */
export const runChatSweep = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const bots = yield* BotService;
  const threads = yield* ThreadManagementService.ThreadManagementService;

  const sweepChat = Effect.fn("botActions.sweepChat")(
    function* (bot: Bot, threadId: ThreadId) {
      const { thread } = yield* orchestrator.getThreadRecords(threadId, []);
      if (
        thread.archivedAt !== null ||
        thread.settledAt !== null ||
        thread.settledOverride === "settled" ||
        thread.pinnedAt != null
      )
        return;
      const now = yield* DateTime.now;
      const activity = Math.max(
        DateTime.toEpochMillis(thread.createdAt),
        DateTime.toEpochMillis(thread.updatedAt),
      );
      if (DateTime.toEpochMillis(now) - activity < QUIET_BOT_CHAT_CLOSE_MS) return;
      if (!(yield* threadIsIdle(thread))) return;
      yield* threads.dispatch({
        type: "thread.auto-settle",
        commandId: CommandId.make(`bot-chat-close:${threadId}:${yield* newId}`),
        threadId,
        snapshotAt: now,
      });
      yield* Effect.logInfo("closed a quiet bot chat", { botId: bot.id, threadId });
    },
    (effect, _bot, threadId) =>
      effect.pipe(
        Effect.catch((cause) => Effect.logWarning("bot chat sweep skipped", { threadId, cause })),
      ),
  );

  const keepOpen = Effect.fn("botActions.keepOpen")(
    function* (bot: Bot) {
      const { thread } = yield* orchestrator.getThreadRecords(bot.mainThreadId, []);
      if (thread.autoSettleDisabledAt == null) yield* keepMainThreadOpen(bot.mainThreadId);
    },
    (effect, bot) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("could not keep a bot's main thread open", { botId: bot.id, cause }),
        ),
      ),
  );

  const sweep = Effect.gen(function* () {
    const { bots: all } = yield* bots.list();
    for (const bot of all) {
      yield* keepOpen(bot);
      yield* followBotProject(bot, bot.mainThreadId);
      for (const chat of bot.chats) {
        if (chat.threadId !== bot.mainThreadId) yield* followBotProject(bot, chat.threadId);
        yield* sweepChat(bot, chat.threadId);
      }
    }
  }).pipe(Effect.catch((cause) => Effect.logWarning("bot chat sweep failed", { cause })));

  yield* sweep.pipe(
    Effect.delay(Duration.seconds(30)),
    Effect.repeat(Schedule.spaced(Duration.hours(24))),
  );
});
