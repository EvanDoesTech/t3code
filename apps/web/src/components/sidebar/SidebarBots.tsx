import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { botCrewThreads, botOpenChatThreads } from "@t3tools/client-runtime/state/bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/contracts/bot";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ChevronRightIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import { BotAvatar } from "~/bots/BotAvatar";
import { openBotDialog } from "~/bots/BotDialog";
import { useBots } from "~/bots/useBots";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useQuietThreadShells } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams, isThreadRoutePathname } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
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
  const { environmentId, bots } = useBots();
  const threads = useQuietThreadShells();
  const [collapsed, setCollapsed] = useLocalStorage(SECTION_COLLAPSED_KEY, false, Schema.Boolean);
  if (environmentId === null) return null;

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
          aria-label={gt`New bot`}
          onClick={() => openBotDialog({ kind: "create", environmentId })}
          className="flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <PlusIcon aria-hidden className="size-3.5" />
        </button>
      </div>
      {collapsed ? null : bots.length === 0 ? (
        <button
          type="button"
          onClick={() => openBotDialog({ kind: "create", environmentId })}
          className="mx-2 mb-1 cursor-pointer rounded-md border border-dashed border-sidebar-border px-2 py-1.5 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
        >
          <T>Create a bot to keep one long-running thread with its own memory.</T>
        </button>
      ) : (
        <SidebarMenu>
          {bots.map((bot) => (
            <BotRow key={bot.id} bot={bot} environmentId={environmentId} threads={threads} />
          ))}
        </SidebarMenu>
      )}
    </SidebarGroup>
  );
}

function BotRow(props: {
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const { bot, environmentId, threads } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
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
      >
        <button
          type="button"
          onClick={() => open(bot.mainThreadId)}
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
          onClick={() => {
            if (isMobile) setOpenMobile(false);
            void navigate({ to: "/bots", search: { bot: bot.id } });
          }}
          className="hidden size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground group-hover/bot:flex hover:text-sidebar-foreground focus-visible:flex"
        >
          <Settings2Icon aria-hidden className="size-3.5" />
        </button>
      </div>
      {crew.length > 0 ? (
        <SidebarMenuSub className="mr-0 ml-4.5">
          {shownCrew.map((thread) => (
            // The sub list's right padding would end crew rows short of the bot row; this
            // lines their status and time up with the bot's.
            <SidebarMenuSubItem key={thread.id} className="-mr-2.5">
              <SidebarMenuSubButton
                size="sm"
                isActive={isThreadRoutePathname(pathname, { environmentId, threadId: thread.id })}
                render={<button type="button" onClick={() => open(thread.id)} />}
                className="w-full"
              >
                {chatIds.has(thread.id) ? (
                  <MessageSquareIcon
                    aria-label={gt`Chat`}
                    className="size-3 shrink-0 text-sidebar-muted-foreground"
                  />
                ) : null}
                <span
                  className="min-w-0 flex-1 truncate text-left"
                  dir={textDirection(thread.title)}
                >
                  {thread.title}
                </span>
                <span className="shrink-0 text-sidebar-muted-foreground tabular-nums">
                  <BotThreadStatus
                    thread={thread}
                    crew={!chatIds.has(thread.id)}
                    fallbackAt={thread.latestUserMessageAt ?? thread.updatedAt}
                  />
                </span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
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
