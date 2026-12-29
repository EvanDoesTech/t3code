import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckIcon, FolderIcon, InboxIcon, MailIcon, VideoIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { ensureLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import type {
  ProjectTrackerGroup,
  ProjectTrackerProject,
  ProjectTrackerTask,
} from "~/projectTracker/protocol";
import {
  refreshProjectTracker,
  setTaskCompleted,
  useProjectTracker,
  type ProjectTrackerState,
} from "~/projectTracker/projectTrackerStore";
import {
  openCounts,
  parseTodoScope,
  splitGroups,
  splitTasks,
  summarizeGroups,
  tasksInScope,
  type TodoGroupSummary,
} from "~/projectTracker/todoModel";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { RefreshIcon } from "../ui/refresh-icon";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

export interface TodoSearch {
  /** A project-tracker project id. Absent shows the inbox: every task. */
  readonly project?: string;
  /** A project-tracker task group (one email or meeting). Absent shows every group. */
  readonly group?: string;
}

const PAGE_SIZE = 20;

/**
 * project-tracker's to-dos: projects on the left, the emails and meetings they came from in
 * the middle, and the selected group's tasks on the right. Checks go straight back to
 * project-tracker through the local bridge.
 */
export function TodoPage() {
  const gt = useGT();
  const tracker = useProjectTracker();
  const search = useSearch({ from: "/_chat/todo" });
  const navigate = useNavigate();
  const scope = parseTodoScope(search.project);
  const project =
    scope.kind === "project" ? tracker.projects.find((p) => p.id === scope.id) : undefined;
  const scoped = tasksInScope(tracker.tasks, scope);
  const summaries = summarizeGroups(scoped, tracker.groups);
  // A group with no tasks in this project (or a stale link) falls back to every group.
  const selectedGroup = summaries.find((summary) => summary.group.id === search.group)?.group;
  const visible = selectedGroup
    ? scoped.filter((task) => task.groupId === selectedGroup.id)
    : scoped;
  const counts = openCounts(tracker.tasks);
  const projectsById = new Map(tracker.projects.map((p) => [p.id, p]));
  const groupsById = new Map(tracker.groups.map((group) => [group.id, group]));

  const show = (next: TodoSearch) =>
    void navigate({
      to: "/todo",
      search: {
        ...(next.project ? { project: next.project } : {}),
        ...(next.group ? { group: next.group } : {}),
      },
      replace: true,
    });
  const scopeLabel = scope.kind === "inbox" ? null : (project?.name ?? gt`Project`);

  return (
    <SidebarInset
      {...workspaceAreaProps("todo", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`To-do breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current={scopeLabel === null}>
              {scopeLabel === null ? (
                <h1 className="truncate">
                  <T>To-do</T>
                </h1>
              ) : (
                <button
                  type="button"
                  onClick={() => show({})}
                  className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <WorkspaceBreadcrumbText>
                    <T>To-do</T>
                  </WorkspaceBreadcrumbText>
                </button>
              )}
            </WorkspaceBreadcrumbItem>
            {scopeLabel === null ? null : (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current>
                  <h1 className="truncate">{scopeLabel}</h1>
                </WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
          <div
            className="flex items-center gap-1 [-webkit-app-region:no-drag]"
            data-workspace-titlebar-controls
          >
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh to-dos`}
              onClick={refreshProjectTracker}
              disabled={tracker.refreshing}
            >
              <RefreshIcon refreshing={tracker.refreshing} />
            </Button>
          </div>
        </WorkspacePageHeader>

        <div className="flex min-h-0 flex-1">
          <nav
            aria-label={gt`Projects`}
            className="hidden w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2 md:flex"
          >
            <TodoNavItem
              icon={<InboxIcon />}
              label={gt`Inbox`}
              count={counts.inbox}
              active={scope.kind === "inbox"}
              onClick={() => show({})}
            />
            {tracker.projects.length > 0 ? (
              <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
                <T>Projects</T>
              </h2>
            ) : null}
            {tracker.projects.map((p) => (
              <TodoNavItem
                key={p.id}
                icon={<ProjectIcon project={p} />}
                label={p.name}
                count={counts.byProject.get(p.id) ?? 0}
                active={scope.kind === "project" && scope.id === p.id}
                onClick={() => show({ project: p.id })}
              />
            ))}
          </nav>

          <aside
            aria-label={gt`Emails and meetings`}
            className="hidden w-80 shrink-0 overflow-y-auto border-r p-3 lg:block"
          >
            <GroupCards
              summaries={summaries}
              selectedId={selectedGroup?.id}
              allSubtitle={
                scope.kind === "inbox"
                  ? gt`Everything in the inbox`
                  : gt`Everything in this project`
              }
              onSelect={(groupId) =>
                show({
                  ...(scope.kind === "project" ? { project: scope.id } : {}),
                  ...(groupId ? { group: groupId } : {}),
                })
              }
            />
          </aside>

          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer className="gap-4">
              <StatusNotice tracker={tracker} />
              {selectedGroup ? (
                <SelectedGroupHeader
                  group={selectedGroup}
                  onClear={() => show(scope.kind === "project" ? { project: scope.id } : {})}
                />
              ) : null}
              {tracker.status === "ready" || tracker.tasks.length > 0 ? (
                // Keyed by the selection so paging and lingering checks start over per list.
                <TaskList
                  key={`${search.project ?? ""}/${selectedGroup?.id ?? ""}`}
                  tasks={visible}
                  showProject={scope.kind === "inbox"}
                  projectsById={projectsById}
                  groupsById={groupsById}
                />
              ) : null}
            </WorkspacePageContainer>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

function StatusNotice({ tracker }: { tracker: ProjectTrackerState }) {
  const gt = useGT();
  const message =
    tracker.status === "unavailable"
      ? gt`The local bridge isn't running, so project-tracker can't be reached.`
      : tracker.failure?.reason === "complete"
        ? (tracker.failure.detail ?? gt`Couldn't update the task in project-tracker.`)
        : (tracker.failure?.detail ?? null);
  if (tracker.status === "loading") {
    return (
      <div className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
        <Spinner size="xs" />
        <T>Loading your to-dos…</T>
      </div>
    );
  }
  if (!message) return null;
  return (
    <div className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm text-muted-foreground">
      <span className="min-w-0 flex-1">{message}</span>
      <Button size="xs" variant="outline" onClick={refreshProjectTracker}>
        <T>Retry</T>
      </Button>
    </div>
  );
}

function TodoNavItem({
  icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0",
        active
          ? "bg-accent font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count > 0 ? (
        <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** The project's uploaded image or site favicon, or a folder when there is none or it fails. */
function ProjectIcon({ project }: { project: ProjectTrackerProject | undefined }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = project?.iconSrc ?? null;
  if (!src || failedSrc === src) return <FolderIcon className="size-4" />;
  return (
    <img
      src={src}
      alt=""
      className="size-4 shrink-0 rounded-xs object-cover"
      onError={() => setFailedSrc(src)}
    />
  );
}

function SourceIcon({
  kind,
  className,
}: {
  kind: ProjectTrackerGroup["kind"];
  className?: string;
}) {
  return kind === "meeting" ? (
    <VideoIcon aria-hidden className={className} />
  ) : (
    <MailIcon aria-hidden className={className} />
  );
}

function openSource(group: ProjectTrackerGroup) {
  if (group.url) void ensureLocalApi().shell.openExternal(group.url);
}

/**
 * The middle rail: "All tasks", then one card per email or meeting with a progress ring.
 * Fully done groups sink to a muted section that pages in 20 at a time.
 */
function GroupCards({
  summaries,
  selectedId,
  allSubtitle,
  onSelect,
}: {
  summaries: ReadonlyArray<TodoGroupSummary>;
  selectedId: string | undefined;
  allSubtitle: string;
  onSelect: (groupId: string | undefined) => void;
}) {
  const gt = useGT();
  const [completedLimit, setCompletedLimit] = useState(PAGE_SIZE);
  const { active, completed } = splitGroups(summaries);
  const renderGroup = (summary: TodoGroupSummary, muted: boolean) => (
    <GroupCard
      key={summary.group.id}
      selected={selectedId === summary.group.id}
      muted={muted}
      onClick={() => onSelect(selectedId === summary.group.id ? undefined : summary.group.id)}
      icon={<ProgressRing total={summary.total} open={summary.open} muted={muted} />}
      title={summary.group.title}
      subtitle={
        <span className="flex min-w-0 items-center gap-1.5">
          <SourceIcon kind={summary.group.kind} className="size-3 shrink-0" />
          <span className="truncate">{summary.group.subtitle}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">
            {gt`${summary.total - summary.open}/${summary.total} done`}
          </span>
        </span>
      }
    />
  );
  return (
    <div className="flex flex-col gap-2" role="listbox" aria-label={gt`Task sources`}>
      <GroupCard
        selected={selectedId === undefined}
        onClick={() => onSelect(undefined)}
        icon={
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <InboxIcon className="size-4" />
          </span>
        }
        title={gt`All tasks`}
        subtitle={allSubtitle}
      />
      {active.map((summary) => renderGroup(summary, false))}
      {completed.length > 0 ? (
        <>
          <p className="mt-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {gt`Completed (${completed.length})`}
          </p>
          {completed.slice(0, completedLimit).map((summary) => renderGroup(summary, true))}
          {completed.length > completedLimit ? (
            <Button
              variant="ghost-muted"
              size="sm"
              className="self-center"
              onClick={() => setCompletedLimit((limit) => limit + PAGE_SIZE)}
            >
              {gt`View ${Math.min(PAGE_SIZE, completed.length - completedLimit)} more`}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function GroupCard({
  selected,
  muted = false,
  icon,
  title,
  subtitle,
  onClick,
}: {
  selected: boolean;
  muted?: boolean;
  icon: ReactNode;
  title: string;
  subtitle: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none",
        muted && "bg-muted/30 opacity-60 hover:opacity-100",
        selected && "border-primary bg-accent/50 opacity-100",
      )}
    >
      {icon}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("truncate text-sm font-medium", muted && "text-muted-foreground")}>
          {title}
        </span>
        <span className="min-w-0 text-xs text-muted-foreground">{subtitle}</span>
      </span>
    </button>
  );
}

/** A donut of how much is done, with the open count inside; a check once all is done. */
function ProgressRing({ total, open, muted }: { total: number; open: number; muted: boolean }) {
  const gt = useGT();
  if (total > 0 && open === 0) {
    return (
      <span
        role="img"
        aria-label={gt`All tasks done`}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          muted ? "bg-muted text-muted-foreground" : "bg-success text-success-foreground",
        )}
      >
        <CheckIcon className="size-4" strokeWidth={3} />
      </span>
    );
  }
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  const fraction = total === 0 ? 0 : (total - open) / total;
  return (
    <span
      role="img"
      aria-label={gt`${total - open} of ${total} tasks done`}
      className="relative size-9 shrink-0"
    >
      <svg viewBox="0 0 36 36" className="size-9 -rotate-90">
        <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="3" className="stroke-muted" />
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${fraction * circumference} ${circumference}`}
          className="stroke-success transition-[stroke-dasharray] duration-300"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-2xs font-semibold tabular-nums">
        {open}
      </span>
    </span>
  );
}

function SelectedGroupHeader({
  group,
  onClear,
}: {
  group: ProjectTrackerGroup;
  onClear: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <SourceIcon kind={group.kind} className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        {group.url ? (
          <button
            type="button"
            onClick={() => openSource(group)}
            className="cursor-pointer truncate text-left text-sm font-medium outline-none hover:underline focus-visible:underline"
          >
            {group.title}
          </button>
        ) : (
          <span className="truncate text-sm font-medium">{group.title}</span>
        )}
        <span className="truncate text-xs text-muted-foreground">{group.subtitle}</span>
      </div>
      <Button size="icon-xs" variant="ghost" aria-label={gt`Show every group`} onClick={onClear}>
        <XIcon />
      </Button>
    </div>
  );
}

/**
 * Open tasks newest first, then a Completed section that pages in 20 at a time. A task checked
 * off here stays in place, struck through, until the list changes, and a toast offers Undo.
 */
function TaskList({
  tasks,
  showProject,
  projectsById,
  groupsById,
}: {
  tasks: ReadonlyArray<ProjectTrackerTask>;
  showProject: boolean;
  projectsById: ReadonlyMap<string, ProjectTrackerProject>;
  groupsById: ReadonlyMap<string, ProjectTrackerGroup>;
}) {
  const gt = useGT();
  // minuteTick reads UTC to the minute, without a zone suffix.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [lingeringIds, setLingeringIds] = useState<ReadonlySet<string>>(new Set());
  const [doneLimit, setDoneLimit] = useState(PAGE_SIZE);
  const { open, done } = splitTasks(tasks, lingeringIds);

  const setLingering = (taskId: string, lingering: boolean) =>
    setLingeringIds((previous) => {
      const next = new Set(previous);
      if (lingering) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
  const toggle = (task: ProjectTrackerTask, completed: boolean) => {
    void setTaskCompleted(task.id, completed);
    setLingering(task.id, completed);
    if (!completed) return;
    toastManager.add({
      type: "success",
      title: gt`Task completed`,
      timeout: 5_000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          void setTaskCompleted(task.id, false);
          setLingering(task.id, false);
        },
      },
    });
  };
  const row = (task: ProjectTrackerTask) => (
    <TaskRow
      key={task.id}
      task={task}
      now={now}
      project={showProject && task.projectId ? (projectsById.get(task.projectId) ?? null) : null}
      showProject={showProject}
      group={task.groupId ? (groupsById.get(task.groupId) ?? null) : null}
      onToggle={(completed) => toggle(task, completed)}
    />
  );

  if (tasks.length === 0) {
    return (
      <p className="px-1 text-sm text-muted-foreground">
        <T>No tasks here yet.</T>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {open.length > 0 ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">{open.map(row)}</ul>
      ) : (
        <p className="px-1 text-sm text-muted-foreground">
          <T>Everything here is done.</T>
        </p>
      )}
      {done.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {gt`Completed (${done.length})`}
          </p>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {done.slice(0, doneLimit).map(row)}
          </ul>
          {done.length > doneLimit ? (
            <Button
              variant="ghost-muted"
              size="sm"
              className="self-center"
              onClick={() => setDoneLimit((limit) => limit + PAGE_SIZE)}
            >
              {gt`View ${Math.min(PAGE_SIZE, done.length - doneLimit)} more`}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TaskRow({
  task,
  now,
  project,
  showProject,
  group,
  onToggle,
}: {
  task: ProjectTrackerTask;
  now: number;
  project: ProjectTrackerProject | null;
  showProject: boolean;
  group: ProjectTrackerGroup | null;
  onToggle: (completed: boolean) => void;
}) {
  const gt = useGT();
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50 sm:items-center">
      <Checkbox
        className="mt-0.5 sm:mt-0"
        checked={task.completed}
        onCheckedChange={(checked) => onToggle(checked === true)}
        aria-label={
          task.completed ? gt`Mark ${task.title} as not done` : gt`Complete ${task.title}`
        }
      />
      <span
        className={cn(
          "min-w-0 flex-1 text-sm break-words",
          task.completed && "text-muted-foreground line-through",
        )}
      >
        {task.title}
      </span>
      <time
        dateTime={new Date(task.createdAt).toISOString()}
        className="shrink-0 text-xs text-muted-foreground tabular-nums sm:w-14 sm:text-right"
      >
        {formatRelativeTime(task.createdAt, now)}
      </time>
      {showProject ? (
        project ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  aria-label={project.name}
                  className="flex size-6 shrink-0 items-center justify-center text-muted-foreground"
                />
              }
            >
              <ProjectIcon project={project} />
            </TooltipTrigger>
            <TooltipPopup>{project.name}</TooltipPopup>
          </Tooltip>
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground/40">
            <FolderIcon className="size-4" />
          </span>
        )
      ) : null}
      {group ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                disabled={!group.url}
                onClick={() => openSource(group)}
                aria-label={
                  group.kind === "meeting"
                    ? gt`Open the meeting ${group.title}`
                    : gt`Open the email ${group.title}`
                }
                className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
              />
            }
          >
            <SourceIcon kind={group.kind} className="size-4" />
          </TooltipTrigger>
          <TooltipPopup>
            <span className="flex max-w-72 flex-col">
              <span className="truncate font-medium">{group.title}</span>
              <span className="truncate text-muted-foreground">{group.subtitle}</span>
            </span>
          </TooltipPopup>
        </Tooltip>
      ) : (
        <span aria-hidden className="size-6 shrink-0" />
      )}
    </li>
  );
}

const relativeTime = new Intl.RelativeTimeFormat(undefined, { style: "narrow", numeric: "auto" });

/** "now", "5m ago" and "3h ago" for the last day, then "Dec 9". */
function formatRelativeTime(timestamp: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes < 1) return relativeTime.format(0, "second");
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  if (minutes < 24 * 60) return relativeTime.format(-Math.floor(minutes / 60), "hour");
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
}
