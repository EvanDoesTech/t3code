import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

// A bot is a long-lived orchestrator thread with its own memory. The threads it spawns (its crew)
// share a second memory. A bot may sit in one folder, whose memory every bot in it loads. Bots live
// on the machine that runs them, so nothing here crosses links.

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

export const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));
export type BotName = typeof BotName.Type;

export const BotFolderId = TrimmedNonEmptyString.pipe(Schema.brand("BotFolderId"));
export type BotFolderId = typeof BotFolderId.Type;

/** A 96px image is about 10 KB as a data URL; the cap leaves room without bloating the list. */
const BOT_ICON_MAX_DATA_URL_LENGTH = 150_000;

/** Bot colors offered when no image is uploaded. */
export const BOT_COLORS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#64748b",
] as const;

export const BotIcon = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("color"),
    color: Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/)),
  }),
  Schema.Struct({
    kind: Schema.Literal("image"),
    dataUrl: Schema.String.check(
      Schema.isPattern(/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/),
      Schema.isMaxLength(BOT_ICON_MAX_DATA_URL_LENGTH),
    ),
  }),
]);
export type BotIcon = typeof BotIcon.Type;

/**
 * `memory` is the bot's MEMORY.md, `crew` what every thread it spawns follows, and `topic` one of
 * its topic files (memory/<topic>.md), which hold the details MEMORY.md points to. `folder` is the
 * memory of the bot's folder, which every bot in it loads but not their crews. `shared` is the one
 * memory every bot and its crew load, on this machine.
 */
export const BotMemoryFile = Schema.Literals(["memory", "crew", "topic", "folder", "shared"]);
export type BotMemoryFile = typeof BotMemoryFile.Type;

/** Every turn of the bot or its crew carries this text, so it stays well under a context window. */
export const BOT_MEMORY_MAX_LENGTH = 32_000;
export const BotMemoryText = Schema.String.check(Schema.isMaxLength(BOT_MEMORY_MAX_LENGTH));

/** Lines of MEMORY.md a turn loads; the rest stays stored for the bot to read. */
export const BOT_MEMORY_INDEX_LINE_CAP = 200;

/** Topic file names: lowercase words joined by "-", as in memory/release-steps.md. */
export const BOT_TOPIC_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const BotTopicName = Schema.String.check(Schema.isPattern(BOT_TOPIC_NAME_PATTERN));
export type BotTopicName = typeof BotTopicName.Type;

/** The topic file tidy-up moves retired MEMORY.md lines to. */
export const BOT_MEMORY_ARCHIVE_TOPIC = "archive";

export const BotTopic = Schema.Struct({
  name: BotTopicName,
  text: Schema.String,
  updatedAt: IsoDateTime,
});
export type BotTopic = typeof BotTopic.Type;

/** A separate chat of the bot: it shares the bot's memory, apart from its main thread. */
export const BotChat = Schema.Struct({
  threadId: ThreadId,
  createdAt: IsoDateTime,
});
export type BotChat = typeof BotChat.Type;

const BOT_TIDY_UP_EVERY = ["night", "week"] as const;
export const BotTidyUpEvery = Schema.Literals(BOT_TIDY_UP_EVERY);
export type BotTidyUpEvery = typeof BotTidyUpEvery.Type;
export const BOT_TIDY_UP_DEFAULT_AT = "03:00";
const BOT_TIDY_UP_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** When the bot tidies its memory: on by default, each night at 3:00 AM local time. */
export const BotTidyUpSetting = Schema.Struct({
  on: Schema.Boolean,
  every: BotTidyUpEvery,
  /** Local start time, "HH:MM". */
  at: Schema.String.check(Schema.isPattern(BOT_TIDY_UP_TIME_PATTERN)),
});
export type BotTidyUpSetting = typeof BotTidyUpSetting.Type;

/** What one tidy-up changed. */
export const BotTidyUpSummary = Schema.Struct({
  at: IsoDateTime,
  tookMs: Schema.Number,
  chats: Schema.Number,
  /** Facts it added from the owner's chats. */
  learned: Schema.Array(Schema.String),
  /** Facts a newer line replaced, moved to the archive marked so. */
  replaced: Schema.Array(Schema.String),
  filed: Schema.Array(Schema.Struct({ topic: Schema.String, count: Schema.Number })),
  /** Old lines moved to the archive. */
  moved: Schema.Number,
  /** Repeats merged into one line. */
  merged: Schema.Number,
  undone: Schema.Boolean,
  /** Undo is offered while memory is as the tidy-up left it. */
  undoable: Schema.Boolean,
});
export type BotTidyUpSummary = typeof BotTidyUpSummary.Type;

export const BotTidyUpStatus = Schema.Struct({
  setting: BotTidyUpSetting,
  /** The last tidy-up that changed something. */
  last: Schema.NullOr(BotTidyUpSummary),
  running: Schema.Boolean,
  /** Why it turned itself off after failing too often, when it did. */
  turnedOff: Schema.NullOr(Schema.String),
  /** The last run's failure, when it failed. */
  error: Schema.NullOr(Schema.String),
  /** When a run last finished, whether or not it changed anything. */
  lastRunAt: Schema.NullOr(IsoDateTime),
});
export type BotTidyUpStatus = typeof BotTidyUpStatus.Type;

