import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  botCrewThreads,
  botOpenChatThreads,
  moveInBotSidebar,
  sortBotSidebar,
} from "@t3tools/client-runtime/state/bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotFolder } from "@t3tools/contracts/bot";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useState } from "react";

import { BotAvatar } from "~/bots/BotAvatar";
import { openBotDialog } from "~/bots/BotDialog";
import { openBotFolderDialog } from "~/bots/BotFolderDialog";
import { useBots, useDeleteBot, useDeleteBotFolder } from "~/bots/useBots";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { readProjects, useQuietThreadShells } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams, isThreadRoutePathname } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { canShareWithGuestAtom } from "../chat/guestShareAvailability";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebarMobile,
} from "../ui/sidebar";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import {
  RelativeTimeLabel,
  ThreadTopStatusLabel,
  resolveSidebarThreadStatus,
  resolveThreadStatusPresentation,
} from "./SidebarThreadRow";

const SECTION_COLLAPSED_KEY = "t3code:sidebar-bots-collapsed";
const FOLDERS_COLLAPSED_KEY = "t3code:sidebar-bot-folders-collapsed";
const CollapsedFolders = Schema.Array(Schema.String);
const NO_COLLAPSED_FOLDERS: ReadonlyArray<string> = [];
/** Chats and crew threads a bot shows before "Show more". */
const VISIBLE_CREW = 3;

const activityAt = (thread: EnvironmentThreadShell | undefined, bot: Bot) =>
  thread?.latestUserMessageAt ?? thread?.updatedAt ?? bot.updatedAt;

/**
 * A thread's status as the thread list shows it (Working with its timer, Approval, Failed,
 * Done...), or its last activity time when it has none. Crew rows keep Done after the first
 * visit: a finished subagent stays marked until it settles and leaves the list.
 */
function BotThreadStatus(props: {
  readonly thread: EnvironmentThreadShell;
  readonly crew: boolean;
  readonly fallbackAt: string;
}) {
  const { thread, crew } = props;
  const gt = useGT();
  const localLastVisitedAt = useUiStateStore(
    (state) =>
      state.threadLastVisitedAtById[
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
      ],
  );
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const { status, topStatus } = resolveSidebarThreadStatus(thread, lastVisitedAt, null, gt);
  const shown =
    topStatus ??
    (crew && status === "ready" && thread.latestRun?.status === "completed"
      ? resolveThreadStatusPresentation(gt, { status, goal: false, woke: false, unread: true })
      : null);
  if (shown === null) return <RelativeTimeLabel timestamp={props.fallbackAt} />;
  return <ThreadTopStatusLabel topStatus={shown} status={status} thread={thread} />;
}

