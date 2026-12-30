import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_MEMORY_ARCHIVE_TOPIC,
  BOT_MEMORY_INDEX_LINE_CAP,
  BOT_MEMORY_MAX_LENGTH,
  BOT_TOPIC_NAME_PATTERN,
  type Bot,
  type BotFolder,
  type BotFolderId,
  type BotMemoryEdit,
  type BotMemoryFile,
  type BotSharedMemory,
  type BotTidyUpEvery,
} from "@t3tools/contracts/bot";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, Var, part, plural, useGT, useMessages } from "gt-react";
import {
  BotIcon as BotGlyph,
  BrushCleaningIcon,
  FileTextIcon,
  FolderIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  ShrinkIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { RelativeTimeLabel } from "../components/sidebar/SidebarThreadRow";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarInset } from "../components/ui/sidebar";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../components/WorkspacePageContainer";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { requestConfirmDialog } from "../confirmDialog";
import { isElectron } from "../env";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotAvatar } from "./BotAvatar";
import { openBotDialog } from "./BotDialog";
import { openBotFolderDialog } from "./BotFolderDialog";
import { useBots, useDeleteBot, useDeleteBotFolder } from "./useBots";

export interface BotsSearch {
  readonly bot?: string;
  readonly folder?: string;
}

/**
 * Every bot, or one bot's memory and settings when `?bot=` names it, or one folder's memory when
 * `?folder=` does.
 */
