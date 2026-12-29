import { describe, expect, it } from "vite-plus/test";

import type { ProjectTrackerGroup, ProjectTrackerTask } from "./protocol";
import {
  openCounts,
  parseTodoScope,
  splitGroups,
  splitTasks,
  summarizeGroups,
  tasksInScope,
} from "./todoModel";

function task(overrides: Partial<ProjectTrackerTask> & { id: string }): ProjectTrackerTask {
  return {
    title: overrides.id,
    completed: false,
    completedAt: null,
    projectId: null,
    groupId: null,
    createdAt: 0,
    ...overrides,
  };
}

const email: ProjectTrackerGroup = {
  id: "g-email",
  kind: "email",
  title: "Quote follow-up",
  subtitle: "Dana",
  url: null,
};
const meeting: ProjectTrackerGroup = {
  id: "g-meeting",
  kind: "meeting",
  title: "Weekly sync",
  subtitle: "Fathom meeting",
  url: null,
};

describe("parseTodoScope", () => {
  it("treats a missing or blank project as the inbox", () => {
    expect(parseTodoScope(undefined)).toEqual({ kind: "inbox" });
    expect(parseTodoScope("  ")).toEqual({ kind: "inbox" });
    expect(parseTodoScope("p1")).toEqual({ kind: "project", id: "p1" });
  });
});

describe("tasksInScope and openCounts", () => {
  const tasks = [
    task({ id: "a", projectId: "p1" }),
    task({ id: "b", projectId: "p1", completed: true }),
    task({ id: "c", projectId: "p2" }),
    task({ id: "d" }),
  ];

  it("keeps every task in the inbox and one project's otherwise", () => {
    expect(tasksInScope(tasks, { kind: "inbox" })).toHaveLength(4);
    expect(tasksInScope(tasks, { kind: "project", id: "p1" }).map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("counts open tasks per project, with projectless ones only in the inbox", () => {
    const counts = openCounts(tasks);
    expect(counts.inbox).toBe(3);
    expect(counts.byProject.get("p1")).toBe(1);
    expect(counts.byProject.get("p2")).toBe(1);
  });
});

describe("summarizeGroups", () => {
  it("counts each group's tasks and skips tasks with no known group", () => {
    const summaries = summarizeGroups(
      [
        task({ id: "a", groupId: "g-email", createdAt: 10 }),
        task({ id: "b", groupId: "g-email", completed: true, completedAt: 50, createdAt: 5 }),
        task({ id: "c", groupId: "g-missing" }),
        task({ id: "d" }),
      ],
      [email, meeting],
    );
    expect(summaries).toEqual([
      { group: email, total: 2, open: 1, newestTaskTime: 10, lastCompletedAt: 50 },
    ]);
  });

  it("puts the group worked on last first, then the one with the newest task", () => {
    const summaries = summarizeGroups(
      [
        task({ id: "a", groupId: "g-email", createdAt: 100 }),
        task({ id: "b", groupId: "g-meeting", createdAt: 1, completed: true, completedAt: 5 }),
        task({ id: "c", groupId: "g-meeting", createdAt: 2 }),
      ],
      [email, meeting],
    );
    expect(summaries.map((summary) => summary.group.id)).toEqual(["g-meeting", "g-email"]);
  });

  it("splits fully done groups from active ones", () => {
    const { active, completed } = splitGroups(
      summarizeGroups(
        [
          task({ id: "a", groupId: "g-email" }),
          task({ id: "b", groupId: "g-meeting", completed: true, completedAt: 1 }),
        ],
        [email, meeting],
      ),
    );
    expect(active.map((summary) => summary.group.id)).toEqual(["g-email"]);
    expect(completed.map((summary) => summary.group.id)).toEqual(["g-meeting"]);
  });
});

describe("splitTasks", () => {
  it("keeps a task checked off this visit in the open section", () => {
    const tasks = [
      task({ id: "a" }),
      task({ id: "b", completed: true, completedAt: 1 }),
      task({ id: "c", completed: true, completedAt: 9 }),
      task({ id: "d", completed: true, completedAt: 5 }),
    ];
    const { open, done } = splitTasks(tasks, new Set(["b"]));
    expect(open.map((t) => t.id)).toEqual(["a", "b"]);
    expect(done.map((t) => t.id)).toEqual(["c", "d"]);
  });
});
