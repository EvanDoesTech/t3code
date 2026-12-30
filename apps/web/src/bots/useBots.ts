import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotCreateInput, BotSharedMemory } from "@t3tools/contracts/bot";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT, useMessages } from "gt-react";

import { requestConfirmDialog } from "../confirmDialog";
import { resolveProjectDefaultProviderModelSelection } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

const NO_BOTS: ReadonlyArray<Bot> = [];
const NO_SHARED_MEMORY: BotSharedMemory = { text: "", updatedAt: null };

/** Bots run on this machine only, so they always come from the primary environment. */
export function useBots(): {
  readonly environmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly shared: BotSharedMemory;
} {
  const environmentId = usePrimaryEnvironmentId();
  const query = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.botsLive({ environmentId, input: {} }),
    useMessages(),
  );
  return {
    environmentId,
    bots: query.data?.bots ?? NO_BOTS,
    shared: query.data?.shared ?? NO_SHARED_MEMORY,
  };
}

/** Deletes a bot once the user confirms. Resolves true when it was deleted. */
export function useDeleteBot(): (environmentId: EnvironmentId, bot: Bot) => Promise<boolean> {
  const gt = useGT();
  const deleteBot = useAtomCommand(serverEnvironment.deleteBot, { label: "bot delete" });
  return async (environmentId, bot) => {
    const confirmed = await requestConfirmDialog(
      gt`Delete the bot ${bot.name}? Its memory is deleted. Its threads stay as regular threads.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return false;
    const result = await deleteBot({ environmentId, input: { id: bot.id } });
    return result._tag === "Success";
  };
}

/** The model and modes a new thread in the project would start with, for a bot's main thread. */
export function newBotThreadSettings(
  environmentId: EnvironmentId,
  projectId: ProjectId,
): Pick<BotCreateInput, "modelSelection" | "runtimeMode" | "interactionMode"> | null {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const project = readProjects().find(
    (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
  );
  const projectSettings = resolveProjectSettings(settings, projectId, project).settings;
  const modelSelection =
    projectSettings.defaultModelSelection ??
    resolveProjectDefaultProviderModelSelection(config?.providers ?? [], settings, projectId) ??
    settings.fallbackModelSelection ??
    null;
  if (modelSelection === null) return null;
  return {
    modelSelection,
    runtimeMode: projectSettings.defaultRuntimeMode ?? DEFAULT_RUNTIME_MODE,
    interactionMode: "default",
  };
}
