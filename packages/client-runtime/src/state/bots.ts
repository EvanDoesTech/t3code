import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotFolder } from "@t3tools/contracts/bot";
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

type SortableBot = Pick<Bot, "id" | "mainThreadId" | "chats" | "createdAt">;

/** When each bot's threads last had a user message or finished reply, or when it was made. */
function botLastActivity(
  bots: ReadonlyArray<SortableBot>,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<BotActivityThread>,
): ReadonlyMap<string, string> {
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
  return lastMessageAt;
}

/** Most recent first, then, for "manual", by rank in the saved order; unranked ones go last. */
function orderBy<T>(
  items: ReadonlyArray<T>,
  idOf: (item: T) => string,
  atOf: (item: T) => string,
  sortOrder: SidebarBotSortOrder,
  manualOrder: ReadonlyArray<string>,
): T[] {
  const recent = [...items].sort((left, right) => atOf(right).localeCompare(atOf(left)));
  if (sortOrder === "recent") return recent;
  const rank = new Map(manualOrder.map((id, index) => [id, index]));
  return recent.sort(
    (left, right) =>
      (rank.get(idOf(left)) ?? Number.MAX_SAFE_INTEGER) -
      (rank.get(idOf(right)) ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * Bots in the Bots section's order. "recent" puts first the bot whose threads (main thread,
 * separate chats and crew, settled or not) last had a user message or finished reply; a bot with
 * none sorts by when it was made. "manual" follows the saved order of bot ids, with bots it does
 * not name after them, most recent first.
 */
export function sortBots<B extends SortableBot>(
  bots: ReadonlyArray<B>,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<BotActivityThread>,
  sortOrder: SidebarBotSortOrder,
  manualOrder: ReadonlyArray<string>,
): ReadonlyArray<B> {
  const at = botLastActivity(bots, environmentId, threads);
  return orderBy(
    bots,
    (bot) => bot.id,
    (bot) => at.get(bot.id)!,
    sortOrder,
    manualOrder,
  );
}

export type BotSidebarEntry<B, F> =
  | { readonly kind: "bot"; readonly bot: B }
  | { readonly kind: "folder"; readonly folder: F; readonly bots: ReadonlyArray<B> };

/**
 * The Bots section's rows: folders with their bots, and bots in no folder, side by side at the
 * top level. Bots sort within their folder as `sortBots` does. "recent" puts a folder where its
 * most recent bot would be (an empty one by when it was made); "manual" ranks folder ids and bot
 * ids in the one saved order, so a folder moves among the top-level rows like a bot.
 */
export function sortBotSidebar<
  B extends SortableBot & Pick<Bot, "folderId">,
  F extends Pick<BotFolder, "id" | "createdAt">,
>(
  bots: ReadonlyArray<B>,
  folders: ReadonlyArray<F>,
  environmentId: EnvironmentId,
  threads: ReadonlyArray<BotActivityThread>,
  sortOrder: SidebarBotSortOrder,
  manualOrder: ReadonlyArray<string>,
): ReadonlyArray<BotSidebarEntry<B, F>> {
  const at = botLastActivity(bots, environmentId, threads);
  const sorted = orderBy(
    bots,
    (bot) => bot.id,
    (bot) => at.get(bot.id)!,
    sortOrder,
    manualOrder,
  );
  const folderIds = new Set(folders.map((folder) => folder.id));
  const rows: Array<{
    readonly id: string;
    readonly at: string;
    readonly entry: BotSidebarEntry<B, F>;
  }> = [
    ...folders.map((folder) => {
      const inFolder = sorted.filter((bot) => bot.folderId === folder.id);
      const folderAt = inFolder.reduce((max, bot) => {
        const botAt = at.get(bot.id)!;
        return botAt > max ? botAt : max;
      }, folder.createdAt);
      return {
        id: folder.id,
        at: folderAt,
        entry: { kind: "folder", folder, bots: inFolder } as const,
      };
    }),
    // A bot whose folder is gone, as after another client deleted it, shows at the top level.
    ...sorted
      .filter((bot) => bot.folderId === null || !folderIds.has(bot.folderId))
      .map((bot) => ({ id: bot.id, at: at.get(bot.id)!, entry: { kind: "bot", bot } as const })),
  ];
  return orderBy(
    rows,
    (row) => row.id,
    (row) => row.at,
    sortOrder,
    manualOrder,
  ).map((row) => row.entry);
}

/**
 * The saved order after moving `id` (a bot or folder id) one place up (-1) or down (1) among the
 * rows beside it: top-level rows, or the bots in its folder. Every row's id is saved, so the
 * order then holds whatever the list showed.
 */
export function moveInBotSidebar(
  entries: ReadonlyArray<BotSidebarEntry<Pick<Bot, "id">, Pick<BotFolder, "id">>>,
  id: string,
  direction: -1 | 1,
): ReadonlyArray<string> {
  const entryId = (entry: (typeof entries)[number]) =>
    entry.kind === "bot" ? entry.bot.id : entry.folder.id;
  const top = moveBot(entries.map(entryId), id, direction);
  const byId = new Map<string, (typeof entries)[number]>(
    entries.map((entry) => [entryId(entry), entry]),
  );
  return top.flatMap((topId) => {
    const entry = byId.get(topId)!;
    if (entry.kind === "bot") return [topId];
    return [
      topId,
      ...moveBot(
        entry.bots.map((bot) => bot.id),
        id,
        direction,
      ),
    ];
  });
}

/** A row the Bots section lists: a folder, or a bot with the folder it shows in. */
export type BotSidebarRow =
  | { readonly kind: "folder"; readonly id: string }
  | { readonly kind: "bot"; readonly id: string; readonly folderId: string | null };

/** The rows the Bots section lists, top to bottom. Bots in a collapsed folder are left out. */
export function botSidebarRows(
  entries: ReadonlyArray<BotSidebarEntry<Pick<Bot, "id">, Pick<BotFolder, "id">>>,
  collapsed: (folderId: string) => boolean,
): ReadonlyArray<BotSidebarRow> {
  return entries.flatMap((entry): ReadonlyArray<BotSidebarRow> => {
    if (entry.kind === "bot") return [{ kind: "bot", id: entry.bot.id, folderId: null }];
    const folderId = entry.folder.id;
    return [
      { kind: "folder", id: folderId },
      ...(collapsed(folderId)
        ? []
        : entry.bots.map((bot) => ({ kind: "bot" as const, id: bot.id, folderId }))),
    ];
  });
}

const inFolder = (row: BotSidebarRow | undefined, folderId: string) =>
  row?.kind === "bot" && row.folderId === folderId;

/**
 * The row a dragged folder sorts against while over `overId`. Folders never go inside folders, so
 * over another folder or its bots it takes that whole folder's place: its heading when moving up,
 * its last listed row when moving down.
 */
export function botSidebarFolderDragTarget(
  rows: ReadonlyArray<BotSidebarRow>,
  activeId: string,
  overId: string,
): string {
  const activeIndex = rows.findIndex((row) => row.id === activeId);
  const overIndex = rows.findIndex((row) => row.id === overId);
  const over = rows[overIndex];
  if (over === undefined) return overId;
  const host = over.kind === "folder" ? over.id : over.folderId;
  if (host === null || host === activeId) return overId;
  if (overIndex < activeIndex) return host;
  let last = rows.findIndex((row) => row.id === host);
  while (inFolder(rows[last + 1], host)) last += 1;
  return rows[last]!.id;
}

/**
 * The saved order and the bot's folder after dropping `activeId` on a row, or `into` a folder (at
 * its end). A bot under a folder's heading or between its bots joins it; below its last bot, it
 * stays only if it was already in. Null when the drop changes nothing.
 */
export function dropInBotSidebar(
  entries: ReadonlyArray<BotSidebarEntry<Pick<Bot, "id">, Pick<BotFolder, "id">>>,
  rows: ReadonlyArray<BotSidebarRow>,
  activeId: string,
  over: { readonly id: string; readonly into: boolean },
): { readonly order: ReadonlyArray<string>; readonly folderId: string | null } | null {
  const activeIndex = rows.findIndex((row) => row.id === activeId);
  const active = rows[activeIndex];
  if (active === undefined) return null;
  const own = active.kind === "bot" ? active.folderId : null;
  const top: string[] = [];
  const members = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.kind === "bot") {
      if (entry.bot.id !== activeId) top.push(entry.bot.id);
      continue;
    }
    if (entry.folder.id !== activeId) top.push(entry.folder.id);
    members.set(
      entry.folder.id,
      entry.bots.map((bot) => bot.id).filter((id) => id !== activeId),
    );
  }
  const flatten = (order: ReadonlyArray<string>) =>
    order.flatMap((id) => [id, ...(members.get(id) ?? [])]);
  const before = flatten(
    entries.map((entry) => (entry.kind === "bot" ? entry.bot.id : entry.folder.id)),
  );

  let folderId: string | null;
  if (over.into) {
    if (active.kind !== "bot" || !members.has(over.id)) return null;
    folderId = over.id;
    members.get(folderId)!.push(activeId);
  } else {
    const overId =
      active.kind === "folder" ? botSidebarFolderDragTarget(rows, activeId, over.id) : over.id;
    const overIndex = rows.findIndex((row) => row.id === overId);
    if (overIndex === -1) return null;
    const moved = rows.filter((row) => row.id !== activeId);
    moved.splice(overIndex, 0, active);
    const prior = moved[overIndex - 1];
    const next = moved[overIndex + 1];
    folderId =
      active.kind === "folder" || overIndex === activeIndex
        ? own
        : prior?.kind === "folder"
          ? prior.id
          : prior?.kind === "bot" &&
              prior.folderId !== null &&
              (inFolder(next, prior.folderId) || prior.folderId === own)
            ? prior.folderId
            : null;
    const later = moved.slice(overIndex + 1);
    if (folderId === null) {
      const nextTop = later.find((row) => row.kind === "folder" || row.folderId === null);
      const at = nextTop === undefined ? -1 : top.indexOf(nextTop.id);
      top.splice(at === -1 ? top.length : at, 0, activeId);
    } else {
      const list = members.get(folderId)!;
      const nextMember = later.find((row) => inFolder(row, folderId!));
      const at = nextMember === undefined ? -1 : list.indexOf(nextMember.id);
      // Right under a collapsed folder's heading, the bot goes first among the bots it hides.
      list.splice(at !== -1 ? at : prior?.kind === "folder" ? 0 : list.length, 0, activeId);
    }
  }
  const order = flatten(top);
  if (folderId === own && order.every((id, index) => id === before[index])) return null;
  return { order, folderId };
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

const titleOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Projects in title order, ignoring case, with "app2" before "app10". */
export function sortProjectsByTitle<P extends { readonly title: string }>(
  projects: ReadonlyArray<P>,
): ReadonlyArray<P> {
  return [...projects].sort((left, right) => titleOrder.compare(left.title, right.title));
}
