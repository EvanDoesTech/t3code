import type { ProjectTrackerGroup, ProjectTrackerTask } from "./protocol";

/** The left pane's selection: every task, or one project's. */
export type TodoScope =
  | { readonly kind: "inbox" }
  | { readonly kind: "project"; readonly id: string };

/** Reads `?project=`; anything missing or blank means the inbox. */
export function parseTodoScope(project: string | undefined): TodoScope {
  const id = project?.trim();
  return id ? { kind: "project", id } : { kind: "inbox" };
}

export function tasksInScope(
  tasks: ReadonlyArray<ProjectTrackerTask>,
  scope: TodoScope,
): ReadonlyArray<ProjectTrackerTask> {
  return scope.kind === "inbox" ? tasks : tasks.filter((task) => task.projectId === scope.id);
}

/** Open tasks per project id, plus the inbox's total across every project and none. */
export function openCounts(tasks: ReadonlyArray<ProjectTrackerTask>) {
  const byProject = new Map<string, number>();
  let inbox = 0;
  for (const task of tasks) {
    if (task.completed) continue;
    inbox += 1;
    if (task.projectId) byProject.set(task.projectId, (byProject.get(task.projectId) ?? 0) + 1);
  }
  return { inbox, byProject };
}

export interface TodoGroupSummary {
  readonly group: ProjectTrackerGroup;
  readonly total: number;
  readonly open: number;
  readonly newestTaskTime: number;
  /** 0 when nothing in the group is done yet. */
  readonly lastCompletedAt: number;
}

/**
 * One summary per email or meeting that has tasks in `tasks`. Groups worked on most recently
 * come first, then the ones with the newest tasks, as in project-tracker's inbox.
 */
export function summarizeGroups(
  tasks: ReadonlyArray<ProjectTrackerTask>,
  groups: ReadonlyArray<ProjectTrackerGroup>,
): ReadonlyArray<TodoGroupSummary> {
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const summaries = new Map<string, TodoGroupSummary>();
  for (const task of tasks) {
    const group = task.groupId ? groupsById.get(task.groupId) : undefined;
    if (!group) continue;
    const entry = summaries.get(group.id) ?? {
      group,
      total: 0,
      open: 0,
      newestTaskTime: 0,
      lastCompletedAt: 0,
    };
    summaries.set(group.id, {
      group,
      total: entry.total + 1,
      open: entry.open + (task.completed ? 0 : 1),
      newestTaskTime: Math.max(entry.newestTaskTime, task.createdAt),
      lastCompletedAt: task.completed
        ? Math.max(entry.lastCompletedAt, task.completedAt ?? 0)
        : entry.lastCompletedAt,
    });
  }
  return [...summaries.values()].toSorted(
    (a, b) => b.lastCompletedAt - a.lastCompletedAt || b.newestTaskTime - a.newestTaskTime,
  );
}

/** Groups with something left to do, and fully done ones, which the page mutes and pages. */
export function splitGroups(summaries: ReadonlyArray<TodoGroupSummary>) {
  return {
    active: summaries.filter((summary) => summary.open > 0),
    completed: summaries.filter((summary) => summary.open === 0),
  };
}

/**
 * The list's two sections, newest first. A task checked off during this visit stays in the
 * open section, struck through, until the page closes.
 */
export function splitTasks(
  tasks: ReadonlyArray<ProjectTrackerTask>,
  lingeringIds: ReadonlySet<string>,
) {
  return {
    open: tasks.filter((task) => !task.completed || lingeringIds.has(task.id)),
    done: tasks
      .filter((task) => task.completed && !lingeringIds.has(task.id))
      .toSorted((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
  };
}
