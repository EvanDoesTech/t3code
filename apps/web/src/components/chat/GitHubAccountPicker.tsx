import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { memo } from "react";

import { setGitHubAccount, useGitHubAccount } from "~/githubAccount/githubAccountStore";
import { GitHubIcon } from "../Icons";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";

const AUTOMATIC_ACCOUNT = "__automatic__";

/**
 * Picks the GitHub login this project pushes with. The choice lives in the repository's
 * Git config, so every thread, worktree, agent and terminal in the project uses it.
 * Hidden unless Git Credential Manager holds more than one login and the local bridge,
 * which runs the git commands on this PC, is up.
 */
export const GitHubAccountPicker = memo(function GitHubAccountPicker({ cwd }: { cwd: string }) {
  const gt = useGT();
  const account = useGitHubAccount(cwd);
  if (account === null || account.accounts.length < 2) return null;
  const selected = account.pinned ?? account.defaultAccount;

  const selectAccount = (value: string) => {
    setGitHubAccount(cwd, value === AUTOMATIC_ACCOUNT ? null : value).catch((error: unknown) =>
      toastManager.add({
        type: "error",
        title: gt`Could not switch GitHub account`,
        description: error instanceof Error ? error.message : String(error),
      }),
    );
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            aria-label={gt`GitHub account this project pushes with: ${{
              account: selected ?? gt`chosen by Git`,
            }}`}
            size="xs"
            variant="outline"
            className="shrink-0"
          />
        }
      >
        <GitHubIcon aria-hidden="true" className="size-3.5" />
        <span className="max-w-28 truncate">{selected ?? gt`Account`}</span>
        <ChevronDownIcon aria-hidden="true" className="size-3 opacity-60" />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-48">
        <MenuGroup>
          <MenuGroupLabel>{gt`Push to GitHub as`}</MenuGroupLabel>
          <MenuRadioGroup value={account.pinned ?? AUTOMATIC_ACCOUNT} onValueChange={selectAccount}>
            {account.accounts.map((login) => (
              <MenuRadioItem key={login} value={login}>
                <span className="min-w-0 truncate">{login}</span>
              </MenuRadioItem>
            ))}
            <MenuRadioItem value={AUTOMATIC_ACCOUNT}>
              <span className="text-muted-foreground">
                {account.defaultAccount === null
                  ? gt`Let Git choose`
                  : gt`Default for all repos (${{ account: account.defaultAccount }})`}
              </span>
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
});