/** The Bots section above the thread list: each bot's main thread with its crew under it. */
export function SidebarBots() {
  const gt = useGT();
  const { environmentId, bots, folders } = useBots();
  const threads = useQuietThreadShells();
  const sortOrder = useClientSettings((settings) => settings.sidebarBotSortOrder);
  const botOrder = useUiStateStore((state) => state.botOrder);
  const [collapsed, setCollapsed] = useLocalStorage(SECTION_COLLAPSED_KEY, false, Schema.Boolean);
  const [collapsedFolders, setCollapsedFolders] = useLocalStorage(
    FOLDERS_COLLAPSED_KEY,
    NO_COLLAPSED_FOLDERS,
    CollapsedFolders,
  );
  if (environmentId === null) return null;
  const entries = sortBotSidebar(bots, folders, environmentId, threads, sortOrder, botOrder);
  // Moving a row while sorted by recent starts a manual order from what the list shows.
  const move = (id: string, direction: -1 | 1) => {
    useUiStateStore.getState().setBotOrder(moveInBotSidebar(entries, id, direction));
    if (sortOrder !== "manual") void updateClientSettings({ sidebarBotSortOrder: "manual" });
  };
  const toggleFolder = (folderId: string) =>
    setCollapsedFolders((current) =>
      current.includes(folderId) ? current.filter((id) => id !== folderId) : [...current, folderId],
    );
  const botRow = (bot: Bot, index: number, siblings: number) => (
    <BotRow
      key={bot.id}
      bot={bot}
      folders={folders}
      environmentId={environmentId}
      threads={threads}
      canMoveUp={index > 0}
      canMoveDown={index < siblings - 1}
      onMove={(direction) => move(bot.id, direction)}
    />
  );

  return (
    <SidebarGroup>
      <div className="flex h-7 items-center gap-1 pr-1 pl-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 transition-transform", !collapsed && "rotate-90")}
          />
          <span className="truncate">
            <T>Bots</T>
          </span>
          {bots.length > 0 ? (
            <span className="text-sidebar-muted-foreground/70 tabular-nums">{bots.length}</span>
          ) : null}
        </button>
        <button
          type="button"
          aria-label={gt`New folder`}
          onClick={() => openBotFolderDialog({ kind: "create", environmentId })}
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <FolderPlusIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={gt`New bot`}
          onClick={() => openBotDialog({ kind: "create", environmentId })}
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <PlusIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {collapsed ? null : bots.length === 0 && folders.length === 0 ? (
        <button
          type="button"
          onClick={() => openBotDialog({ kind: "create", environmentId })}
          className="mx-2 mb-1 cursor-pointer rounded-md border border-dashed border-sidebar-border px-2 py-1.5 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          <T>Create a bot to keep one long-running thread with its own memory.</T>
        </button>
      ) : (
        <SidebarMenu>
          {entries.map((entry, index) =>
            entry.kind === "bot" ? (
              botRow(entry.bot, index, entries.length)
            ) : (
              <BotFolderRow
                key={entry.folder.id}
                folder={entry.folder}
                count={entry.bots.length}
                environmentId={environmentId}
                collapsed={collapsedFolders.includes(entry.folder.id)}
                onToggle={() => toggleFolder(entry.folder.id)}
                canMoveUp={index > 0}
                canMoveDown={index < entries.length - 1}
                onMove={(direction) => move(entry.folder.id, direction)}
              >
                {entry.bots.map((bot, botIndex) => botRow(bot, botIndex, entry.bots.length))}
              </BotFolderRow>
            ),
          )}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}

/** A folder in the Bots section: a collapsible group of bots with its own memory. */
function BotFolderRow(props: {
  readonly folder: BotFolder;
  readonly count: number;
  readonly environmentId: EnvironmentId;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onMove: (direction: -1 | 1) => void;
  readonly children: React.ReactNode;
}) {
  const { folder, environmentId } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const deleteFolder = useDeleteBotFolder();
  const openFolderMenu = (event: ReactMouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const canOperate = readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "rename", label: gt`Rename…`, icon: "pencil", disabled: !canOperate },
            { id: "memory", label: gt`Edit memory…`, icon: "text-search" },
            {
              id: "move-up",
              label: gt`Move up`,
              icon: "arrow-up",
              separatorBefore: true,
              disabled: !props.canMoveUp,
            },
            {
              id: "move-down",
              label: gt`Move down`,
              icon: "arrow-down",
              disabled: !props.canMoveDown,
            },
            {
              id: "delete",
              label: gt`Delete folder…`,
              icon: "trash",
              destructive: true,
              separatorBefore: true,
              disabled: !canOperate,
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure") return;
      switch (clicked.value) {
        case "rename":
          openBotFolderDialog({ kind: "rename", environmentId, folder });
          return;
        case "memory":
          if (isMobile) setOpenMobile(false);
          void navigate({ to: "/bots", search: { folder: folder.id } });
          return;
        case "move-up":
          props.onMove(-1);
          return;
        case "move-down":
          props.onMove(1);
          return;
        case "delete":
          await deleteFolder(environmentId, folder);
          return;
      }
    })();
  };

  return (
    <SidebarMenuItem>
      <button
        type="button"
        aria-expanded={!props.collapsed}
        onClick={props.onToggle}
        onKeyDown={openContextMenuFromKeyboard}
        onContextMenu={openFolderMenu}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-sidebar-row-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="relative flex size-5 shrink-0 items-center justify-center text-sidebar-muted-foreground">
          <FolderIcon aria-hidden className="size-4" />
        </span>
        <span
          className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground"
          dir={textDirection(folder.name)}
        >
          {folder.name}
        </span>
        <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
          {props.count}
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform",
            !props.collapsed && "rotate-90",
          )}
        />
      </button>
      {props.collapsed ? null : props.count === 0 ? (
        <p className="ml-9 py-1 pr-2 text-xs text-sidebar-muted-foreground">
          <T>Right-click a bot and choose Move to folder.</T>
        </p>
      ) : (
        <div className="mt-1 ml-4.5 border-l border-sidebar-border pl-1">
          <SidebarMenu>{props.children}</SidebarMenu>
        </div>
      )}
    </SidebarMenuItem>
  );
}

