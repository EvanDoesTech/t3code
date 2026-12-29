import { createFileRoute } from "@tanstack/react-router";

import { BotPage, type BotsSearch } from "../bots/BotPage";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): BotsSearch =>
    typeof raw.bot === "string" && raw.bot.trim() ? { bot: raw.bot.trim() } : {},
  component: BotPage,
});
