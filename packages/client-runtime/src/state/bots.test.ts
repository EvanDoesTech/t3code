import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { botCrewThreads, botMainThreadIds, botOpenChatThreads } from "./bots.ts";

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
