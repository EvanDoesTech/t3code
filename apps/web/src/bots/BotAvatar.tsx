import type { Bot } from "@t3tools/contracts/bot";

import { cn } from "~/lib/utils";

/** A bot's uploaded image, or its initial on its color. */
export function BotAvatar(props: {
  readonly bot: Pick<Bot, "name" | "icon">;
  readonly className?: string;
}) {
  const { bot } = props;
  if (bot.icon.kind === "image") {
    return (
      <img
        src={bot.icon.dataUrl}
        alt=""
        draggable={false}
        className={cn("size-5 shrink-0 rounded-md object-cover", props.className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md text-3xs font-semibold text-white select-none",
        props.className,
      )}
      style={{ backgroundColor: bot.icon.color }}
    >
      {Array.from(bot.name.trim())[0]?.toUpperCase() ?? "?"}
    </span>
  );
}
