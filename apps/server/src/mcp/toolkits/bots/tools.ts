import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotFolderId, BotMemoryFile, BotId, BotName, BotTopicName } from "@t3tools/contracts/bot";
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
  folderId: Schema.NullOr(BotFolderId),
  /** True for the bot this thread belongs to. */
  you: Schema.Boolean,
});

const BotFolderSummary = Schema.Struct({ id: BotFolderId, name: Schema.String });

const OptionalFolderId = Schema.optionalKey(
  BotFolderId.annotate({ description: "Omit for the bot's own folder." }),
);

const BotListTool = Tool.make("bot_list", {
  ...shared,
  description:
    "List the bots on this machine and their folders: each bot is a long-lived orchestrator thread with its own memory, in at most one folder. `you` marks the bot this thread is, or is crew of.",
  success: Schema.Struct({
    bots: Schema.Array(BotSummary),
    folders: Schema.Array(BotFolderSummary),
  }),
})
  .annotate(Tool.Title, "List bots")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BotMemoryReadTool = Tool.make("bot_memory_read", {
  ...shared,
  description:
    "Read a bot's memory: MEMORY.md (what the bot keeps for itself, whole), crew memory (what every thread it spawns follows), the list of its topic files (memory/<topic>.md, the details MEMORY.md points to; `archive` holds retired lines), its folder's memory (what every bot in the folder follows), and shared memory (what every bot and its crew follow). Pass `topic` to read one topic file, or `folderId` to read another folder's memory.",
  parameters: Schema.Struct({
    botId: OptionalBotId,
    topic: Schema.optionalKey(BotTopicName.annotate({ description: "A topic file to read." })),
    folderId: OptionalFolderId,
  }),
  success: Schema.Struct({
    id: BotId,
    name: Schema.String,
    memory: Schema.String,
    crewMemory: Schema.String,
    sharedMemory: Schema.String,
    folder: Schema.NullOr(
      Schema.Struct({ id: BotFolderId, name: Schema.String, memory: Schema.String }),
    ),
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
    "Change a bot's memory, crew memory or one of its topic files, yours or another bot's, a folder's memory every bot in it loads, or the shared memory every bot loads. `append` adds lines at the end, `replace` swaps the exact text in `find` (it must occur once) for `text`, `set` replaces the whole file (an empty topic file is deleted). MEMORY.md is one dated line per fact, newest first; details go in a topic file with a pointer line in MEMORY.md. A rule for every bot, bots made later included, goes in `shared` once; a rule for a group of bots goes in their `folder`; a rule for one bot goes in its own `memory`. Never copy a rule into each bot's memory.",
  parameters: Schema.Struct({
    botId: OptionalBotId,
    file: BotMemoryFile.annotate({
      description:
        "`memory` is the bot's MEMORY.md; `crew` is what its spawned threads follow; `topic` is memory/<topic>.md, named in `topic`; `folder` is what every bot in the bot's folder (or `folderId`) follows; `shared` is what every bot and its crew follow (`botId` is ignored).",
    }),
    topic: Schema.optionalKey(
      BotTopicName.annotate({
        description: 'With `file: "topic"`: lowercase words joined by "-", like `release-steps`.',
      }),
    ),
    folderId: OptionalFolderId,
    op: Schema.Literals(["append", "replace", "set"]),
    text: Schema.String,
    find: Schema.optionalKey(Schema.String.annotate({ description: "With `replace` only." })),
  }),
  success: Schema.Struct({
    /** Absent for `shared` and `folder`, which belong to no one bot. */
    id: Schema.optionalKey(BotId),
    folderId: Schema.optionalKey(BotFolderId),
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
    "Rename a bot, change its color, move it to another project, or put it in or take it out of a folder, when your owner asks. Moving it moves its main thread and open chats to that project's folder; a thread that is working moves when its turn ends. Omit `botId` to change your own bot.",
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
    folderId: Schema.optionalKey(
      Schema.NullOr(BotFolderId).annotate({
        description: "The folder to put the bot in; null takes it out. See `bot_list`.",
      }),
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

const BotFolderTool = Tool.make("bot_folder", {
  ...shared,
  description:
    "Create, rename or delete a bot folder, when your owner asks. Every bot in a folder loads its memory; put bots in one with `bot_update`. Deleting a folder deletes its memory for good and moves its bots out of it.",
  parameters: Schema.Struct({
    action: Schema.Literals(["create", "rename", "delete"]),
    folderId: Schema.optionalKey(
      BotFolderId.annotate({ description: "With `rename` and `delete`." }),
    ),
    name: Schema.optionalKey(BotName.annotate({ description: "With `create` and `rename`." })),
  }),
  success: Schema.Struct({ folder: BotFolderSummary, deleted: Schema.Boolean }),
})
  .annotate(Tool.Title, "Manage a bot folder")
  .annotate(Tool.Destructive, true);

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
  BotFolderTool,
  BotMemoryReadTool,
  BotMemoryEditTool,
  BotSendTool,
);
