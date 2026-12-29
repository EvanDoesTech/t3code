import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_MEMORY_MAX_LENGTH,
  Bot,
  BotError,
  BotIcon,
  BotId,
  BotMemoryEdit,
  BotMemoryEditor,
  type BotListResult,
  type BotMemoryFile,
  type BotUpdateInput,
} from "@t3tools/contracts/bot";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

/** Bots are hand-made; the cap only stops a looping agent from filling the table. */
const MAX_BOTS = 50;
const MAX_HISTORY = 100;

export type BotMemoryOperation =
  | { readonly op: "set"; readonly text: string }
  | { readonly op: "append"; readonly text: string }
  | { readonly op: "replace"; readonly find: string; readonly text: string };

/** What a provider turn carries for a bot thread, in the shape of MCP app model context. */
export interface BotTurnContext {
  readonly key: string;
  readonly text: string;
  readonly updatedAt: string;
}

export class BotService extends Context.Service<
  BotService,
  {
    readonly list: () => Effect.Effect<BotListResult, BotError>;
    readonly subscribeList: () => Stream.Stream<BotListResult, BotError>;
    readonly get: (id: BotId) => Effect.Effect<Bot, BotError>;
    readonly insert: (input: {
      readonly name: string;
      readonly icon: BotIcon;
      readonly projectId: ProjectId;
      readonly mainThreadId: ThreadId;
    }) => Effect.Effect<Bot, BotError>;
    readonly update: (input: BotUpdateInput) => Effect.Effect<Bot, BotError>;
    readonly editMemory: (input: {
      readonly id: BotId;
      readonly file: BotMemoryFile;
      readonly operation: BotMemoryOperation;
      readonly editor: BotMemoryEditor;
    }) => Effect.Effect<Bot, BotError>;
    readonly delete: (id: BotId) => Effect.Effect<{ readonly id: BotId }, BotError>;
    readonly history: (
      id: BotId,
    ) => Effect.Effect<{ readonly edits: ReadonlyArray<BotMemoryEdit> }, BotError>;
    /** The bot whose main thread or crew this thread is, when it is either. */
    readonly ownerOf: (
      thread: Pick<OrchestrationV2AppThread, "id" | "lineage" | "launchedFrom">,
    ) => Effect.Effect<{ readonly bot: Bot; readonly role: "main" | "crew" } | undefined, BotError>;
  }
>()("t3/bots/BotService") {}

