import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BotFolderId, BotId } from "@t3tools/contracts/bot";

import {
  botCrewThreads,
  botMainThreadIds,
  botOpenChatThreads,
  botSidebarRows,
  dropInBotSidebar,
  moveBot,
  moveInBotSidebar,
  sortBotSidebar,
  sortBots,
} from "./bots.ts";

const environmentId = EnvironmentId.make("env-local");
const mainThreadId = ThreadId.make("bot-main");
const chatId = ThreadId.make("bot-chat");
const bot = { mainThreadId, chats: [] };

const thread = (
  id: string,
  overrides: Partial<Parameters<typeof botCrewThreads>[2][number]> = {},
): Parameters<typeof botCrewThreads>[2][number] => ({
  environmentId,
  id: ThreadId.make(id),
  lineage: {
    parentThreadId: mainThreadId,
    relationshipToParent: "subagent",
    rootThreadId: mainThreadId,
  },
  archivedAt: null,
  deletedAt: null,
  settledOverride: null,
  latestUserMessageAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

describe("botCrewThreads", () => {
  it("lists the main thread's descendants, newest activity first", () => {
    const crew = botCrewThreads(bot, environmentId, [
      thread("bot-main", {
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: mainThreadId },
      }),
      thread("older", { updatedAt: "2026-12-02T00:00:00.000Z" }),
      thread("newer", { latestUserMessageAt: "2026-12-03T00:00:00.000Z" }),
      thread("grandchild", {
        lineage: {
          parentThreadId: ThreadId.make("older"),
          relationshipToParent: "subagent",
          rootThreadId: mainThreadId,
        },
      }),
    ]);
    expect(crew.map((entry) => entry.id)).toEqual(["newer", "older", "grandchild"]);
  });

  it("leaves out other trees, archived and settled threads, side chats and other environments", () => {
    const crew = botCrewThreads(bot, environmentId, [
      thread("unrelated", {
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("unrelated"),
        },
      }),
      thread("archived", { archivedAt: "2026-12-04T00:00:00.000Z" }),
      thread("settled", { settledOverride: "settled" }),
      thread("side-chat", {
        lineage: {
          parentThreadId: mainThreadId,
          relationshipToParent: null,
          rootThreadId: mainThreadId,
          sideChat: true,
        },
      }),
      thread("remote", { environmentId: EnvironmentId.make("env-remote") }),
    ]);
    expect(crew).toEqual([]);
  });

  it("counts threads its separate chats spawned as crew", () => {
    const withChat = {
      mainThreadId,
      chats: [{ threadId: chatId, createdAt: "2026-12-01T00:00:00.000Z" }],
    };
    const crew = botCrewThreads(withChat, environmentId, [
      thread("bot-chat", {
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: chatId },
      }),
      thread("from-chat", {
        lineage: { parentThreadId: chatId, relationshipToParent: "subagent", rootThreadId: chatId },
      }),
    ]);
    expect(crew.map((entry) => entry.id)).toEqual(["from-chat"]);
  });
});

describe("botOpenChatThreads", () => {
  it("lists open chats and leaves settled ones to the bot page", () => {
    const withChats = {
      chats: [
        { threadId: chatId, createdAt: "2026-12-01T00:00:00.000Z" },
        { threadId: ThreadId.make("old-chat"), createdAt: "2026-11-01T00:00:00.000Z" },
      ],
    };
    const open = botOpenChatThreads(withChats, environmentId, [
      thread("bot-chat"),
      thread("old-chat", { settledOverride: "settled" }),
      thread("other"),
    ]);
    expect(open.map((entry) => entry.id)).toEqual(["bot-chat"]);
    expect([...botMainThreadIds([{ mainThreadId, chats: withChats.chats }])].toSorted()).toEqual([
      "bot-chat",
      "bot-main",
      "old-chat",
    ]);
  });
});

