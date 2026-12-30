import { describe, expect, it } from "@effect/vitest";
import { BOT_MEMORY_INDEX_LINE_CAP } from "@t3tools/contracts/bot";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import {
  applyTidyUpDraft,
  looksSecret,
  memoryForTurn,
  memoryLineKey,
  parseTidyUpDraft,
  TIDY_UP_REFUSALS,
  tidyUpOwed,
  tidyUpSlot,
  tidyUpStartOffset,
  tidyUpUnchanged,
} from "./botMemory.ts";

const memoryOf = (...facts: string[]) =>
  `# Memory\n\n${facts.map((fact) => `- ${fact}`).join("\n")}\n`;
const reply = (index: string, extra = "") => `BEGIN MEMORY.md\n${index}END MEMORY.md\n${extra}`;
const apply = (memory: string, draftReply: string, topics = new Map<string, string>()) => {
  const draft = parseTidyUpDraft(draftReply);
  if (draft === null) throw new Error("no draft");
  return applyTidyUpDraft({ memory, topics, draft, today: "2026-12-30" });
};

describe("memoryForTurn", () => {
  it("loads the first lines and says how many it left out", () => {
    const lines = Array.from({ length: BOT_MEMORY_INDEX_LINE_CAP + 5 }, (_, at) => `- fact ${at}`);
    const text = memoryForTurn(lines.join("\n"));
    expect(text).toContain(`- fact ${BOT_MEMORY_INDEX_LINE_CAP - 1}`);
    expect(text).not.toContain(`- fact ${BOT_MEMORY_INDEX_LINE_CAP}\n`);
    expect(text).toContain("(5 more lines in MEMORY.md not loaded");
    expect(memoryForTurn("- one\n")).toBe("- one");
  });
});

describe("memoryLineKey", () => {
  it("ignores the date, case and spacing, and only reads list lines", () => {
    expect(memoryLineKey("- 2026-01-02 Use  PNPM")).toBe("use pnpm");
    expect(memoryLineKey("* use pnpm")).toBe("use pnpm");
    expect(memoryLineKey("# Memory")).toBeNull();
  });

  it("reads a date typed with a colon or a dash as the same fact", () => {
    expect(memoryLineKey("- 2026-01-02: Use pnpm")).toBe("use pnpm");
    expect(memoryLineKey("- 2026-01-02 - Use pnpm")).toBe("use pnpm");
  });
});

describe("looksSecret", () => {
  it("catches keys and tokens but not paths or prose", () => {
    expect(looksSecret("- token: abcdef123456")).toBe(true);
    expect(looksSecret("- the key is sk-ant-api03-abcdefghijklmnop")).toBe(true);
    expect(looksSecret("- edit apps/server/src/orchestration-v2/ProviderTurnStartService.ts")).toBe(
      false,
    );
    expect(looksSecret("- Prefer small commits")).toBe(false);
  });
});

describe("parseTidyUpDraft", () => {
  it("reads the index, topic and replaced blocks", () => {
    const draft = parseTidyUpDraft(
      "BEGIN MEMORY.md\n- a\nEND MEMORY.md\nBEGIN memory/release.md\n- b\n\nEND memory/release.md\nBEGIN REPLACED\n- c\nEND REPLACED",
    );
    expect(draft?.index).toBe("- a\n");
    expect(draft?.topics.get("release")).toEqual(["- b"]);
    expect(draft?.replaced).toEqual(["- c"]);
    expect(parseTidyUpDraft("nothing")).toBeNull();
    expect(tidyUpUnchanged("MEMORY.md unchanged")).toBe(true);
  });
});

