import { createFileRoute } from "@tanstack/react-router";

import { BotPage, type BotsSearch } from "../bots/BotPage";

const searchId = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSearch => {
    const bot = searchId(raw.bot);
    const folder = searchId(raw.folder);
    return bot !== undefined ? { bot } : folder !== undefined ? { folder } : {};
  },
  component: BotPage,
});
