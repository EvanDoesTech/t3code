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

const isOpen = (thread: CrewCandidate) =>
  thread.archivedAt === null && thread.deletedAt === null && thread.settledOverride !== "settled";

/** The bot's own threads: its main thread and its separate chats. */
const ownThreadIds = (bot: Pick<Bot, "mainThreadId" | "chats">): ReadonlySet<ThreadId> =>
  new Set([bot.mainThreadId, ...bot.chats.map((chat) => chat.threadId)]);

/**
 * The threads a bot's main thread or its separate chats spawned, at any depth, newest activity
 * first. Settled threads drop out. Threads it launched as threads of their own carry no lineage
 * and stay in the regular thread list.
 */
export function botCrewThreads<T extends CrewCandidate>(
  bot: Pick<Bot, "mainThreadId" | "chats">,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const own = ownThreadIds(bot);
  return threads
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        !own.has(thread.id) &&
        isOpen(thread) &&
        thread.lineage.sideChat !== true &&
        thread.lineage.workflowStep !== true &&
        ((thread.lineage.rootThreadId !== null && own.has(thread.lineage.rootThreadId)) ||
          (thread.lineage.parentThreadId !== null && own.has(thread.lineage.parentThreadId))),
    )
    .sort((left, right) => activityAt(right).localeCompare(activityAt(left)));
}

/** The bot's separate chats that are still open, newest activity first. */
export function botOpenChatThreads<T extends CrewCandidate>(
  bot: Pick<Bot, "chats">,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const chats = new Set(bot.chats.map((chat) => chat.threadId));
  return threads
    .filter(
      (thread) => thread.environmentId === environmentId && chats.has(thread.id) && isOpen(thread),
    )
    .sort((left, right) => activityAt(right).localeCompare(activityAt(left)));
}

/** Threads the Bots section shows, so the regular thread list can leave them out. */
export function botMainThreadIds(
  bots: ReadonlyArray<Pick<Bot, "mainThreadId" | "chats">>,
): ReadonlySet<ThreadId> {
  return new Set(bots.flatMap((bot) => [...ownThreadIds(bot)]));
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