function BotRow(props: {
  readonly bot: Bot;
  readonly folders: ReadonlyArray<BotFolder>;
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onMove: (direction: -1 | 1) => void;
}) {
  const { bot, environmentId, threads } = props;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const deleteBot = useDeleteBot();
  const updateBot = useAtomCommand(serverEnvironment.updateBot, { label: "bot move to folder" });
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) =>
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to copy path`,
          description: thrownErrorMessage(error, m) ?? gt`An error occurred.`,
        }),
      ),
  });
  const [showAllCrew, setShowAllCrew] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const newChat = useAtomCommand(serverEnvironment.newBotChat, { label: "bot new chat" });
  const main = threads.find(
    (thread) => thread.environmentId === environmentId && thread.id === bot.mainThreadId,
  );
  // Separate chats first, then the crew they and the main thread spawned.
  const chatIds = new Set(bot.chats.map((chat) => chat.threadId));
  const crew = [
    ...botOpenChatThreads(bot, environmentId, threads),
    ...botCrewThreads(bot, environmentId, threads),
  ];
  const shownCrew = showAllCrew ? crew : crew.slice(0, VISIBLE_CREW);
  const open = (threadId: ThreadId) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId }),
    });
  };
  const startChat = async () => {
    setStartingChat(true);
    const result = await newChat({ environmentId, input: { id: bot.id } });
    setStartingChat(false);
    if (result._tag === "Success") open(result.value.threadId);
  };
  const openSettings = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/bots", search: { bot: bot.id } });
  };
  // The bot row stands for the bot, so its menu acts on the bot rather than its main thread.
  const openBotMenu = (event: ReactMouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const workspaceRoot = readProjects().find(
      (project) => project.environmentId === environmentId && project.id === bot.projectId,
    )?.workspaceRoot;
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const canOperate = readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
    void (async () => {
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "edit", label: gt`Edit bot…`, icon: "pencil", disabled: !canOperate },
            {
              id: "copy-path",
              label: gt`Copy path`,
              icon: "folder",
              disabled: workspaceRoot === undefined,
            },
            {
              id: "move-to-folder",
              label: gt`Move to folder`,
              icon: "folder-tree",
              disabled: !canOperate,
              children: [
                ...props.folders.map((folder) => ({
                  id: `folder:${folder.id}`,
                  label: folder.name,
                  icon: "folder",
                  checked: bot.folderId === folder.id,
                })),
                {
                  id: "new-folder",
                  label: gt`New folder…`,
                  icon: "folder-plus",
                  separatorBefore: props.folders.length > 0,
                },
                ...(bot.folderId === null
                  ? []
                  : [
                      {
                        id: "remove-from-folder",
                        label: gt`Remove from folder`,
                        icon: "ungroup",
                        separatorBefore: true,
                      },
                    ]),
              ],
            },
            {
              id: "move-up",
              label: gt`Move up`,
              icon: "arrow-up",
              separatorBefore: true,
              disabled: !props.canMoveUp,
            },
            {
              id: "move-down",
              label: gt`Move down`,
              icon: "arrow-down",
              disabled: !props.canMoveDown,
            },
            {
              id: "delete",
              label: gt`Delete bot…`,
              icon: "trash",
              destructive: true,
              separatorBefore: true,
              disabled: !canOperate,
            },
          ],
          position,
          source,
        ),
      );
      if (clicked._tag === "Failure") return;
      const folder = props.folders.find((candidate) => `folder:${candidate.id}` === clicked.value);
      if (folder !== undefined) {
        if (folder.id !== bot.folderId)
          await updateBot({ environmentId, input: { id: bot.id, folderId: folder.id } });
        return;
      }
      switch (clicked.value) {
        case "edit":
          openBotDialog({ kind: "edit", environmentId, bot });
          return;
        case "new-folder":
          openBotFolderDialog({ kind: "create", environmentId, bot });
          return;
        case "remove-from-folder":
          await updateBot({ environmentId, input: { id: bot.id, folderId: null } });
          return;
        case "copy-path":
          if (workspaceRoot !== undefined) {
            copyPathToClipboard(workspaceRoot, { path: workspaceRoot });
          }
          return;
        case "move-up":
          props.onMove(-1);
          return;
        case "move-down":
          props.onMove(1);
          return;
        case "delete":
          await deleteBot(environmentId, bot);
          return;
      }
    })();
  };
  const mainActive = isThreadRoutePathname(pathname, {
    environmentId,
    threadId: bot.mainThreadId,
  });

  return (
    <SidebarMenuItem>
      <div
        className={cn(
          "group/bot flex h-8 items-center gap-2 rounded-lg px-2 text-sm hover:bg-sidebar-row-hover",
          mainActive && "bg-sidebar-row-selected",
        )}
        onContextMenu={openBotMenu}
      >
        <button
          type="button"
          onClick={() => open(bot.mainThreadId)}
          onKeyDown={openContextMenuFromKeyboard}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-hidden"
        >
          <BotAvatar bot={bot} />
          <span
            className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground"
            dir={textDirection(bot.name)}
          >
            {bot.name}
          </span>
          <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
            {main === undefined ? (
              <RelativeTimeLabel timestamp={bot.updatedAt} />
            ) : (
              <BotThreadStatus thread={main} crew={false} fallbackAt={activityAt(main, bot)} />
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label={gt`New chat with ${bot.name}`}
          disabled={startingChat}
          onClick={() => void startChat()}
          className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground group-hover/bot:flex hover:text-sidebar-foreground focus-visible:flex disabled:opacity-50"
        >
          <MessageSquarePlusIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={gt`Bot settings for ${bot.name}`}
          onClick={openSettings}
          className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground group-hover/bot:flex hover:text-sidebar-foreground focus-visible:flex"
        >
          <Settings2Icon aria-hidden className="size-3.5" />
        </button>
      </div>
      {crew.length > 0 ? (
        <SidebarMenuSub className="mr-0 ml-4.5">
          {shownCrew.map((thread) => (
            <BotThreadRow
              key={thread.id}
              thread={thread}
              chat={chatIds.has(thread.id)}
              active={isThreadRoutePathname(pathname, { environmentId, threadId: thread.id })}
              onOpen={() => open(thread.id)}
            />
          ))}
          {crew.length > VISIBLE_CREW ? (
            <SidebarMenuSubItem>
              <button
                type="button"
                onClick={() => setShowAllCrew((value) => !value)}
                className="h-6 cursor-pointer px-2 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
              >
                {showAllCrew ? gt`Show less` : gt`Show ${crew.length - VISIBLE_CREW} more`}
              </button>
            </SidebarMenuSubItem>
          ) : null}
        </SidebarMenuSub>
      ) : null}
    </SidebarMenuItem>
  );
}

/** A bot's chat or crew thread, with the same right-click menu as the thread's own header. */
function BotThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly chat: boolean;
  readonly active: boolean;
  readonly onOpen: () => void;
}) {
  const { thread, chat } = props;
  const gt = useGT();
  const { openMenu } = useThreadActionMenu({
    threadRef: scopeThreadRef(thread.environmentId, thread.id),
    projectCwd: null,
    canShareWithGuest: useAtomValue(canShareWithGuestAtom(thread.environmentId)),
  });
  return (
    // The sub list's right padding would end crew rows short of the bot row; this
    // lines their status and time up with the bot's.
    <SidebarMenuSubItem className="-mr-2.5">
      <SidebarMenuSubButton
        size="sm"
        isActive={props.active}
        render={
          <button
            type="button"
            onClick={props.onOpen}
            onKeyDown={openContextMenuFromKeyboard}
            onContextMenu={(event) => {
              event.preventDefault();
              openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
            }}
          />
        }
        className="w-full"
      >
        {chat ? (
          <MessageSquareIcon
            aria-label={gt`Chat`}
            className="size-3 shrink-0 text-sidebar-muted-foreground"
          />
        ) : null}
        <span className="min-w-0 flex-1 truncate text-left" dir={textDirection(thread.title)}>
          {thread.title}
        </span>
        <span className="shrink-0 text-sidebar-muted-foreground tabular-nums">
          <BotThreadStatus
            thread={thread}
            crew={!chat}
            fallbackAt={thread.latestUserMessageAt ?? thread.updatedAt}
          />
        </span>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  );
}
