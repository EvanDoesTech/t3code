import { sortProjectsByTitle } from "@t3tools/client-runtime/state/bots";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { BOT_COLORS, type Bot, type BotIcon } from "@t3tools/contracts/bot";
import { foldSearchText } from "@t3tools/shared/path";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon as BotGlyph, ImageUpIcon } from "lucide-react";
import { useRef, useState } from "react";
import { create } from "zustand";

import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
  useComboboxFilter,
} from "../components/ui/combobox";
import { SelectButton } from "../components/ui/select";
import { toastManager } from "../components/ui/toast";
import { cn, randomUUID } from "../lib/utils";
import { useProjects } from "../state/entities";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { textDirection } from "../textDirection";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotAvatar } from "./BotAvatar";
import { newBotThreadSettings } from "./useBots";

type Request =
  | { readonly kind: "create"; readonly environmentId: EnvironmentId }
  | { readonly kind: "edit"; readonly environmentId: EnvironmentId; readonly bot: Bot };

const useRequest = create<{ request: (Request & { key: string }) | null }>(() => ({
  request: null,
}));

export function openBotDialog(request: Request) {
  useRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function BotDialogHost() {
  const request = useRequest((state) => state.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <BotDialog request={request} close={close} />
    </DialogWindow>
  );
}

const ICON_SIZE = 96;

/** Crops an image to a square and shrinks it, so the bot list stays small on the wire. */
async function iconFromFile(file: File): Promise<BotIcon> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("Canvas is unavailable.");
  const scale = Math.max(ICON_SIZE / bitmap.width, ICON_SIZE / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (ICON_SIZE - width) / 2, (ICON_SIZE - height) / 2, width, height);
  bitmap.close();
  const webp = canvas.toDataURL("image/webp", 0.85);
  return {
    kind: "image",
    dataUrl: webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/png"),
  };
}

function randomColorIcon(): BotIcon {
  return {
    kind: "color",
    color: BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)] ?? BOT_COLORS[0],
  };
}

function BotDialog({ request, close }: { request: Request; close: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useProjects().filter(
    (project) => project.environmentId === request.environmentId && project.archivedAt == null,
  );
  const editing = request.kind === "edit" ? request.bot : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [icon, setIcon] = useState<BotIcon>(() => editing?.icon ?? randomColorIcon());
  const [projectId, setProjectId] = useState<ProjectId | null>(
    editing?.projectId ?? projects[0]?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const createBot = useAtomCommand(serverEnvironment.createBot, { label: "bot create" });
  const updateBot = useAtomCommand(serverEnvironment.updateBot, { label: "bot update" });
  const { contains } = useComboboxFilter();
  // Base UI resets a typed query whenever `value` changes identity, so it gets primitive ids.
  const titles = new Map(
    sortProjectsByTitle(projects).map((project) => [project.id, project.title]),
  );
  const titleOf = (id: ProjectId) => titles.get(id) ?? id;
  const selectedTitle = projectId === null ? undefined : titles.get(projectId);
  const trimmedName = name.trim();

  const submit = async () => {
    if (busy || trimmedName === "" || projectId === null) return;
    setBusy(true);
    if (editing !== null) {
      const result = await updateBot({
        environmentId: request.environmentId,
        input: {
          id: editing.id,
          name: trimmedName,
          icon,
          ...(projectId === editing.projectId ? {} : { projectId }),
        },
      });
      setBusy(false);
      if (result._tag === "Success") close();
      return;
    }
    const threadSettings = newBotThreadSettings(request.environmentId, projectId);
    if (threadSettings === null) {
      setBusy(false);
      toastManager.add({
        type: "error",
        title: gt`No model is available for this project`,
        description: gt`Set up a provider, then create the bot again.`,
      });
      return;
    }
    const result = await createBot({
      environmentId: request.environmentId,
      input: { name: trimmedName, icon, projectId, ...threadSettings },
    });
    setBusy(false);
    if (result._tag !== "Success") return;
    close();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId: request.environmentId,
        threadId: result.value.bot.mainThreadId,
      }),
    });
  };

  const pickImage = async (file: File | undefined) => {
    if (file === undefined) return;
    try {
      setIcon(await iconFromFile(file));
    } catch {
      toastManager.add({ type: "error", title: gt`That image could not be read` });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <BotGlyph className="size-4" />
                {editing === null ? <T>New bot</T> : <T>Edit bot</T>}
              </span>
            </DialogTitle>
            <DialogDescription>
              {editing === null ? (
                <T>
                  A bot is one long-running thread with its own memory. The threads it spawns share
                  its crew memory.
                </T>
              ) : (
                <T>Change the bot's name, icon and project.</T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <BotAvatar bot={{ name: trimmedName || "?", icon }} className="size-10 text-base" />
                <Input
                  aria-label={gt`Bot name`}
                  autoFocus
                  placeholder={gt`Bot name`}
                  value={name}
                  maxLength={60}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Icon</T>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {BOT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={gt`Use color ${color}`}
                      aria-pressed={icon.kind === "color" && icon.color === color}
                      onClick={() => setIcon({ kind: "color", color })}
                      className={cn(
                        "size-6 cursor-pointer rounded-md ring-offset-2 ring-offset-background transition-shadow",
                        icon.kind === "color" && icon.color === color && "ring-2 ring-ring",
                      )}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImageUpIcon aria-hidden />
                    <T>Upload image</T>
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(event) => {
                      void pickImage(event.target.files?.[0]);
                      event.target.value = "";
                    }}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Project</T>
                </span>
                <Combobox
                  items={[...titles.keys()]}
                  itemToStringLabel={titleOf}
                  filter={(id: ProjectId, query) =>
                    // The matcher compares in the system language, where Turkish keeps I and i apart.
                    contains(foldSearchText(titleOf(id)), foldSearchText(query))
                  }
                  value={projectId !== null && titles.has(projectId) ? projectId : null}
                  onValueChange={(id) => {
                    if (id !== null) setProjectId(id);
                  }}
                  autoHighlight
                >
                  <ComboboxTrigger aria-label={gt`Project`} render={<SelectButton />}>
                    <span dir={selectedTitle ? textDirection(selectedTitle) : undefined}>
                      {selectedTitle ?? gt`Choose a project`}
                    </span>
                  </ComboboxTrigger>
                  <ComboboxPopup className="flex flex-col">
                    <ComboboxSearchInput placeholder={gt`Search projects...`} />
                    <ComboboxEmpty>
                      <T>No matching projects.</T>
                    </ComboboxEmpty>
                    <ComboboxList scrollAreaClassName="max-h-64">
                      {(id: ProjectId) => (
                        <ComboboxItem key={id} value={id}>
                          <span className="truncate" dir={textDirection(titleOf(id))}>
                            {titleOf(id)}
                          </span>
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxPopup>
                </Combobox>
                {editing !== null && projectId !== editing.projectId ? (
                  <p className="text-xs text-muted-foreground">
                    <T>
                      Its main thread and open chats move to this project's folder. A thread that is
                      working moves when its turn ends.
                    </T>
                  </p>
                ) : null}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || trimmedName === "" || projectId === null}>
              {editing === null ? <T>Create bot</T> : <T>Save</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