describe("applyTidyUpDraft", () => {
  const ten = Array.from(
    { length: 10 },
    (_, at) => `2026-01-${String(at + 1).padStart(2, "0")} fact ${at}`,
  );

  it("adds new facts and keeps the rest", () => {
    const before = memoryOf(...ten);
    const outcome = apply(before, reply(memoryOf("2026-12-30 Owner likes tea", ...ten)));
    expect(outcome).toHaveProperty("result");
    if (!("result" in outcome)) return;
    expect(outcome.result.memory).toContain("- 2026-12-30 Owner likes tea");
    expect(outcome.result.learned).toEqual(["Owner likes tea"]);
    expect(outcome.result.topics.size).toBe(0);
  });

  it("does not count a line it only redated as learned", () => {
    const before = memoryOf("2026-01-01: Ships to main", ...ten.slice(1));
    const outcome = apply(before, reply(memoryOf("2026-01-01 Ships to main", ...ten.slice(1))));
    expect(outcome).toHaveProperty("result");
    if (!("result" in outcome)) return;
    expect(outcome.result.learned).toEqual([]);
    expect(outcome.result.memory).not.toContain("2026-01-01: Ships to main");
  });

  it("archives a line it leaves out, marked moved or replaced", () => {
    const before = memoryOf(...ten);
    const outcome = apply(
      before,
      reply(memoryOf("2026-12-30 fact zero, corrected", ...ten.slice(1))) +
        "BEGIN REPLACED\n- 2026-01-01 fact 0\nEND REPLACED",
    );
    if (!("result" in outcome)) throw new Error(JSON.stringify(outcome));
    expect(outcome.result.replaced).toEqual(["fact 0"]);
    expect(outcome.result.topics.get("archive")).toContain(
      "- 2026-01-01 ~~fact 0~~ · replaced 2026-12-30",
    );
  });

  it("refuses to leave out more than a fifth", () => {
    expect(apply(memoryOf(...ten), reply(memoryOf(...ten.slice(3))))).toEqual({
      refused: TIDY_UP_REFUSALS.tooManyRemoved,
    });
  });

  it("files lines into a topic and leaves a pointer", () => {
    const before = memoryOf(...ten);
    const outcome = apply(
      before,
      reply(memoryOf("2026-12-30 Old facts: memory/old.md", ...ten.slice(2))) +
        "BEGIN memory/old.md\n# Old facts\n- 2026-01-01 fact 0\n- 2026-01-02 fact 1\nEND memory/old.md",
    );
    if (!("result" in outcome)) throw new Error(JSON.stringify(outcome));
    expect(outcome.result.topics.get("old")).toBe(
      "# Old facts\n- 2026-01-01 fact 0\n- 2026-01-02 fact 1\n",
    );
    expect(outcome.result.filed).toEqual([{ topic: "old", count: 2 }]);
    expect(outcome.result.moved).toBe(0);
    expect(outcome.result.topics.has("archive")).toBe(false);
  });

  it("refuses to file a line MEMORY.md does not have", () => {
    expect(
      apply(
        memoryOf(...ten),
        reply(memoryOf(...ten)) + "BEGIN memory/old.md\n- made up\nEND memory/old.md",
      ),
    ).toEqual({ refused: TIDY_UP_REFUSALS.notCopied });
  });

  it("never takes out an undated line, and drops new secrets", () => {
    const before = memoryOf("Keep this", ...ten);
    const outcome = apply(before, reply(memoryOf(...ten, "2026-12-30 token: abcdefghij12")));
    if (!("result" in outcome)) throw new Error(JSON.stringify(outcome));
    expect(outcome.result.memory).toContain("- Keep this");
    expect(outcome.result.memory).not.toContain("token");
  });

  it("cuts new lines past the night's limit and says more remain", () => {
    const added = Array.from({ length: 9 }, (_, at) => `2026-12-30 new ${at}`);
    const outcome = apply(memoryOf(...ten), reply(memoryOf(...added, ...ten)));
    if (!("result" in outcome)) throw new Error(JSON.stringify(outcome));
    expect(outcome.result.learned).toHaveLength(6);
    expect(outcome.result.moreToAdd).toBe(true);
  });
});

describe("tidyUpOwed", () => {
  const at = "03:00";
  const botId = "bot:a";
  const night = (hour: number) =>
    DateTime.toEpochMillis(
      Option.getOrThrow(
        DateTime.makeZoned(
          { year: 2026, month: 12, day: 30, hour },
          { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
        ),
      ),
    );
  const offset = tidyUpStartOffset(botId);
  const base = {
    botId,
    createdAt: night(0) - 30 * 86_400_000,
    schedule: { on: true, every: "night" as const, at },
    timing: { runs: [] },
  };

  it("is due after the bot's start in the night, once", () => {
    const start = tidyUpSlot(night(4), at) + offset;
    expect(tidyUpOwed({ ...base, now: start - 1 })).toBe(false);
    expect(tidyUpOwed({ ...base, now: start + 1 })).toBe(true);
    expect(
      tidyUpOwed({ ...base, timing: { runs: [{ startedAt: start }] }, now: start + 60_000 }),
    ).toBe(false);
    expect(tidyUpOwed({ ...base, timing: { runs: [], checkedAt: start }, now: start + 1 })).toBe(
      false,
    );
  });

  it("catches up a night the computer slept through, but not one before it was on", () => {
    expect(tidyUpOwed({ ...base, now: night(11) })).toBe(true);
    expect(
      tidyUpOwed({ ...base, schedule: { ...base.schedule, since: night(10) }, now: night(11) }),
    ).toBe(false);
    expect(tidyUpOwed({ ...base, schedule: { ...base.schedule, on: false }, now: night(11) })).toBe(
      false,
    );
  });

  it("waits six nights after an applied run when weekly", () => {
    const weekly = { ...base.schedule, every: "week" as const };
    expect(
      tidyUpOwed({
        ...base,
        schedule: weekly,
        timing: { runs: [], through: night(4) - 2 * 86_400_000 },
        now: night(11),
      }),
    ).toBe(false);
    expect(
      tidyUpOwed({
        ...base,
        schedule: weekly,
        timing: { runs: [], through: night(4) - 8 * 86_400_000 },
        now: night(11),
      }),
    ).toBe(true);
  });
});
