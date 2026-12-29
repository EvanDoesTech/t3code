import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

// A bot is a long-lived orchestrator thread with its own memory. The threads it spawns (its crew)
// share a second memory. Bots live on the machine that runs them, so nothing here crosses links.

export const BotId = TrimmedNonEmptyString.pipe(Schema.brand("BotId"));
export type BotId = typeof BotId.Type;

export const BotName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));
export type BotName = typeof BotName.Type;

/** A 96px image is about 10 KB as a data URL; the cap leaves room without bloating the list. */
export const BOT_ICON_MAX_DATA_URL_LENGTH = 150_000;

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

/** `memory` is what the bot keeps for itself; `crew` is what every thread it spawns follows. */
export const BotMemoryFile = Schema.Literals(["memory", "crew"]);
export type BotMemoryFile = typeof BotMemoryFile.Type;

/** Every turn of the bot or its crew carries this text, so it stays well under a context window. */
export const BOT_MEMORY_MAX_LENGTH = 32_000;
export const BotMemoryText = Schema.String.check(Schema.isMaxLength(BOT_MEMORY_MAX_LENGTH));

export const Bot = Schema.Struct({
  id: BotId,
  name: TrimmedNonEmptyString,
  icon: BotIcon,
  projectId: ProjectId,
  /** The bot's one orchestrator thread. Its delegated children are the bot's crew. */
  mainThreadId: ThreadId,
  memory: Schema.String,
  crewMemory: Schema.String,
  /** Compacts the main thread after a turn once its context passes the threshold. */
  autoCompact: Schema.Boolean,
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
]);
export type BotMemoryEditor = typeof BotMemoryEditor.Type;

export const BotMemoryEdit = Schema.Struct({
  id: TrimmedNonEmptyString,
  botId: BotId,
  file: BotMemoryFile,
  editor: BotMemoryEditor,
  before: Schema.String,
  after: Schema.String,
  createdAt: IsoDateTime,
});
export type BotMemoryEdit = typeof BotMemoryEdit.Type;

export const BotListInput = Schema.Struct({});
export type BotListInput = typeof BotListInput.Type;

export const BotListResult = Schema.Struct({ bots: Schema.Array(Bot) });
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
  autoCompact: Schema.optionalKey(Schema.Boolean),
});
export type BotUpdateInput = typeof BotUpdateInput.Type;

export const BotSetMemoryInput = Schema.Struct({
  id: BotId,
  file: BotMemoryFile,
  text: BotMemoryText,
});
export type BotSetMemoryInput = typeof BotSetMemoryInput.Type;

export const BotIdInput = Schema.Struct({ id: BotId });
export type BotIdInput = typeof BotIdInput.Type;

export const BotResult = Schema.Struct({ bot: Bot });
export type BotResult = typeof BotResult.Type;

export const BotDeleteResult = Schema.Struct({ id: BotId });
export type BotDeleteResult = typeof BotDeleteResult.Type;

export const BotHistoryResult = Schema.Struct({ edits: Schema.Array(BotMemoryEdit) });
export type BotHistoryResult = typeof BotHistoryResult.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  message: Schema.String,
  botId: Schema.optional(BotId),
  cause: Schema.optional(Schema.Defect()),
}) {}
