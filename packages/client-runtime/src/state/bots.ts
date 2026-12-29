import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/contracts/bot";

import type { EnvironmentThreadShell } from "./models.ts";

type CrewCandidate = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "lineage"
  | "archivedAt"
  | "deletedAt"
  | "settledOverride"
  | "latestUserMessageAt"
  | "updatedAt"
>;

const activityAt = (thread: Pick<CrewCandidate, "latestUserMessageAt" | "updatedAt">) =>
  thread.latestUserMessageAt ?? thread.updatedAt;

/**
 * The threads a bot's main thread spawned, at any depth, newest activity first. Settled threads
 * drop out. Threads it launched as threads of their own carry no lineage and stay in the
 * regular thread list.
 */
export function botCrewThreads<T extends CrewCandidate>(
  bot: Pick<Bot, "mainThreadId">,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return threads
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.id !== bot.mainThreadId &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        thread.settledOverride !== "settled" &&
        thread.lineage.sideChat !== true &&
        thread.lineage.workflowStep !== true &&
        (thread.lineage.rootThreadId === bot.mainThreadId ||
          thread.lineage.parentThreadId === bot.mainThreadId),
    )
    .sort((left, right) => activityAt(right).localeCompare(activityAt(left)));
}

/** Main threads the Bots section shows, so the regular thread list can leave them out. */
export function botMainThreadIds(
  bots: ReadonlyArray<Pick<Bot, "mainThreadId">>,
): ReadonlySet<ThreadId> {
  return new Set(bots.map((bot) => bot.mainThreadId));
}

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