export function BotPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as BotsSearch;
  const { environmentId, bots, folders, shared } = useBots();
  const folder =
    search.bot === undefined
      ? (folders.find((candidate) => candidate.id === search.folder) ?? null)
      : null;
  const bot = bots.find((candidate) => candidate.id === search.bot) ?? null;
  const botFolder =
    bot === null ? null : (folders.find((candidate) => candidate.id === bot.folderId) ?? null);
  const current = bot ?? folder;

  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current={current === null}>
              {current === null ? (
                <h1 className="truncate">
                  <T>Bots</T>
                </h1>
              ) : (
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/bots", search: {} })}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <WorkspaceBreadcrumbText>
                    <T>Bots</T>
                  </WorkspaceBreadcrumbText>
                </button>
              )}
            </WorkspaceBreadcrumbItem>
            {current === null ? null : (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current>
                  <h1 className="truncate" dir={textDirection(current.name)}>
                    {current.name}
                  </h1>
                </WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
          {environmentId === null ? null : (
            <div
              className="flex items-center gap-1 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              <Button
                size="xs"
                variant="outline"
                onClick={() => openBotDialog({ kind: "create", environmentId })}
              >
                <PlusIcon aria-hidden />
                <T>New bot</T>
              </Button>
            </div>
          )}
        </WorkspacePageHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {environmentId === null ? null : bot !== null ? (
            <BotDetail
              key={bot.id}
              environmentId={environmentId}
              bot={bot}
              folder={botFolder}
              shared={shared}
            />
          ) : folder !== null ? (
            <FolderDetail
              key={folder.id}
              environmentId={environmentId}
              folder={folder}
              bots={bots.filter((candidate) => candidate.folderId === folder.id)}
            />
          ) : (
            <BotList environmentId={environmentId} bots={bots} folders={folders} />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function BotList(props: {
  readonly environmentId: EnvironmentId;
  readonly bots: readonly Bot[];
  readonly folders: readonly BotFolder[];
}) {
  const navigate = useNavigate();
  const projects = useProjects();
  if (props.bots.length === 0) {
    return (
      <WorkspacePageContainer>
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
          <BotGlyph aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            <T>
              A bot is one long-running thread in a project, with a memory it keeps between
              conversations. Threads it spawns follow its crew memory, and bots can edit each
              other's memory or message each other.
            </T>
          </p>
          <Button
            size="sm"
            onClick={() => openBotDialog({ kind: "create", environmentId: props.environmentId })}
          >
            <PlusIcon aria-hidden />
            <T>Create a bot</T>
          </Button>
        </div>
      </WorkspacePageContainer>
    );
  }
  return (
    <WorkspacePageContainer>
      <ul className="flex flex-col divide-y rounded-lg border">
        {props.bots.map((bot) => {
          const project = projects.find(
            (candidate) =>
              candidate.environmentId === props.environmentId && candidate.id === bot.projectId,
          );
          const folder = props.folders.find((candidate) => candidate.id === bot.folderId);
          return (
            <li key={bot.id}>
              <button
                type="button"
                onClick={() => void navigate({ to: "/bots", search: { bot: bot.id } })}
                className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-accent"
              >
                <BotAvatar bot={bot} className="size-8 text-sm" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium" dir={textDirection(bot.name)}>
                    {bot.name}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {project?.title ?? bot.projectId}
                    {folder === undefined ? null : ` · ${folder.name}`}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </WorkspacePageContainer>
  );
}

/** One folder: its memory, which every bot in it loads, and the bots in it. */
function FolderDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: BotFolder;
  readonly bots: readonly Bot[];
}) {
  const { environmentId, folder } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const deleteFolder = useDeleteBotFolder();
  const remove = async () => {
    if (await deleteFolder(environmentId, folder)) void navigate({ to: "/bots", search: {} });
  };
  return (
    <WorkspacePageContainer width="wide">
      <section className="flex flex-wrap items-center gap-4">
        <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FolderIcon aria-hidden className="size-6" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-lg font-semibold" dir={textDirection(folder.name)}>
            {folder.name}
          </span>
          <span className="truncate text-sm text-muted-foreground">
            {gt`${plural({ count: props.bots.length }, { one: part`${{ count: props.bots.length }} bot`, other: part`${{ count: props.bots.length }} bots` })}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => openBotFolderDialog({ kind: "rename", environmentId, folder })}
          >
            <PencilIcon aria-hidden />
            <T>Rename</T>
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Delete folder`}
            onClick={() => void remove()}
          >
            <Trash2Icon aria-hidden />
          </Button>
        </div>
      </section>
      <MemoryEditor
        environmentId={environmentId}
        folderId={folder.id}
        file="folder"
        saved={folder.memory}
        title={gt`Folder memory`}
        description={gt`Every bot in this folder loads this. Their crew threads don't. A bot's own memory wins where they disagree; this wins over shared memory.`}
        placeholder={gt`Rules for the bots in this folder. For example: these bots work on the docs site.`}
      />
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">
          <T>Bots in this folder</T>
        </h2>
        {props.bots.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
            <T>No bots yet. Right-click a bot in the sidebar and choose Move to folder.</T>
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {props.bots.map((bot) => (
              <li key={bot.id}>
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/bots", search: { bot: bot.id } })}
                  className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent"
                >
                  <BotAvatar bot={bot} />
                  <span className="flex-1 truncate" dir={textDirection(bot.name)}>
                    {bot.name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </WorkspacePageContainer>
  );
}

function BotDetail(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly folder: BotFolder | null;
  readonly shared: BotSharedMemory;
}) {
  const { bot, environmentId, folder, shared } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects();
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const compactBot = useAtomCommand(serverEnvironment.compactBot, { label: "bot compact" });
  const deleteBot = useDeleteBot();
  const newChat = useAtomCommand(serverEnvironment.newBotChat, { label: "bot new chat" });
  const [compacting, setCompacting] = useState(false);
  const [startingChat, setStartingChat] = useState(false);

  const openThread = (threadId: ThreadId) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId }),
    });

  const compact = async () => {
    setCompacting(true);
    const result = await compactBot({ environmentId, input: { id: bot.id } });
    setCompacting(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: gt`Compaction queued`,
        description: gt`${bot.name} compacts after its current turn.`,
      });
    }
  };

  const startChat = async () => {
    setStartingChat(true);
    const result = await newChat({ environmentId, input: { id: bot.id } });
    setStartingChat(false);
    if (result._tag === "Success") openThread(result.value.threadId);
  };

  const remove = async () => {
    if (await deleteBot(environmentId, bot)) void navigate({ to: "/bots", search: {} });
  };

  return (
    <WorkspacePageContainer width="wide">
      <section className="flex flex-wrap items-center gap-4">
        <BotAvatar bot={bot} className="size-12 rounded-lg text-xl" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-lg font-semibold" dir={textDirection(bot.name)}>
            {bot.name}
          </span>
          <span className="truncate text-sm text-muted-foreground">
            {project?.title ?? bot.projectId}
            {folder === null ? null : (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={() => void navigate({ to: "/bots", search: { folder: folder.id } })}
                  className="cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  dir={textDirection(folder.name)}
                >
                  {folder.name}
                </button>
              </>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => openThread(bot.mainThreadId)}>
            <MessageSquareIcon aria-hidden />
            <T>Open thread</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={startingChat}
            onClick={() => void startChat()}
          >
            <MessageSquarePlusIcon aria-hidden />
            <T>New chat</T>
          </Button>
          <Button size="sm" variant="outline" disabled={compacting} onClick={() => void compact()}>
            <ShrinkIcon aria-hidden />
            <T>Compact now</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => openBotDialog({ kind: "edit", environmentId, bot })}
          >
            <PencilIcon aria-hidden />
            <T>Edit</T>
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Delete bot`}
            onClick={() => void remove()}
          >
            <Trash2Icon aria-hidden />
          </Button>
        </div>
      </section>

      <TidyUpCard environmentId={environmentId} bot={bot} />

      <section className="flex flex-col gap-2 rounded-lg border border-dashed p-4">
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file="shared"
          saved={shared.text}
          title={gt`Shared memory (all bots)`}
          description={gt`Every bot and its crew load this, bots you create later too, so saving changes it for all of them. Folder memory and a bot's own memory win where they disagree.`}
          placeholder={gt`Rules every bot should follow. For example: write commit messages in plain English.`}
          compact
        />
      </section>

      {folder === null ? null : (
        <section className="flex flex-col gap-2 rounded-lg border border-dashed p-4">
          <MemoryEditor
            environmentId={environmentId}
            folderId={folder.id}
            file="folder"
            saved={folder.memory}
            title={gt`Folder memory (${folder.name})`}
            description={gt`Every bot in the folder ${folder.name} loads this, so saving changes it for all of them. Their crew threads don't load it. It wins over shared memory; a bot's own memory wins over it.`}
            placeholder={gt`Rules for the bots in this folder. For example: these bots work on the docs site.`}
            compact
          />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file="memory"
          saved={bot.memory}
          title={gt`Memory`}
          description={gt`MEMORY.md. Every chat of the bot loads its first ${{ cap: BOT_MEMORY_INDEX_LINE_CAP }} lines.`}
          placeholder={gt`Preferences, decisions and facts the bot should remember.`}
        />
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file="crew"
          saved={bot.crewMemory}
          title={gt`Crew memory`}
          description={gt`What every thread the bot spawns follows, in any project.`}
          placeholder={gt`For example: in a new worktree, run the Convex setup before anything else.`}
        />
      </div>

      <TopicFiles environmentId={environmentId} bot={bot} />
      <BotChats environmentId={environmentId} bot={bot} onOpen={openThread} />
      <MemoryHistory
        environmentId={environmentId}
        bot={bot}
        changedAt={`${bot.updatedAt} ${shared.updatedAt ?? ""} ${folder?.updatedAt ?? ""}`}
      />
    </WorkspacePageContainer>
  );
}

/** Half-hour start times for the tidy-up, "00:00" to "23:30". */
const TIDY_UP_TIMES = Array.from({ length: 48 }, (_, index) => {
  const hour = String(Math.floor(index / 2)).padStart(2, "0");
  return `${hour}:${index % 2 === 0 ? "00" : "30"}`;
});

const timeLabel = (at: string) => {
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(Date.UTC(2000, 0, 1, hour, minute));
};

function TidyUpCard(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { bot, environmentId } = props;
  const gt = useGT();
  const tidyUp = bot.tidyUp;
  const setting = tidyUp.setting;
  const updateBot = useAtomCommand(serverEnvironment.updateBot, { label: "bot update" });
  const tidyNow = useAtomCommand(serverEnvironment.tidyBotNow, { label: "bot tidy now" });
  const undo = useAtomCommand(serverEnvironment.undoBotTidyUp, { label: "bot tidy undo" });
  const [starting, setStarting] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const times = TIDY_UP_TIMES.includes(setting.at)
    ? TIDY_UP_TIMES
    : [...TIDY_UP_TIMES, setting.at].toSorted();

  const update = (patch: { on?: boolean; every?: BotTidyUpEvery; at?: string }) =>
    void updateBot({ environmentId, input: { id: bot.id, tidyUp: patch } });

  const start = async () => {
    setStarting(true);
    await tidyNow({ environmentId, input: { id: bot.id } });
    setStarting(false);
  };

  const undoLast = async () => {
    setUndoing(true);
    await undo({ environmentId, input: { id: bot.id } });
    setUndoing(false);
  };

  const last = tidyUp.last;
  const filed = last?.filed.reduce((total, entry) => total + entry.count, 0) ?? 0;

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4">
      <label className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            <T>Tidy memory</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>
              The bot reads your chats since the last tidy-up, adds what is worth keeping to
              MEMORY.md, files details into topic files and moves old lines to the archive. It skips
              a night with no new chats.
            </T>
          </span>
        </span>
        <Switch checked={setting.on} onCheckedChange={(checked) => update({ on: checked })} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={setting.every}
          disabled={!setting.on}
          onValueChange={(value) => {
            if (value === "night" || value === "week") update({ every: value });
          }}
        >
          <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={gt`How often`}>
            <SelectValue>{setting.every === "night" ? gt`Each night` : gt`Each week`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="night" label={gt`Each night`}>
              <T>Each night</T>
            </SelectItem>
            <SelectItem value="week" label={gt`Each week`}>
              <T>Each week</T>
            </SelectItem>
          </SelectPopup>
        </Select>
        <Select
          value={setting.at}
          disabled={!setting.on}
          onValueChange={(value) => {
            if (typeof value === "string") update({ at: value });
          }}
        >
          <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={gt`Start time`}>
            <SelectValue>{timeLabel(setting.at)}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {times.map((at) => (
              <SelectItem key={at} value={at} label={timeLabel(at)}>
                {timeLabel(at)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <span className="flex-1" />
        <Button
          size="xs"
          variant="outline"
          disabled={starting || tidyUp.running}
          onClick={() => void start()}
        >
          <BrushCleaningIcon aria-hidden />
          {tidyUp.running ? <T>Tidying...</T> : <T>Tidy now</T>}
        </Button>
      </div>
      {tidyUp.turnedOff !== null ? (
        <p className="text-xs text-destructive">
          <T>
            Tidy-up turned itself off after failing too often: <Var>{tidyUp.turnedOff}</Var>. Turn
            it back on to try again.
          </T>
        </p>
      ) : tidyUp.error !== null ? (
        <p className="text-xs text-destructive">
          <T>
            The last tidy-up failed: <Var>{tidyUp.error}</Var>
          </T>
        </p>
      ) : null}
      {last === null ? (
        tidyUp.lastRunAt === null ? null : (
          <p className="text-xs text-muted-foreground">
            <T>
              Last checked <Var>{<RelativeTimeLabel timestamp={tidyUp.lastRunAt} />}</Var>. Nothing
              needed changing.
            </T>
          </p>
        )
      ) : (
        <div className="flex flex-col gap-2 rounded-md bg-muted/40 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex-1 text-muted-foreground">
              {last.undone ? (
                <T>
                  Tidy-up <Var>{<RelativeTimeLabel timestamp={last.at} />}</Var>, undone.
                </T>
              ) : (
                <T>
                  Last tidy-up <Var>{<RelativeTimeLabel timestamp={last.at} />}</Var>
                </T>
              )}
              {" · "}
              {gt`${plural({ count: last.chats }, { one: part`${{ count: last.chats }} chat read`, other: part`${{ count: last.chats }} chats read` })}`}
            </span>
            {last.undoable && !last.undone ? (
              <Button size="xs" variant="ghost" disabled={undoing} onClick={() => void undoLast()}>
                <Undo2Icon aria-hidden />
                <T>Undo</T>
              </Button>
            ) : null}
          </div>
          {last.undone ? null : (
            <dl className="flex flex-wrap gap-x-4 gap-y-1">
              {[
                { label: gt`Learned`, value: last.learned.length },
                { label: gt`Replaced`, value: last.replaced.length },
                { label: gt`Filed`, value: filed },
                { label: gt`Archived`, value: last.moved },
                { label: gt`Merged`, value: last.merged },
              ].map((entry) => (
                <div key={entry.label} className="flex gap-1">
                  <dt className="text-muted-foreground">{entry.label}</dt>
                  <dd className="font-medium tabular-nums">{entry.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!last.undone && last.learned.length > 0 ? (
            <ul className="flex list-disc flex-col gap-0.5 pl-4">
              {last.learned.map((line) => (
                <li key={line} dir={textDirection(line)}>
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </section>
  );
}

function MemoryEditor(props: {
  readonly environmentId: EnvironmentId;
  /** Whose memory: a bot's, or with `file: "folder"`, a folder's. */
  readonly bot?: Bot;
  readonly folderId?: BotFolderId;
  readonly file: BotMemoryFile;
  readonly topic?: string;
  readonly saved: string;
  readonly title: string;
  readonly description: string;
  readonly placeholder: string;
  readonly compact?: boolean;
  readonly onSaved?: () => void;
}) {
  const gt = useGT();
  const saved = props.saved;
  const [draft, setDraft] = useState(saved);
  const [base, setBase] = useState(saved);
  const [saving, setSaving] = useState(false);
  const setMemory = useAtomCommand(serverEnvironment.setBotMemory, { label: "bot memory save" });
  const updateFolder = useAtomCommand(serverEnvironment.updateBotFolder, {
    label: "bot folder memory save",
  });
  // A bot edit while this is open replaces the text, unless the user has typed since.
  if (saved !== base) {
    setBase(saved);
    if (draft === base) setDraft(saved);
  }
  const dirty = draft !== saved;
  const tooLong = draft.length > BOT_MEMORY_MAX_LENGTH;
  const lines = draft.split("\n").filter((line) => line.trim() !== "").length;
  const overLines = props.file === "memory" && lines > BOT_MEMORY_INDEX_LINE_CAP;

  const save = async () => {
    setSaving(true);
    const result =
      props.folderId !== undefined
        ? await updateFolder({
            environmentId: props.environmentId,
            input: { id: props.folderId, memory: draft },
          })
        : props.bot !== undefined
          ? await setMemory({
              environmentId: props.environmentId,
              input: {
                id: props.bot.id,
                file: props.file,
                text: draft,
                ...(props.topic === undefined ? {} : { topic: props.topic }),
              },
            })
          : null;
    setSaving(false);
    if (result === null) return;
    if (result._tag === "Success") props.onSaved?.();
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate text-sm font-semibold">{props.title}</h2>
          <p className="text-xs text-muted-foreground">{props.description}</p>
        </div>
        <span className="flex shrink-0 flex-col items-end text-xs tabular-nums">
          {props.file === "memory" ? (
            <span className={overLines ? "text-destructive" : "text-muted-foreground"}>
              {gt`${{ lines }} / ${{ cap: BOT_MEMORY_INDEX_LINE_CAP }} lines`}
            </span>
          ) : null}
          <span className={tooLong ? "text-destructive" : "text-muted-foreground"}>
            {draft.length.toLocaleString()} / {BOT_MEMORY_MAX_LENGTH.toLocaleString()}
          </span>
        </span>
      </div>
      <Textarea
        aria-label={props.title}
        value={draft}
        placeholder={props.placeholder}
        onChange={(event) => setDraft(event.target.value)}
        className={props.compact === true ? "min-h-40" : "min-h-64"}
      />
      <div className="flex justify-end gap-2">
        <Button
          size="xs"
          variant="ghost"
          disabled={!dirty || saving}
          onClick={() => setDraft(saved)}
        >
          <T>Revert</T>
        </Button>
        <Button
          size="xs"
          disabled={!dirty || saving || tooLong}
          aria-label={gt`Save ${props.title}`}
          onClick={() => void save()}
        >
          <T>Save</T>
        </Button>
      </div>
    </section>
  );
}

const topicPath = (name: string) => `memory/${name}.md`;

const countLines = (text: string) => text.split("\n").filter((line) => line.trim() !== "").length;

function TopicFiles(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { bot, environmentId } = props;
  const gt = useGT();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const lineCount = (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} line`, other: part`${{ count }} lines` })}`;
  const [newName, setNewName] = useState("");
  const topics = bot.topics.toSorted((left, right) =>
    left.name === BOT_MEMORY_ARCHIVE_TOPIC
      ? 1
      : right.name === BOT_MEMORY_ARCHIVE_TOPIC
        ? -1
        : left.name.localeCompare(right.name),
  );
  const nameTaken = topics.some((topic) => topic.name === newName);
  const nameValid = BOT_TOPIC_NAME_PATTERN.test(newName) && !nameTaken;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <h2 className="text-sm font-semibold">
            <T>Topic files</T>
          </h2>
          <p className="text-xs text-muted-foreground">
            <T>
              Details MEMORY.md points to. The bot reads one when it needs it. The archive holds
              lines tidy-up retired.
            </T>
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setCreating(!creating);
            setNewName("");
          }}
        >
          <PlusIcon aria-hidden />
          <T>New topic</T>
        </Button>
      </div>
      {creating ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">memory/</span>
            <Input
              aria-label={gt`Topic name`}
              value={newName}
              placeholder={gt`deploys`}
              onChange={(event) => setNewName(event.target.value.toLowerCase())}
              className="max-w-56"
              size="sm"
            />
            <span className="text-muted-foreground">.md</span>
          </div>
          {newName !== "" && !nameValid ? (
            <p className="text-xs text-destructive">
              {nameTaken ? (
                <T>That topic file exists.</T>
              ) : (
                <T>Use lowercase letters, numbers and dashes, up to 40 characters.</T>
              )}
            </p>
          ) : null}
          {nameValid ? (
            <MemoryEditor
              environmentId={environmentId}
              bot={bot}
              file="topic"
              topic={newName}
              saved=""
              title={topicPath(newName)}
              description={gt`Saving creates the file.`}
              placeholder={gt`Details on this topic, one fact per line.`}
              compact
              onSaved={() => {
                setOpen(newName);
                setCreating(false);
                setNewName("");
              }}
            />
          ) : null}
        </div>
      ) : null}
      {topics.length === 0 ? (
        creating ? null : (
          <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
            <T>No topic files yet. Tidy-up and the bot create them as MEMORY.md grows.</T>
          </p>
        )
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {topics.map((topic) => (
            <li key={topic.name} className="flex flex-col">
              <button
                type="button"
                onClick={() => setOpen(open === topic.name ? null : topic.name)}
                className="flex cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent"
              >
                <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate font-mono text-xs">{topicPath(topic.name)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {lineCount(countLines(topic.text))}
                </span>
                <span className="w-8 shrink-0 text-right text-xs text-muted-foreground">
                  <RelativeTimeLabel timestamp={topic.updatedAt} />
                </span>
              </button>
              {open === topic.name ? (
                <div className="px-4 pb-3">
                  <MemoryEditor
                    environmentId={environmentId}
                    bot={bot}
                    file="topic"
                    topic={topic.name}
                    saved={topic.text}
                    title={topicPath(topic.name)}
                    description={gt`Saving it empty deletes the file.`}
                    placeholder={gt`Details on this topic, one fact per line.`}
                    compact
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BotChats(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onOpen: (threadId: ThreadId) => void;
}) {
  const { bot, environmentId } = props;
  const gt = useGT();
  const threads = useQuietThreadShells();
  const newMainThread = useAtomCommand(serverEnvironment.newBotMainThread, {
    label: "bot new main thread",
  });
  const [replacing, setReplacing] = useState(false);
  const shell = (threadId: ThreadId) =>
    threads.find((thread) => thread.environmentId === environmentId && thread.id === threadId);
  const rows = [
    { threadId: bot.mainThreadId, main: true, createdAt: bot.createdAt },
    ...bot.chats.map((chat) => ({ ...chat, main: false })),
  ];

  const replaceMain = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Start a new main thread for ${bot.name}? The current one moves to its chats and settles. Memory carries over.`,
    );
    if (confirmed !== true) return;
    setReplacing(true);
    const result = await newMainThread({ environmentId, input: { id: bot.id } });
    setReplacing(false);
    if (result._tag === "Success") props.onOpen(result.value.bot.mainThreadId);
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <h2 className="text-sm font-semibold">
            <T>Chats</T>
          </h2>
          <p className="text-xs text-muted-foreground">
            <T>
              Every chat shares the bot's memory and sees what the others did in the last two days.
              A chat settles after 7 quiet days. The main thread never does.
            </T>
          </p>
        </div>
        <Button size="xs" variant="outline" disabled={replacing} onClick={() => void replaceMain()}>
          <RotateCcwIcon aria-hidden />
          <T>New main thread</T>
        </Button>
      </div>
      <ul className="flex flex-col divide-y rounded-lg border">
        {rows.map((row) => {
          const thread = shell(row.threadId);
          const title = thread?.title ?? gt`Chat`;
          const settled = thread !== undefined && thread.settledOverride === "settled";
          return (
            <li key={row.threadId}>
              <button
                type="button"
                onClick={() => props.onOpen(row.threadId)}
                className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent"
              >
                <MessageSquareIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span
                  className={`flex-1 truncate ${settled ? "text-muted-foreground" : ""}`}
                  dir={textDirection(title)}
                >
                  {title}
                </span>
                {row.main ? (
                  <span className="shrink-0 rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">
                    <T>Main thread</T>
                  </span>
                ) : settled ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    <T>Settled</T>
                  </span>
                ) : null}
                <span className="w-8 shrink-0 text-right text-xs text-muted-foreground">
                  <RelativeTimeLabel
                    timestamp={thread?.latestUserMessageAt ?? thread?.updatedAt ?? row.createdAt}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MemoryHistory(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  /** Changes whenever any memory the bot loads changes. */
  readonly changedAt: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.botHistory({
      environmentId: props.environmentId,
      input: { id: props.bot.id },
    }),
    useMessages(),
  );
  const refreshHistory = useEffectEvent(() => query.refresh());
  const changedAt = props.changedAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- memory edits from agents arrive only as a new bot, folder or shared memory `updatedAt`, so the history is read again then
  useEffect(() => {
    if (changedAt) refreshHistory();
  }, [changedAt]);
  const edits = query.data?.edits ?? [];
  const [open, setOpen] = useState<string | null>(null);
  if (edits.length === 0) return null;

  const editorLabel = (edit: BotMemoryEdit) =>
    edit.editor.kind === "user"
      ? gt`You`
      : edit.editor.kind === "tidyUp"
        ? gt`Tidy-up`
        : edit.editor.botId === props.bot.id
          ? gt`This bot`
          : edit.editor.botId !== undefined
            ? gt`Another bot`
            : gt`An agent`;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">
        <T>Memory history</T>
      </h2>
      <ul className="flex flex-col divide-y rounded-lg border">
        {edits.map((edit) => (
          <li key={edit.id} className="flex flex-col">
            <button
              type="button"
              onClick={() => setOpen(open === edit.id ? null : edit.id)}
              className="flex cursor-pointer items-center gap-3 px-4 py-2 text-left text-sm hover:bg-accent"
            >
              <span className="flex-1 truncate">
                {edit.file === "memory"
                  ? gt`Memory`
                  : edit.file === "crew"
                    ? gt`Crew memory`
                    : edit.file === "shared"
                      ? gt`Shared memory (all bots)`
                      : edit.file === "folder"
                        ? gt`Folder memory`
                        : topicPath(edit.topic ?? "")}
                <span className="text-muted-foreground"> · {editorLabel(edit)}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                <RelativeTimeLabel timestamp={edit.createdAt} />
              </span>
            </button>
            {open === edit.id ? (
              <div className="grid gap-2 px-4 pb-3 md:grid-cols-2">
                <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
                  {edit.before || gt`(empty)`}
                </pre>
                <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
                  {edit.after || gt`(empty)`}
                </pre>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
