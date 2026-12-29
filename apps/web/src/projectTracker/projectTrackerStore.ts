import { useSyncExternalStore } from "react";

import { localBridgeFetch } from "../localBridge/client";
import {
  PROJECT_TRACKER_COMPLETE_PATH,
  PROJECT_TRACKER_TODOS_PATH,
  type ProjectTrackerCompleteRequest,
  type ProjectTrackerGroup,
  type ProjectTrackerProject,
  type ProjectTrackerTask,
  type ProjectTrackerTodosResponse,
} from "./protocol";

const POLL_MS = 60_000;

/** `bridge` carries the bridge's own message, such as project-tracker rejecting the key. */
export type ProjectTrackerFailure =
  | { readonly reason: "bridge"; readonly detail: string }
  | { readonly reason: "complete"; readonly detail: string | null };

export interface ProjectTrackerState {
  /** `unavailable`: the local bridge isn't running. */
  readonly status: "loading" | "ready" | "unavailable";
  readonly projects: ReadonlyArray<ProjectTrackerProject>;
  readonly groups: ReadonlyArray<ProjectTrackerGroup>;
  /** Newest first, with checks the user just made already applied. */
  readonly tasks: ReadonlyArray<ProjectTrackerTask>;
  readonly failure: ProjectTrackerFailure | null;
  readonly refreshing: boolean;
}

let state: ProjectTrackerState = {
  status: "loading",
  projects: [],
  groups: [],
  tasks: [],
  failure: null,
  refreshing: false,
};
const listeners = new Set<() => void>();
/** Checks still on their way to project-tracker, so a poll that crosses them can't undo them. */
const pending = new Map<string, boolean>();
let pollTimer: ReturnType<typeof setInterval> | undefined;

function update(next: Partial<ProjectTrackerState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function withPending(tasks: ReadonlyArray<ProjectTrackerTask>): ReadonlyArray<ProjectTrackerTask> {
  if (pending.size === 0) return tasks;
  return tasks.map((task) => {
    const completed = pending.get(task.id);
    return completed === undefined || completed === task.completed
      ? task
      : { ...task, completed, completedAt: completed ? Date.now() : null };
  });
}

async function load(force = false) {
  update({ refreshing: true });
  const response = await localBridgeFetch(
    force ? `${PROJECT_TRACKER_TODOS_PATH}?refresh=1` : PROJECT_TRACKER_TODOS_PATH,
  ).catch(() => null);
  if (!response) {
    update({ status: "unavailable", refreshing: false });
    return;
  }
  const body = (await response.json().catch(() => null)) as
    | (Partial<ProjectTrackerTodosResponse> & { error?: string | null })
    | null;
  const detail = body?.error ?? (response.ok ? null : `The bridge answered ${response.status}`);
  update({
    status: "ready",
    refreshing: false,
    projects: body?.projects ?? state.projects,
    groups: body?.groups ?? state.groups,
    tasks: body?.tasks ? withPending(body.tasks) : state.tasks,
    failure: detail ? { reason: "bridge", detail } : null,
  });
}

function onFocus() {
  void load();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void load();
    pollTimer = setInterval(() => void load(), POLL_MS);
    window.addEventListener("focus", onFocus);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(pollTimer);
    window.removeEventListener("focus", onFocus);
  };
}

export function useProjectTracker() {
  return useSyncExternalStore(subscribe, () => state);
}

export function refreshProjectTracker() {
  void load(true);
}

/** Marks a task done or not done right away, and puts it back if project-tracker refuses. */
export async function setTaskCompleted(taskId: string, completed: boolean) {
  const before = state.tasks.find((task) => task.id === taskId);
  if (!before) return;
  pending.set(taskId, completed);
  update({ tasks: withPending(state.tasks) });
  const request: ProjectTrackerCompleteRequest = { taskId, completed };
  const response = await localBridgeFetch(PROJECT_TRACKER_COMPLETE_PATH, {
    method: "POST",
    body: JSON.stringify(request),
  }).catch(() => null);
  // A newer click on the same task owns the outcome now.
  if (pending.get(taskId) !== completed) return;
  pending.delete(taskId);
  if (response?.ok) return;
  const body = (await response?.json().catch(() => null)) as { error?: string } | null;
  update({
    tasks: state.tasks.map((task) => (task.id === taskId ? before : task)),
    failure: { reason: "complete", detail: body?.error ?? null },
  });
}
