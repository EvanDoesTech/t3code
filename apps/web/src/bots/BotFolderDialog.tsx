import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot, BotFolder } from "@t3tools/contracts/bot";
import { T, useGT } from "gt-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";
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
import { randomUUID } from "../lib/utils";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

type Request =
  | {
      readonly kind: "create";
      readonly environmentId: EnvironmentId;
      /** A bot to put in the new folder, when the folder is made from its menu. */
      readonly bot?: Bot;
    }
  | { readonly kind: "rename"; readonly environmentId: EnvironmentId; readonly folder: BotFolder };

const useRequest = create<{ request: (Request & { key: string }) | null }>(() => ({
  request: null,
}));

export function openBotFolderDialog(request: Request) {
  useRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function BotFolderDialogHost() {
  const request = useRequest((state) => state.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <BotFolderDialog request={request} close={close} />
    </DialogWindow>
  );
}

function BotFolderDialog({ request, close }: { request: Request; close: () => void }) {
  const gt = useGT();
  const renaming = request.kind === "rename" ? request.folder : null;
  const [name, setName] = useState(renaming?.name ?? "");
  const [busy, setBusy] = useState(false);
  const createFolder = useAtomCommand(serverEnvironment.createBotFolder, {
    label: "bot folder create",
  });
  const updateFolder = useAtomCommand(serverEnvironment.updateBotFolder, {
    label: "bot folder rename",
  });
  const updateBot = useAtomCommand(serverEnvironment.updateBot, { label: "bot update" });
  const trimmedName = name.trim();

  const submit = async () => {
    if (busy || trimmedName === "") return;
    setBusy(true);
    const { environmentId } = request;
    if (renaming !== null) {
      const result = await updateFolder({
        environmentId,
        input: { id: renaming.id, name: trimmedName },
      });
      setBusy(false);
      if (result._tag === "Success") close();
      return;
    }
    const result = await createFolder({ environmentId, input: { name: trimmedName } });
    if (result._tag === "Success" && request.kind === "create" && request.bot !== undefined) {
      await updateBot({
        environmentId,
        input: { id: request.bot.id, folderId: result.value.folder.id },
      });
    }
    setBusy(false);
    if (result._tag === "Success") close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-sm">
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
                <FolderIcon className="size-4" />
                {renaming === null ? <T>New folder</T> : <T>Rename folder</T>}
              </span>
            </DialogTitle>
            <DialogDescription>
              <T>Every bot in a folder loads the folder's memory.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt`Folder name`}
              autoFocus
              placeholder={gt`Folder name`}
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || trimmedName === ""}>
              {renaming === null ? <T>Create folder</T> : <T>Save</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
