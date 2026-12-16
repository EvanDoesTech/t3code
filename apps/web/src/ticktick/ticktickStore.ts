import { useSyncExternalStore } from "react";

import {
  TICKTICK_BRIDGE_HEADER,
  TICKTICK_BRIDGE_PORT,
  type TickTickBridgeTask,
  type TickTickBridgeTasksResponse,
} from "./bridgeProtocol";

const BRIDGE_ORIGIN = `http://127.0.0.1:${TICKTICK_BRIDGE_PORT}`;
const POLL_MS = 60_000;
/** A checked task waits this long before it is sent, so a second click can take it back. */
const COMPLETE_DELAY_MS = 2_500;

/** `bridge` carries the bridge's own message, such as Executor rejecting the token. */
export type TickTickFailure =
  | { readonly reason: "bridge"; readonly detail: string }
  | { readonly reason: "complete" };

export interface TickTickState {
  /** `unavailable`: the bridge isn't running, usually because Vite has no EXECUTOR_API_KEY. */
  readonly status: "loading" | "ready" | "unavailable";
  readonly tasks: ReadonlyArray<TickTickBridgeTask>;
  readonly failure: TickTickFailure | null;
  readonly refreshing: boolean;
  readonly checkedIds: ReadonlySet<string>;
}

let state: TickTickState = {
  status: "loading",
  tasks: [],
  failure: null,
  refreshing: false,
  checkedIds: new Set(),
};
const listeners = new Set<() => void>();
const completeTimers = new Map<string, ReturnType<typeof setTimeout>>();
let pollTimer: ReturnType<typeof setInterval> | undefined;

function update(next: Partial<TickTickState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function bridgeFetch(path: string, init?: RequestInit) {
  return fetch(BRIDGE_ORIGIN + path, {
    ...init,
    headers: {
      [TICKTICK_BRIDGE_HEADER]: import.meta.env.VITE_TICKTICK_BRIDGE_KEY ?? "",
      "content-type": "application/json",
    },
  });
}

async function load(force = false) {
  update({ refreshing: true });
  const response = await bridgeFetch(force ? "/tasks?refresh=1" : "/tasks").catch(() => null);
  if (!response) {
    update({ status: "unavailable", refreshing: false });
    return;
  }
  const body = (await response.json().catch(() => null)) as
    | (Partial<TickTickBridgeTasksResponse> & { error?: string | null })
    | null;
  const detail = body?.error ?? (response.ok ? null : String(response.status));
  update({
    status: "ready",
    refreshing: false,
    tasks: body?.tasks ?? state.tasks,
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

export function useTickTickTasks() {
  return useSyncExternalStore(subscribe, () => state);
}

export function refreshTickTickTasks() {
  void load(true);
}

async function sendComplete(task: TickTickBridgeTask) {
  completeTimers.delete(task.id);
  const response = await bridgeFetch("/tasks/complete", {
    method: "POST",
    body: JSON.stringify({ projectId: task.projectId, taskId: task.id }),
  }).catch(() => null);
  const checkedIds = new Set(state.checkedIds);
  checkedIds.delete(task.id);
  if (response?.ok) {
    update({ checkedIds, tasks: state.tasks.filter((candidate) => candidate.id !== task.id) });
    return;
  }
  const body = (await response?.json().catch(() => null)) as { error?: string } | null;
  update({
    checkedIds,
    failure: body?.error ? { reason: "bridge", detail: body.error } : { reason: "complete" },
  });
}

/** Checks a task, or unchecks it while its completion is still waiting to be sent. */
export function toggleTickTickTask(task: TickTickBridgeTask) {
  const checkedIds = new Set(state.checkedIds);
  const timer = completeTimers.get(task.id);
  if (timer) {
    clearTimeout(timer);
    completeTimers.delete(task.id);
    checkedIds.delete(task.id);
  } else {
    checkedIds.add(task.id);
    completeTimers.set(
      task.id,
      setTimeout(() => void sendComplete(task), COMPLETE_DELAY_MS),
    );
  }
  update({ checkedIds });
}

export function tickTickTaskUrl(task: TickTickBridgeTask) {
  return `https://ticktick.com/webapp/#p/${task.projectId}/tasks/${task.id}`;
}

function localDayKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export type TickTickDue =
  | { readonly kind: "none" }
  | {
      readonly kind: "overdue" | "today" | "tomorrow" | "later";
      readonly date: Date;
      readonly isAllDay: boolean;
    };

export function tickTickDue(task: TickTickBridgeTask, now: Date): TickTickDue {
  if (!task.dueDate) return { kind: "none" };
  // An all-day task's date is the calendar day in its own time zone, whatever the offset says.
  const date = task.isAllDay
    ? new Date(`${task.dueDate.slice(0, 10)}T00:00:00`)
    : new Date(task.dueDate);
  if (Number.isNaN(date.getTime())) return { kind: "none" };
  const today = localDayKey(now);
  const tomorrow = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const day = localDayKey(date);
  const overdue = task.isAllDay ? day < today : date.getTime() < now.getTime();
  const kind = overdue
    ? "overdue"
    : day === today
      ? "today"
      : day === tomorrow
        ? "tomorrow"
        : "later";
  return { kind, date, isAllDay: task.isAllDay };
}
