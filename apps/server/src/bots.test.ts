import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { BOT_MEMORY_MAX_LENGTH, BotId, type Bot } from "@t3tools/contracts/bot";

import { applyMemoryOperation, botTurnContext } from "./bots.ts";

describe("applyMemoryOperation", () => {
  it("appends on a new line and trims trailing space", () => {
    expect(
      applyMemoryOperation("Use pnpm.  \n\n", { op: "append", text: " Run convex dev." }),
    ).toEqual({
      after: "Use pnpm.\nRun convex dev.",
    });
    expect(applyMemoryOperation("", { op: "append", text: "First note" })).toEqual({
      after: "First note",
    });
  });

  it("refuses an empty append", () => {
    expect(applyMemoryOperation("x", { op: "append", text: "  " })).toHaveProperty("error");
  });

  it("replaces text that occurs exactly once", () => {
    expect(
      applyMemoryOperation("Deploy with vercel.", { op: "replace", find: "vercel", text: "fly" }),
    ).toEqual({ after: "Deploy with fly." });
    expect(applyMemoryOperation("a a", { op: "replace", find: "a", text: "b" })).toHaveProperty(
      "error",
    );
    expect(applyMemoryOperation("abc", { op: "replace", find: "z", text: "b" })).toHaveProperty(
      "error",
    );
  });

  it("sets the whole memory and enforces the length limit", () => {
    expect(applyMemoryOperation("old", { op: "set", text: "new" })).toEqual({ after: "new" });
    expect(
      applyMemoryOperation("", { op: "set", text: "x".repeat(BOT_MEMORY_MAX_LENGTH + 1) }),
    ).toHaveProperty("error");
  });
});

describe("botTurnContext", () => {
  const bot: Bot = {
    id: BotId.make("bot:1"),
    name: "Release helper",
    icon: { kind: "color", color: "#6366f1" },
    projectId: ProjectId.make("project-1"),
    mainThreadId: ThreadId.make("thread-main"),
    memory: "- 2026-12-01 Ship on Fridays.",
    crewMemory: "Run the Convex setup first.",
    topics: [],
    chats: [],
    tidyUp: {
      setting: { on: true, every: "night", at: "03:00" },
      last: null,
      running: false,
      turnedOff: null,
      error: null,
      lastRunAt: null,
    },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
  };
  const shared = {
    text: "Write commit messages in plain English.",
    updatedAt: "2026-12-03T00:00:00.000Z",
  };

  it("puts shared memory before the bot's own and says the bot's own wins", () => {
    const main = botTurnContext(bot, "main", shared).text;
    expect(main.indexOf("## Shared memory (all bots)")).toBeLessThan(
      main.indexOf("## Your memory (MEMORY.md)"),
    );
    expect(main).toContain("Write commit messages in plain English.");
    expect(main).toContain("your own memory wins where they disagree");

    const crew = botTurnContext(bot, "crew", shared).text;
    expect(crew.indexOf("## Shared memory (all bots)")).toBeLessThan(
      crew.indexOf("## Crew memory (CREW.md)"),
    );
    expect(crew).toContain("crew memory wins");
  });

  it("changes its updatedAt when only shared memory changed", () => {
    expect(botTurnContext(bot, "main", shared).updatedAt).toBe(shared.updatedAt);
    expect(botTurnContext(bot, "chat", { text: "", updatedAt: null }).updatedAt).toBe(
      bot.updatedAt,
    );
  });
});
