import { BOT_COLORS, type BotId, type BotMemoryEditor } from "@t3tools/contracts/bot";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as BotActions from "../../../botActions.ts";
import * as Bots from "../../../bots.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BotToolkit } from "./tools.ts";

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = (error: { readonly message: string }) => failure(error.message);

const linkedCallers = { refused: "use this machine's bots" } as const;

/** The bot the calling thread is, or is crew of. */
const callerBot = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) return undefined;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bots = yield* Bots.BotService;
  const { thread } = yield* threads
    .getThreadRecords(scope.thread.threadId, [])
    .pipe(Effect.mapError(() => failure("Could not read the calling thread.")));
  return yield* bots.ownerOf(thread).pipe(Effect.mapError(toFailure));
});

const resolveBot = Effect.fn("BotTools.resolveBot")(function* (botId: BotId | undefined) {
  const bots = yield* Bots.BotService;
  if (botId !== undefined) return yield* bots.get(botId).pipe(Effect.mapError(toFailure));
  const own = yield* callerBot;
  if (own === undefined)
    return yield* failure("This thread is not a bot or its crew. Pass `botId`; see `bot_list`.");
  return own.bot;
});

/** A color for a new bot, the same one each time for the same name. */
const colorFor = (name: string) => {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return BOT_COLORS[hash % BOT_COLORS.length] ?? BOT_COLORS[0];
};

export const layer = McpToolAccess.toLayer(BotToolkit, {
  bot_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const { bots: all } = yield* bots.list().pipe(Effect.mapError(toFailure));
      const own = yield* callerBot;
      return {
        bots: all.map((bot) => ({
          id: bot.id,
          name: bot.name,
          projectId: bot.projectId,
          mainThreadId: bot.mainThreadId,
          you: own?.bot.id === bot.id,
        })),
      };
    }),
  ),
  bot_create: McpToolAccess.startsThreads(
    () => ({}),
    ({ name, projectId, color }, modes) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        if (scope.thread === undefined)
          return yield* failure("Create a bot from a thread, or with New bot in the app.");
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const { thread } = yield* threads
          .getThreadRecords(scope.thread.threadId, [])
          .pipe(Effect.mapError(() => failure("Could not read the calling thread.")));
        const bot = yield* BotActions.createBot({
          name,
          icon: { kind: "color", color: color ?? colorFor(name) },
          projectId: projectId ?? thread.projectId,
          modelSelection: thread.modelSelection,
          runtimeMode: modes.runtimeMode,
          interactionMode: "default",
        }).pipe(Effect.mapError(toFailure));
        return {
          bot: {
            id: bot.id,
            name: bot.name,
            projectId: bot.projectId,
            mainThreadId: bot.mainThreadId,
            you: false,
          },
        };
      }),
    linkedCallers,
  ),
  bot_update: McpToolAccess.writes(
    ({ botId, name, color, projectId }) =>
      Effect.gen(function* () {
        const target = yield* resolveBot(botId);
        const own = yield* callerBot;
        if (name === undefined && color === undefined && projectId === undefined)
          return yield* failure("Pass `name`, `color` or `projectId`.");
        const { bot, moves } = yield* BotActions.updateBot({
          id: target.id,
          ...(name === undefined ? {} : { name }),
          ...(color === undefined ? {} : { icon: { kind: "color" as const, color } }),
          ...(projectId === undefined ? {} : { projectId }),
        }).pipe(Effect.mapError(toFailure));
        return {
          bot: {
            id: bot.id,
            name: bot.name,
            projectId: bot.projectId,
            mainThreadId: bot.mainThreadId,
            you: own?.bot.id === bot.id,
          },
          moved: moves.moved,
          movesAfterTurn: moves.afterTurn,
          stayed: moves.stayed,
        };
      }),
    { linkedCallers },
  ),
  bot_delete: McpToolAccess.writes(
    ({ botId }) =>
      Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const bot = yield* bots.get(botId).pipe(Effect.mapError(toFailure));
        yield* bots.delete(bot.id).pipe(Effect.mapError(toFailure));
        return { id: bot.id, name: bot.name };
      }),
    { linkedCallers },
  ),
  bot_memory_read: McpToolAccess.reads(({ botId, topic }) =>
    Effect.gen(function* () {
      const bot = yield* resolveBot(botId);
      const bots = yield* Bots.BotService;
      const shared = yield* bots.sharedMemory().pipe(Effect.mapError(toFailure));
      const file =
        topic === undefined ? undefined : bot.topics.find((candidate) => candidate.name === topic);
      if (topic !== undefined && file === undefined)
        return yield* failure(`${bot.name} has no topic file named ${topic}.`);
      return {
        id: bot.id,
        name: bot.name,
        memory: bot.memory,
        crewMemory: bot.crewMemory,
        sharedMemory: shared.text,
        topics: bot.topics.map((entry) => ({
          name: entry.name,
          lines: entry.text.split("\n").filter((line) => line.trim() !== "").length,
        })),
        ...(file === undefined ? {} : { topic: { name: file.name, text: file.text } }),
      };
    }),
  ),
  bot_memory_edit: McpToolAccess.writes(
    ({ botId, file, topic, op, text, find }) =>
      Effect.gen(function* () {
        const own = yield* callerBot;
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const bots = yield* Bots.BotService;
        if (op === "replace" && find === undefined)
          return yield* failure("`replace` needs `find`.");
        if (file === "topic" && topic === undefined)
          return yield* failure('`file: "topic"` needs `topic`.');
        const operation: Bots.BotMemoryOperation =
          op === "replace" ? { op, find: find ?? "", text } : { op, text };
        const editor: BotMemoryEditor =
          scope.thread === undefined
            ? { kind: "user" }
            : {
                kind: "agent",
                threadId: scope.thread.threadId,
                ...(own === undefined ? {} : { botId: own.bot.id }),
              };
        if (file === "shared") {
          const shared = yield* bots
            .editSharedMemory({ operation, editor })
            .pipe(Effect.mapError(toFailure));
          return { file, length: shared.text.length };
        }
        const target = yield* resolveBot(botId);
        const bot = yield* bots
          .editMemory({ id: target.id, file, topic, operation, editor })
          .pipe(Effect.mapError(toFailure));
        const after =
          file === "memory"
            ? bot.memory
            : file === "crew"
              ? bot.crewMemory
              : (bot.topics.find((candidate) => candidate.name === topic)?.text ?? "");
        return { id: bot.id, name: bot.name, file, length: after.length };
      }),
    { linkedCallers },
  ),
  bot_send: McpToolAccess.writes(
    ({ botId, message }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const bots = yield* Bots.BotService;
        const bot = yield* bots.get(botId).pipe(Effect.mapError(toFailure));
        if (scope.thread?.threadId === bot.mainThreadId)
          return yield* failure("That is this thread. Do the work here instead.");
        if (message.trim() === "") return yield* failure("`message` is empty.");
        const delivery = yield* BotActions.sendToBot(bot, {
          text: message,
          senderThreadId: scope.thread?.threadId,
        }).pipe(Effect.mapError(toFailure));
        return { id: bot.id, mainThreadId: bot.mainThreadId, delivery };
      }),
    { linkedCallers },
  ),
});
