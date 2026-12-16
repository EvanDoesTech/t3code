import { useGT } from "gt-react";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { ensureLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import type { TickTickBridgeTask } from "~/ticktick/bridgeProtocol";
import {
  refreshTickTickTasks,
  tickTickDue,
  tickTickTaskUrl,
  toggleTickTickTask,
  useTickTickTasks,
  type TickTickDue,
} from "~/ticktick/ticktickStore";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarGroup } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";

const TICKTICK_EXPANDED_KEY = "t3code:sidebar:ticktick-expanded";

export function SidebarTickTick() {
  const gt = useGT();
  const { status, tasks, failure, refreshing, checkedIds } = useTickTickTasks();
  const [expanded, setExpanded] = useLocalStorage(TICKTICK_EXPANDED_KEY, true, Schema.Boolean);
  // minuteTick reads UTC to the minute, without a zone suffix.
  const now = new Date(`${useNowMinute()}:00Z`);
  const failureMessage =
    status === "unavailable"
      ? gt`TickTick bridge isn't running.`
      : failure?.reason === "complete"
        ? gt`Couldn't complete the task in TickTick.`
        : failure?.reason === "bridge"
          ? failure.detail
          : null;

  return (
    <div className="shrink-0 border-t border-sidebar-border">
      <SidebarGroup>
        <CollapsibleSectionHeader
          expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          accessory={
            refreshing && status === "loading" ? (
              <Spinner size="xs" />
            ) : (
              <span className="font-normal tabular-nums">{tasks.length}</span>
            )
          }
        >
          {gt`To-do`}
        </CollapsibleSectionHeader>
        {expanded ? (
          <div className="flex flex-col gap-1 pb-1">
            {failureMessage ? <TickTickNotice message={failureMessage} /> : null}
            {status === "ready" && tasks.length === 0 && !failure ? (
              <TickTickNotice message={gt`Nothing to do.`} />
            ) : null}
            {tasks.length > 0 ? (
              <ul className="flex max-h-56 flex-col gap-px overflow-y-auto">
                {tasks.map((task) => (
                  <TickTickRow
                    key={task.id}
                    task={task}
                    checked={checkedIds.has(task.id)}
                    due={tickTickDue(task, now)}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </SidebarGroup>
    </div>
  );
}

function TickTickNotice({ message }: { message: string }) {
  const gt = useGT();
  return (
    <div className="flex items-start gap-2 px-2 text-2xs text-sidebar-muted-foreground">
      <span className="min-w-0 flex-1">{message}</span>
      <Button size="micro" variant="ghost" onClick={refreshTickTickTasks}>
        {gt`Retry`}
      </Button>
    </div>
  );
}

function TickTickRow({
  task,
  checked,
  due,
}: {
  task: TickTickBridgeTask;
  checked: boolean;
  due: TickTickDue;
}) {
  const gt = useGT();
  return (
    <li className="flex h-7 min-w-0 shrink-0 items-center gap-2 rounded-md px-2 hover:bg-sidebar-row-hover">
      <Checkbox
        checked={checked}
        onCheckedChange={() => toggleTickTickTask(task)}
        aria-label={checked ? gt`Keep ${task.title} open` : gt`Complete ${task.title}`}
      />
      <SharedTooltipTrigger
        label={task.title}
        side="right"
        render={
          <button
            type="button"
            onClick={() => void ensureLocalApi().shell.openExternal(tickTickTaskUrl(task))}
            className={cn(
              "min-w-0 flex-1 cursor-pointer truncate text-left text-xs text-sidebar-foreground/90 outline-none focus-visible:underline",
              checked && "text-sidebar-muted-foreground line-through",
            )}
          />
        }
      >
        {task.title}
      </SharedTooltipTrigger>
      <TickTickDueLabel due={due} />
    </li>
  );
}

function TickTickDueLabel({ due }: { due: TickTickDue }) {
  const gt = useGT();
  if (due.kind === "none") return null;
  const label =
    due.kind === "today"
      ? due.isAllDay
        ? gt`Today`
        : due.date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      : due.kind === "tomorrow"
        ? gt`Tomorrow`
        : due.date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <span
      className={cn(
        "shrink-0 text-2xs tabular-nums",
        due.kind === "overdue" ? "text-destructive-foreground" : "text-sidebar-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}