/** A group of bots in the sidebar, with a memory every bot in it loads. Folders do not nest. */
export const BotFolder = Schema.Struct({
  id: BotFolderId,
  name: TrimmedNonEmptyString,
  memory: Schema.String,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BotFolder = typeof BotFolder.Type;

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString,
  icon: BotIcon,
  projectId: ProjectId,
  folderId: Schema.NullOr(BotFolderId),
  /** The bot's one orchestrator thread. Its delegated children are the bot's crew. */
  mainThreadId: ThreadId,
  memory: Schema.String,
  crewMemory: Schema.String,
  /** memory/<topic>.md files, the archive among them. */
  topics: Schema.Array(BotTopic),
  /** Its separate chats, newest first; a former main thread stays as one. */
  chats: Schema.Array(BotChat),
  tidyUp: BotTidyUpStatus,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Bot = typeof Bot.Type;

export const BotMemoryEditor = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("user") }),
  Schema.Struct({
    kind: Schema.Literal("agent"),
    threadId: ThreadId,
    /** The bot whose main thread or crew made the edit, when one did. */
    botId: Schema.optional(BotId),
  }),
  /** The bot's nightly tidy-up. */
  Schema.Struct({ kind: Schema.Literal("tidyUp") }),
]);
export type BotMemoryEditor = typeof BotMemoryEditor.Type;

export const BotMemoryEdit = Schema.Struct({
  id: TrimmedNonEmptyString,
  /** Absent for shared and folder memory, which belong to no one bot. */
  botId: Schema.optional(BotId),
  /** The folder, when `file` is `folder`. */
  folderId: Schema.optional(BotFolderId),
  file: BotMemoryFile,
  /** The topic file, when `file` is `topic`. */
  topic: Schema.optional(BotTopicName),
  editor: BotMemoryEditor,
  before: Schema.String,
  after: Schema.String,
  createdAt: IsoDateTime,
});
export type BotMemoryEdit = typeof BotMemoryEdit.Type;

export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;

/** Every bot loads it, so it comes once with the list instead of on each bot. */
export const BotSharedMemory = Schema.Struct({
  text: Schema.String,
  updatedAt: Schema.NullOr(IsoDateTime),
});
export type BotSharedMemory = typeof BotSharedMemory.Type;

export const BotListResult = Schema.Struct({
  bots: Schema.Array(Bot),
  folders: Schema.Array(BotFolder),
  shared: BotSharedMemory,
});
export type BotListResult = typeof BotListResult.Type;

export const BotCreateInput = Schema.Struct({
  name: BotName,
  icon: BotIcon,
  projectId: ProjectId,
  /** The main thread's starting model and modes; the thread can change them later. */
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
});
export type BotCreateInput = typeof BotCreateInput.Type;

export const BotUpdateInput = Schema.Struct({
  id: BotId,
  name: Schema.optionalKey(BotName),
  icon: Schema.optionalKey(BotIcon),
  /** Moves the bot, its main thread and its open chats to this project. */
  projectId: Schema.optionalKey(ProjectId),
  /** Puts the bot in this folder; null takes it out of its folder. */
  folderId: Schema.optionalKey(Schema.NullOr(BotFolderId)),
  tidyUp: Schema.optionalKey(
    Schema.Struct({
      on: Schema.optionalKey(Schema.Boolean),
      every: Schema.optionalKey(BotTidyUpEvery),
      at: Schema.optionalKey(Schema.String.check(Schema.isPattern(BOT_TIDY_UP_TIME_PATTERN))),
    }),
  ),
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotSetMemoryInput = Schema.Struct({
  /** With `file: "shared"` or `"folder"`, the bot whose page saved it; the edit reaches every bot that loads it. */
  id: BotId,
  file: BotMemoryFile,
  /** The topic file, when `file` is `topic`; saving empty text deletes it. */
  topic: Schema.optionalKey(BotTopicName),
  text: BotMemoryText,
});
export type BotSetMemoryInput = typeof BotSetMemoryInput.Type;

export const BotIdInput = Schema.Struct({ id: BotId });
export type BotIdInput = typeof BotIdInput.Type;

export const BotResult = Schema.Struct({ bot: Bot });
export type BotResult = typeof BotResult.Type;

export const BotNewChatResult = Schema.Struct({ bot: Bot, threadId: ThreadId });
export type BotNewChatResult = typeof BotNewChatResult.Type;

export const BotDeleteResult = Schema.Struct({ id: BotId });
export type BotDeleteResult = typeof BotDeleteResult.Type;

export const BotHistoryResult = Schema.Struct({ edits: Schema.Array(BotMemoryEdit) });
export type BotHistoryResult = typeof BotHistoryResult.Type;

export const BotFolderCreateInput = Schema.Struct({ name: BotName });
export type BotFolderCreateInput = typeof BotFolderCreateInput.Type;

export const BotFolderUpdateInput = Schema.Struct({
  id: BotFolderId,
  name: Schema.optionalKey(BotName),
  memory: Schema.optionalKey(BotMemoryText),
});
export type BotFolderUpdateInput = typeof BotFolderUpdateInput.Type;

export const BotFolderIdInput = Schema.Struct({ id: BotFolderId });
export type BotFolderIdInput = typeof BotFolderIdInput.Type;

export const BotFolderResult = Schema.Struct({ folder: BotFolder });
export type BotFolderResult = typeof BotFolderResult.Type;

export const BotFolderDeleteResult = Schema.Struct({ id: BotFolderId });
export type BotFolderDeleteResult = typeof BotFolderDeleteResult.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  message: Schema.String,
  botId: Schema.optional(BotId),
  cause: Schema.optional(Schema.Defect()),
}) {}
