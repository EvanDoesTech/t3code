import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/contracts/bot";
import type { SidebarBotSortOrder } from "@t3tools/contracts/settings";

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

/** The threads a crew thread may hang off. Side chats and workflow steps are never crew. */
const crewSourceIds = (thread: Pick<EnvironmentThreadShell, "lineage">): ReadonlyArray<ThreadId> =>
  thread.lineage.sideChat === true || thread.lineage.workflowStep === true
    ? []
    : [thread.lineage.rootThreadId, thread.lineage.parentThreadId].filter((id) => id !== null);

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
        crewSourceIds(thread).some((id) => own.has(id)),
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

type BotActivityThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "lineage" | "deletedAt" | "latestUserMessageAt" | "latestRun"
>;

/**
 * Bots in the Bots section's order. "recent" puts first the bot whose threads (main thread,
 * separate chats and crew, settled or not) last had a user message or finished reply; a bot with
 * none sorts by when it was made. "manual" follows the saved order of bot ids, with bots it does
 * not name after them, most recent first.
 */
export function sortBots<B extends Pick<Bot, "id" | "mainThreadId" | "chats" | "createdAt">>(
  bots: ReadonlyArray<B>,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<BotActivityThread>,
  sortOrder: SidebarBotSortOrder,
  manualOrder: ReadonlyArray<string>,
): ReadonlyArray<B> {
  const ownerByThreadId = new Map<ThreadId, string>();
  for (const bot of bots) {
    for (const threadId of ownThreadIds(bot)) ownerByThreadId.set(threadId, bot.id);
  }
  const lastMessageAt = new Map<string, string>(bots.map((bot) => [bot.id, bot.createdAt]));
  for (const thread of threads) {
    if (thread.environmentId !== environmentId || thread.deletedAt !== null) continue;
    const owner =
      ownerByThreadId.get(thread.id) ??
      crewSourceIds(thread)
        .map((id) => ownerByThreadId.get(id))
        .find((id) => id !== undefined);
    if (owner === undefined) continue;
    for (const at of [thread.latestUserMessageAt, thread.latestRun?.completedAt]) {
      if (at != null && at > lastMessageAt.get(owner)!) lastMessageAt.set(owner, at);
    }
  }
  const recent = [...bots].sort((left, right) =>
    lastMessageAt.get(right.id)!.localeCompare(lastMessageAt.get(left.id)!),
  );
  if (sortOrder === "recent") return recent;
  const rank = new Map(manualOrder.map((id, index) => [id, index]));
  return [...recent].sort(
    (left, right) =>
      (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
      (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER),
  );
}

/** The bot ids in `order` with `botId` moved one place up (-1) or down (1). */
export function moveBot(
  order: ReadonlyArray<string>,
  botId: string,
  direction: -1 | 1,
): ReadonlyArray<string> {
  const from = order.indexOf(botId);
  const to = from + direction;
  if (from === -1 || to < 0 || to >= order.length) return order;
  const moved = [...order];
  moved.splice(from, 1);
  moved.splice(to, 0, botId);
  return moved;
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
