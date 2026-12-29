import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { botCrewThreads } from "./bots.ts";

const environmentId = EnvironmentId.make("env-local");
const mainThreadId = ThreadId.make("bot-main");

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
    const crew = botCrewThreads({ mainThreadId }, environmentId, [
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
    const crew = botCrewThreads({ mainThreadId }, environmentId, [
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
});
