import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOT_MEMORY_MAX_LENGTH,
  type Bot,
  type BotMemoryEdit,
  type BotMemoryFile,
} from "@t3tools/contracts/bot";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  BotIcon as BotGlyph,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  ShrinkIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { RelativeTimeLabel } from "../components/sidebar/SidebarThreadRow";
import { Button } from "../components/ui/button";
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
import { useProjects } from "../state/entities";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotAvatar } from "./BotAvatar";
import { openBotDialog } from "./BotDialog";
import { useBots } from "./useBots";

export interface BotsSearch {
  readonly bot?: string;
}

/** Every bot, or one bot's memory and settings when `?bot=` names it. */
export function BotPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as BotsSearch;
  const { environmentId, bots } = useBots();
  const bot = bots.find((candidate) => candidate.id === search.bot) ?? null;

  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current={bot === null}>
              {bot === null ? (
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
            {bot === null ? null : (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current>
                  <h1 className="truncate" dir={textDirection(bot.name)}>
                    {bot.name}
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
          {environmentId === null ? null : bot === null ? (
            <BotList environmentId={environmentId} bots={bots} />
          ) : (
            <BotDetail key={bot.id} environmentId={environmentId} bot={bot} />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function BotList(props: { readonly environmentId: EnvironmentId; readonly bots: readonly Bot[] }) {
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

function BotDetail(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const { bot, environmentId } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects();
  const project = projects.find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === bot.projectId,
  );
  const updateBot = useAtomCommand(serverEnvironment.updateBot, { label: "bot update" });
  const compactBot = useAtomCommand(serverEnvironment.compactBot, { label: "bot compact" });
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, { label: "bot delete" });
  const [compacting, setCompacting] = useState(false);

  const openThread = () =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId: bot.mainThreadId }),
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

  const remove = async () => {
    const confirmed = await requestConfirmDialog(
      gt`Delete the bot ${bot.name}? Its memory is deleted. Its thread stays as a regular thread.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    const result = await deleteBot({ environmentId, input: { id: bot.id } });
    if (result._tag === "Success") void navigate({ to: "/bots", search: {} });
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
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={openThread}>
            <MessageSquareIcon aria-hidden />
            <T>Open thread</T>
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

      <label className="flex items-start justify-between gap-4 rounded-lg border p-4">
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            <T>Compact automatically</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>
              After a turn, the main thread compacts once its context passes 120,000 tokens. The
              bot's memory keeps what compaction drops.
            </T>
          </span>
        </span>
        <Switch
          checked={bot.autoCompact}
          onCheckedChange={(checked) =>
            void updateBot({ environmentId, input: { id: bot.id, autoCompact: checked } })
          }
        />
      </label>

      <div className="grid gap-6 lg:grid-cols-2">
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file="memory"
          title={gt`Memory`}
          description={gt`What the bot keeps for itself. Only its main thread reads it.`}
          placeholder={gt`Preferences, decisions and facts the bot should remember.`}
        />
        <MemoryEditor
          environmentId={environmentId}
          bot={bot}
          file="crew"
          title={gt`Crew memory`}
          description={gt`What every thread the bot spawns follows, in any project.`}
          placeholder={gt`For example: in a new worktree, run the Convex setup before anything else.`}
        />
      </div>

      <MemoryHistory environmentId={environmentId} bot={bot} />
    </WorkspacePageContainer>
  );
}

function MemoryEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly file: BotMemoryFile;
  readonly title: string;
  readonly description: string;
  readonly placeholder: string;
}) {
  const gt = useGT();
  const saved = props.file === "memory" ? props.bot.memory : props.bot.crewMemory;
  const [draft, setDraft] = useState(saved);
  const [base, setBase] = useState(saved);
  const [saving, setSaving] = useState(false);
  const setMemory = useAtomCommand(serverEnvironment.setBotMemory, { label: "bot memory save" });
  // A bot edit while this is open replaces the text, unless the user has typed since.
  if (saved !== base) {
    setBase(saved);
    if (draft === base) setDraft(saved);
  }
  const dirty = draft !== saved;
  const tooLong = draft.length > BOT_MEMORY_MAX_LENGTH;

  const save = async () => {
    setSaving(true);
    await setMemory({
      environmentId: props.environmentId,
      input: { id: props.bot.id, file: props.file, text: draft },
    });
    setSaving(false);
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <h2 className="text-sm font-semibold">{props.title}</h2>
          <p className="text-xs text-muted-foreground">{props.description}</p>
        </div>
        <span
          className={`shrink-0 text-xs tabular-nums ${tooLong ? "text-destructive" : "text-muted-foreground"}`}
        >
          {draft.length.toLocaleString()} / {BOT_MEMORY_MAX_LENGTH.toLocaleString()}
        </span>
      </div>
      <Textarea
        aria-label={props.title}
        value={draft}
        placeholder={props.placeholder}
        onChange={(event) => setDraft(event.target.value)}
        className="min-h-64"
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

function MemoryHistory(props: { readonly environmentId: EnvironmentId; readonly bot: Bot }) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.botHistory({
      environmentId: props.environmentId,
      input: { id: props.bot.id },
    }),
    useMessages(),
  );
  const refreshHistory = useEffectEvent(() => query.refresh());
  const updatedAt = props.bot.updatedAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- memory edits from agents arrive only as a new bot `updatedAt`, so the history is read again then
  useEffect(() => {
    if (updatedAt) refreshHistory();
  }, [updatedAt]);
  const edits = query.data?.edits ?? [];
  const [open, setOpen] = useState<string | null>(null);
  if (edits.length === 0) return null;

  const editorLabel = (edit: BotMemoryEdit) =>
    edit.editor.kind === "user"
      ? gt`You`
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
                {edit.file === "memory" ? gt`Memory` : gt`Crew memory`}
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