const Row = Schema.Struct({
  id: BotId,
  name: Schema.String,
  icon: Schema.fromJsonString(BotIcon),
  projectId: Schema.String,
  mainThreadId: ThreadId,
  memory: Schema.String,
  crewMemory: Schema.String,
  autoCompact: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const encodeIcon = Schema.encodeEffect(Schema.fromJsonString(BotIcon));

const EditRow = Schema.Struct({
  id: Schema.String,
  botId: BotId,
  file: Schema.Literals(["memory", "crew"]),
  editor: Schema.fromJsonString(BotMemoryEditor),
  before: Schema.String,
  after: Schema.String,
  createdAt: Schema.String,
});
const decodeEditRows = Schema.decodeUnknownEffect(Schema.Array(EditRow));
const encodeEditor = Schema.encodeEffect(Schema.fromJsonString(BotMemoryEditor));

const toBot = (row: typeof Row.Type): Bot => ({
  id: row.id,
  name: row.name,
  icon: row.icon,
  projectId: row.projectId as ProjectId,
  mainThreadId: row.mainThreadId,
  memory: row.memory,
  crewMemory: row.crewMemory,
  autoCompact: row.autoCompact !== 0,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const fail = (message: string, extra?: { botId?: BotId; cause?: unknown }) =>
  new BotError({ message, ...extra });

/** Applies an agent's or the user's edit, or explains why it does not apply. */
export const applyMemoryOperation = (
  before: string,
  operation: BotMemoryOperation,
): { readonly after: string } | { readonly error: string } => {
  let after: string;
  switch (operation.op) {
    case "set":
      after = operation.text;
      break;
    case "append": {
      const addition = operation.text.trim();
      if (addition === "") return { error: "Nothing to append." };
      after = before.trim() === "" ? addition : `${before.replace(/\s+$/, "")}\n${addition}`;
      break;
    }
    case "replace": {
      if (operation.find === "") return { error: "`find` is empty." };
      const first = before.indexOf(operation.find);
      if (first === -1) return { error: "`find` does not occur in the memory. Read it first." };
      if (before.indexOf(operation.find, first + 1) !== -1)
        return { error: "`find` occurs more than once. Include more surrounding text." };
      after = before.slice(0, first) + operation.text + before.slice(first + operation.find.length);
      break;
    }
  }
  if (after.length > BOT_MEMORY_MAX_LENGTH)
    return {
      error: `Memory would be ${after.length} characters; the limit is ${BOT_MEMORY_MAX_LENGTH}. Condense it.`,
    };
  return { after };
};

const section = (title: string, text: string) =>
  `## ${title}\n\n${text.trim() === "" ? "(empty)" : text.trim()}`;

/** The note a bot's main thread or crew thread reads at the start of a turn. */
export const botTurnContext = (bot: Bot, role: "main" | "crew"): BotTurnContext => ({
  key: `bot_${bot.id.replace(/[^\w.-]/g, "_")}`,
  updatedAt: bot.updatedAt,
  text:
    role === "main"
      ? [
          `You are the bot "${bot.name}" (bot id ${bot.id}) in T3 Code, and this is your main thread. The user wrote and you maintain the memory below; follow it. Threads you start with \`delegate_task\` or \`t3_thread_launch\` are your crew and get the crew memory. They may work in other projects.`,
          section("Your memory (MEMORY.md)", bot.memory),
          section("Crew memory (CREW.md)", bot.crewMemory),
          "Record what you learn that should outlast this conversation with `bot_memory_edit` (file `memory` or `crew`); this thread compacts, so anything not in memory can be lost. `bot_list` shows the other bots. You may edit their memory with `bot_memory_edit` or message them with `bot_send`.",
        ].join("\n\n")
      : [
          `This thread is on the crew of the bot "${bot.name}" (bot id ${bot.id}), which spawned it. Follow the bot's crew memory below.`,
          section("Crew memory (CREW.md)", bot.crewMemory),
          "To record something every crew thread should know, use `bot_memory_edit` with file `crew`.",
        ].join("\n\n"),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  // Created here instead of through Migrations: this fork's tables must not take a migration id
  // that a later upstream release would use, or that release's migration would never run.
  yield* Effect.all(
    [
      sql`
        CREATE TABLE IF NOT EXISTS bots (
          bot_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          icon_json TEXT NOT NULL,
          project_id TEXT NOT NULL,
          main_thread_id TEXT NOT NULL UNIQUE,
          memory TEXT NOT NULL DEFAULT '',
          crew_memory TEXT NOT NULL DEFAULT '',
          auto_compact INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `,
      sql`
        CREATE TABLE IF NOT EXISTS bot_memory_edits (
          edit_id TEXT PRIMARY KEY,
          bot_id TEXT NOT NULL,
          file TEXT NOT NULL,
          editor_json TEXT NOT NULL,
          before_text TEXT NOT NULL,
          after_text TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `,
      sql`
        CREATE INDEX IF NOT EXISTS bot_memory_edits_bot_idx
        ON bot_memory_edits (bot_id, created_at)
      `,
    ],
    { discard: true },
  ).pipe(Effect.catch((cause) => Effect.logWarning("Could not create the bot tables.", { cause })));

  const columns = sql`bot_id AS "id", name, icon_json AS "icon", project_id AS "projectId",
    main_thread_id AS "mainThreadId", memory, crew_memory AS "crewMemory",
    auto_compact AS "autoCompact", created_at AS "createdAt", updated_at AS "updatedAt"`;

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  // Reads inside a write transaction must stay on the writer connection.
  const loadAll = Effect.fn("BotService.loadAll")(function* (readOnly: boolean) {
    const query = sql`SELECT ${columns} FROM bots ORDER BY created_at ASC`;
    const rows = yield* (readOnly ? query.pipe(NodeSqliteClient.readOnly) : query).pipe(
      Effect.mapError((cause) => fail("Could not read bots.", { cause })),
    );
    const decoded = yield* decodeRows(rows).pipe(
      Effect.mapError((cause) => fail("Stored bots are unreadable.", { cause })),
    );
    return decoded.map(toBot);
  });
  const readAll = loadAll(true);

  const findIn = (bots: ReadonlyArray<Bot>, id: BotId) => {
    const bot = bots.find((candidate) => candidate.id === id);
    return bot === undefined
      ? Effect.fail(fail(`No bot has id ${id}. Call bot_list.`, { botId: id }))
      : Effect.succeed(bot);
  };

  const list = Effect.fn("BotService.list")(function* () {
    return { bots: yield* readAll };
  });

  const subscribeList: BotService["Service"]["subscribeList"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list()),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list())),
        );
      }),
    );

  const get = Effect.fn("BotService.get")(function* (id: BotId) {
    return yield* findIn(yield* readAll, id);
  });

  const insert: BotService["Service"]["insert"] = Effect.fn("BotService.insert")(function* (input) {
    const existing = yield* readAll;
    if (existing.length >= MAX_BOTS)
      return yield* fail(`There are already ${MAX_BOTS} bots. Delete one first.`);
    const id = BotId.make(`bot:${yield* random.uuidV4()}`);
    const now = yield* nowIso;
    const iconJson = yield* encodeIcon(input.icon).pipe(
      Effect.mapError((cause) => fail("The bot's icon is invalid.", { cause })),
    );
    yield* sql`
      INSERT INTO bots (bot_id, name, icon_json, project_id, main_thread_id, memory, crew_memory,
        auto_compact, created_at, updated_at)
      VALUES (${id}, ${input.name}, ${iconJson}, ${input.projectId}, ${input.mainThreadId}, '', '',
        1, ${now}, ${now})
    `.pipe(Effect.mapError((cause) => fail("Could not save the bot.", { cause })));
    yield* notifyChanged;
    return yield* get(id);
  });

  const update: BotService["Service"]["update"] = Effect.fn("BotService.update")(function* (input) {
    const bot = yield* get(input.id);
    const now = yield* nowIso;
    const iconJson = yield* encodeIcon(input.icon ?? bot.icon).pipe(
      Effect.mapError((cause) => fail("The bot's icon is invalid.", { cause })),
    );
    yield* sql`
      UPDATE bots
      SET name = ${input.name ?? bot.name}, icon_json = ${iconJson},
        auto_compact = ${(input.autoCompact ?? bot.autoCompact) ? 1 : 0}, updated_at = ${now}
      WHERE bot_id = ${input.id}
    `.pipe(Effect.mapError((cause) => fail("Could not save the bot.", { cause, botId: input.id })));
    yield* notifyChanged;
    return yield* get(input.id);
  });

  const editMemory: BotService["Service"]["editMemory"] = Effect.fn("BotService.editMemory")(
    function* ({ id, file, operation, editor }) {
      const write = Effect.gen(function* () {
        const bot = yield* findIn(yield* loadAll(false), id);
        const before = file === "memory" ? bot.memory : bot.crewMemory;
        const result = applyMemoryOperation(before, operation);
        if ("error" in result) return yield* fail(result.error, { botId: id });
        if (result.after === before) return false;
        const now = yield* nowIso;
        const editorJson = yield* encodeEditor(editor).pipe(
          Effect.mapError((cause) => fail("The editor is invalid.", { cause })),
        );
        yield* file === "memory"
          ? sql`UPDATE bots SET memory = ${result.after}, updated_at = ${now} WHERE bot_id = ${id}`
          : sql`UPDATE bots SET crew_memory = ${result.after}, updated_at = ${now} WHERE bot_id = ${id}`;
        yield* sql`
          INSERT INTO bot_memory_edits (edit_id, bot_id, file, editor_json, before_text,
            after_text, created_at)
          VALUES (${`bot-edit:${yield* random.uuidV4()}`}, ${id}, ${file}, ${editorJson},
            ${before}, ${result.after}, ${now})
        `;
        // Keep the newest edits; the history is for review, not a full audit log.
        yield* sql`
          DELETE FROM bot_memory_edits
          WHERE bot_id = ${id} AND edit_id NOT IN (
            SELECT edit_id FROM bot_memory_edits WHERE bot_id = ${id}
            ORDER BY created_at DESC LIMIT ${MAX_HISTORY}
          )
        `;
        return true;
      });
      const changed = yield* sql.withTransaction(write).pipe(
        Effect.catchIf(
          (error) => error._tag !== "BotError",
          (cause) => Effect.fail(fail("Could not save the bot's memory.", { cause, botId: id })),
        ),
        Effect.uninterruptible,
      );
      if (changed) yield* notifyChanged;
      return yield* get(id);
    },
  );

  const remove: BotService["Service"]["delete"] = Effect.fn("BotService.delete")(function* (id) {
    yield* get(id);
    yield* sql
      .withTransaction(
        Effect.all([
          sql`DELETE FROM bots WHERE bot_id = ${id}`,
          sql`DELETE FROM bot_memory_edits WHERE bot_id = ${id}`,
        ]),
      )
      .pipe(Effect.mapError((cause) => fail("Could not delete the bot.", { cause, botId: id })));
    yield* notifyChanged;
    return { id };
  });

  const history = Effect.fn("BotService.history")(function* (id: BotId) {
    const rows = yield* sql`
      SELECT edit_id AS "id", bot_id AS "botId", file, editor_json AS "editor",
        before_text AS "before", after_text AS "after", created_at AS "createdAt"
      FROM bot_memory_edits
      WHERE bot_id = ${id}
      ORDER BY created_at DESC
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => fail("Could not read the memory history.", { cause, botId: id })),
    );
    const edits = yield* decodeEditRows(rows).pipe(
      Effect.mapError((cause) => fail("Stored memory history is unreadable.", { cause })),
    );
    return { edits };
  });

  const ownerOf: BotService["Service"]["ownerOf"] = Effect.fn("BotService.ownerOf")(
    function* (thread) {
      const bots = yield* readAll;
      if (bots.length === 0) return undefined;
      const main = bots.find((bot) => bot.mainThreadId === thread.id);
      if (main !== undefined) return { bot: main, role: "main" as const };
      const crew = bots.find(
        (bot) =>
          thread.lineage.rootThreadId === bot.mainThreadId ||
          thread.lineage.parentThreadId === bot.mainThreadId ||
          thread.launchedFrom?.threadId === bot.mainThreadId,
      );
      return crew === undefined ? undefined : { bot: crew, role: "crew" as const };
    },
  );

  return BotService.of({
    list,
    subscribeList,
    get,
    insert,
    update,
    editMemory,
    delete: remove,
    history,
    ownerOf,
  });
});

export const layer = Layer.effect(BotService, make);
