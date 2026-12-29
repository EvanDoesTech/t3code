import { describe, expect, it } from "@effect/vitest";
import { BOT_MEMORY_MAX_LENGTH } from "@t3tools/contracts/bot";

import { applyMemoryOperation } from "./bots.ts";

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
