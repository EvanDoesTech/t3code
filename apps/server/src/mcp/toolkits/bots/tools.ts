import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotId, BotMemoryFile, BotName, BotTopicName } from "@t3tools/contracts/bot";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Bots from "../../../bots.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    Bots.BotService,
    SecureRandom.SecureRandom,
  ],
};

const OptionalBotId = Schema.optionalKey(
  BotId.annotate({ description: "Omit for your own bot, when this thread is a bot or its crew." }),
);

const BotSummary = Schema.Struct({
  id: BotId,
  name: Schema.String,
  projectId: ProjectId,
  mainThreadId: ThreadId,
  /** True for the bot this thread belongs to. */
  you: Schema.Boolean,
});

const BotListTool = Tool.make("bot_list", {
  ...shared,
  description:
    "List the bots on this machine: each is a long-lived orchestrator thread with its own memory. `you` marks the bot this thread is, or is crew of.",
  success: Schema.Struct({ bots: Schema.Array(BotSummary) }),
})
  .annotate(Tool.Title, "List bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotMemoryReadTool = Tool.make("bot_memory_read", {
  ...shared,
  description:
    "Read a bot's memory: MEMORY.md (what the bot keeps for itself, whole), crew memory (what every thread it spawns follows), the list of its topic files (memory/<topic>.md, the details MEMORY.md points to; `archive` holds retired lines), and shared memory (what every bot and its crew follow). Pass `topic` to read one topic file.",
  parameters: Schema.Struct({
    botId: OptionalBotId,
    topic: Schema.optionalKey(BotTopicName.annotate({ description: "A topic file to read." })),
  }),
  success: Schema.Struct({
    id: BotId,
    name: Schema.String,
    memory: Schema.String,
    crewMemory: Schema.String,
    sharedMemory: Schema.String,
    topics: Schema.Array(Schema.Struct({ name: Schema.String, lines: Schema.Int })),
    topic: Schema.optionalKey(Schema.Struct({ name: Schema.String, text: Schema.String })),
  }),
})
  .annotate(Tool.Title, "Read bot memory")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotMemoryEditTool = Tool.make("bot_memory_edit", {
  ...shared,
  description:
    "Change a bot's memory, crew memory or one of its topic files, yours or another bot's, or the shared memory every bot loads. `append` adds lines at the end, `replace` swaps the exact text in `find` (it must occur once) for `text`, `set` replaces the whole file (an empty topic file is deleted). MEMORY.md is one dated line per fact, newest first; details go in a topic file with a pointer line in MEMORY.md. A rule for every bot, bots made later included, goes in `shared` once, not in each bot's memory.",
  parameters: Schema.Struct({
    botId: OptionalBotId,
    file: BotMemoryFile.annotate({
      description:
        "`memory` is the bot's MEMORY.md; `crew` is what its spawned threads follow; `topic` is memory/<topic>.md, named in `topic`; `shared` is what every bot and its crew follow (`botId` is ignored).",
    }),
    topic: Schema.optionalKey(
      BotTopicName.annotate({
        description: 'With `file: "topic"`: lowercase words joined by "-", like `release-steps`.',
      }),
    ),
    op: Schema.Literals(["append", "replace", "set"]),
    text: Schema.String,
    find: Schema.optionalKey(Schema.String.annotate({ description: "With `replace` only." })),
  }),
  success: Schema.Struct({
    /** Absent for `shared`, which belongs to no one bot. */
    id: Schema.optionalKey(BotId),
    name: Schema.optionalKey(Schema.String),
    file: BotMemoryFile,
    length: Schema.Int,
  }),
})
  .annotate(Tool.Title, "Edit bot memory")
  .annotate(Tool.Destructive, false);

const BotSendTool = Tool.make("bot_send", {
  ...shared,
  description:
    "Send a message to another bot's main thread, for work or a memory change you want that bot to make itself. It arrives marked as from this thread.",
  parameters: Schema.Struct({ botId: BotId, message: Schema.String }),
  success: Schema.Struct({ id: BotId, mainThreadId: ThreadId, delivery: Schema.String }),
})
  .annotate(Tool.Title, "Message a bot")
  .annotate(Tool.Destructive, false);

const BotCreateTool = Tool.make("bot_create", {
  ...shared,
  description:
    "Create a bot when your owner asks for one: a long-lived main thread in a project, with its own memory. It starts in this thread's project and with this thread's model and runtime mode unless you pass `projectId`. Fill its memory afterwards with `bot_memory_edit`.",
  parameters: Schema.Struct({
    name: BotName,
    projectId: Schema.optionalKey(
      ProjectId.annotate({ description: "Omit to use this thread's project." }),
    ),
    color: Schema.optionalKey(
      Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)).annotate({
        description: "Avatar color as #rrggbb. Omit for one picked from the name.",
      }),
    ),
  }),
  success: Schema.Struct({ bot: BotSummary }),
})
  .annotate(Tool.Title, "Create a bot")
  .annotate(Tool.Destructive, false);

const BotUpdateTool = Tool.make("bot_update", {
  ...shared,
  dependencies: [...shared.dependencies, ProjectService.ProjectService],
  description:
    "Rename a bot, change its color or move it to another project, when your owner asks. Moving it moves its main thread and open chats to that project's folder; a thread that is working moves when its turn ends. Omit `botId` to change your own bot.",
  parameters: Schema.Struct({
    botId: Schema.optionalKey(BotId.annotate({ description: "Omit for your own bot." })),
    name: Schema.optionalKey(BotName),
    color: Schema.optionalKey(
      Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)).annotate({
        description: "Avatar color as #rrggbb. Replaces an uploaded image.",
      }),
    ),
    projectId: Schema.optionalKey(
      ProjectId.annotate({ description: "The project to move the bot to; see `t3_project_list`." }),
    ),
  }),
  success: Schema.Struct({
    bot: BotSummary,
    moved: Schema.Array(ThreadId),
    movesAfterTurn: Schema.Array(ThreadId),
    stayed: Schema.Array(ThreadId),
  }),
})
  .annotate(Tool.Title, "Update a bot")
  .annotate(Tool.Destructive, false);

const BotDeleteTool = Tool.make("bot_delete", {
  ...shared,
  description:
    "Delete a bot, only when your owner asks for that bot by name. Its memory, topic files and history are deleted for good; its threads stay as regular threads.",
  parameters: Schema.Struct({ botId: BotId }),
  success: Schema.Struct({ id: BotId, name: Schema.String }),
})
  .annotate(Tool.Title, "Delete a bot")
  .annotate(Tool.Destructive, true);

export const BotToolkit = Toolkit.make(
  BotListTool,
  BotCreateTool,
  BotUpdateTool,
  BotDeleteTool,
  BotMemoryReadTool,
  BotMemoryEditTool,
  BotSendTool,
);
