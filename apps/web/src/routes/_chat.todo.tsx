import { createFileRoute } from "@tanstack/react-router";

import { TodoPage, type TodoSearch } from "../components/todo/TodoPage";

function readId(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export const Route = createFileRoute("/_chat/todo")({
  validateSearch: (raw: Record<string, unknown>): TodoSearch => {
    const project = readId(raw.project);
    const group = readId(raw.group);
    return { ...(project ? { project } : {}), ...(group ? { group } : {}) };
  },
  component: TodoPage,
});