describe("sortBots", () => {
  const sortable = (id: string, createdAt: string, chats: ReadonlyArray<string> = []) => ({
    id: BotId.make(id),
    mainThreadId: ThreadId.make(`${id}-main`),
    chats: chats.map((chat) => ({ threadId: ThreadId.make(chat), createdAt })),
    createdAt,
  });
  const activity = (
    id: string,
    latestUserMessageAt: string | null,
    completedAt: string | null,
    spawnedBy: string | null = null,
  ) => ({
    environmentId,
    id: ThreadId.make(id),
    lineage: {
      parentThreadId: spawnedBy === null ? null : ThreadId.make(spawnedBy),
      relationshipToParent: spawnedBy === null ? null : ("subagent" as const),
      rootThreadId: ThreadId.make(spawnedBy ?? id),
    },
    deletedAt: null,
    latestUserMessageAt,
    latestRun:
      completedAt === null
        ? null
        : {
            runId: RunId.make("run"),
            status: "completed" as const,
            requestedAt: null,
            startedAt: null,
            completedAt,
            assistantMessageId: null,
          },
  });
  const bots = [
    sortable("old", "2026-12-01T00:00:00.000Z", ["old-chat"]),
    sortable("quiet", "2026-12-02T00:00:00.000Z"),
    sortable("replied", "2026-12-01T00:00:00.000Z"),
    sortable("crewed", "2026-12-01T00:00:00.000Z"),
  ];
  const threads = [
    activity("old-chat", "2026-12-05T00:00:00.000Z", null),
    activity("replied-main", "2026-12-03T00:00:00.000Z", "2026-12-06T00:00:00.000Z"),
    activity("crewed-fork", null, "2026-12-07T00:00:00.000Z", "crewed-main"),
  ];

  it("puts the bot with the latest message in its chats or crew, from either side, first", () => {
    const sorted = sortBots(bots, environmentId, threads, "recent", ["quiet"]);
    expect(sorted.map((bot) => bot.id)).toEqual(["crewed", "replied", "old", "quiet"]);
  });

  it("follows the manual order, with bots it does not name after them", () => {
    const sorted = sortBots(bots, environmentId, threads, "manual", ["quiet", "old"]);
    expect(sorted.map((bot) => bot.id)).toEqual(["quiet", "old", "crewed", "replied"]);
  });

  it("moves a bot one place and stops at the ends", () => {
    expect(moveBot(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveBot(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
  });

  describe("with folders", () => {
    const work = BotFolderId.make("work");
    const empty = BotFolderId.make("empty");
    const folders = [
      { id: work, createdAt: "2026-11-01T00:00:00.000Z" },
      { id: empty, createdAt: "2026-12-04T00:00:00.000Z" },
    ];
    const foldered = bots.map((bot) => ({
      ...bot,
      folderId: bot.id === "old" || bot.id === "replied" ? work : null,
    }));
    const shape = (
      entries: ReturnType<
        typeof sortBotSidebar<(typeof foldered)[number], (typeof folders)[number]>
      >,
    ) =>
      entries.map((entry) =>
        entry.kind === "bot" ? entry.bot.id : [entry.folder.id, ...entry.bots.map((bot) => bot.id)],
      );

    it("puts a folder where its most recent bot is, with its bots sorted inside", () => {
      const entries = sortBotSidebar(foldered, folders, environmentId, threads, "recent", []);
      expect(shape(entries)).toEqual(["crewed", ["work", "replied", "old"], ["empty"], "quiet"]);
    });

    it("ranks folders and bots in one manual order and moves a row among its siblings", () => {
      const entries = sortBotSidebar(foldered, folders, environmentId, threads, "manual", [
        "quiet",
        "work",
        "old",
        "replied",
      ]);
      expect(shape(entries)).toEqual(["quiet", ["work", "old", "replied"], "crewed", ["empty"]]);
      const moved = moveInBotSidebar(entries, "replied", -1);
      expect(
        shape(sortBotSidebar(foldered, folders, environmentId, threads, "manual", moved)),
      ).toEqual(["quiet", ["work", "replied", "old"], "crewed", ["empty"]]);
      const folderMoved = moveInBotSidebar(entries, "work", -1);
      expect(
        shape(sortBotSidebar(foldered, folders, environmentId, threads, "manual", folderMoved)),
      ).toEqual([["work", "old", "replied"], "quiet", "crewed", ["empty"]]);
    });

    it("drops a dragged bot into or out of a folder, and a folder only between folders", () => {
      const entries = sortBotSidebar(foldered, folders, environmentId, threads, "manual", [
        "quiet",
        "work",
        "old",
        "replied",
      ]);
      const rows = botSidebarRows(entries, () => false);
      const drop = (activeId: string, overId: string, into = false) =>
        dropInBotSidebar(entries, rows, activeId, { id: overId, into });
      // Between a folder's bots: joins it.
      expect(drop("quiet", "old")).toEqual({
        order: ["work", "old", "quiet", "replied", "crewed", "empty"],
        folderId: "work",
      });
      // Below its folder's last bot: stays in. Past the next top-level row: leaves it.
      expect(drop("old", "replied")?.folderId).toBe("work");
      expect(drop("replied", "crewed")).toEqual({
        order: ["quiet", "work", "old", "crewed", "replied", "empty"],
        folderId: null,
      });
      expect(drop("quiet", "empty", true)).toEqual({
        order: ["work", "old", "replied", "crewed", "empty", "quiet"],
        folderId: "empty",
      });
      // Over another folder's bot, a folder takes that folder's place instead.
      expect(drop("empty", "old")).toEqual({
        order: ["quiet", "empty", "work", "old", "replied", "crewed"],
        folderId: null,
      });
      expect(drop("crewed", "crewed")).toBeNull();
    });
  });
});
