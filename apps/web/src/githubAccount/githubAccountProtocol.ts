/** Served by the local bridge (`vite/localBridge.ts`), which already runs on this PC with a build-baked key. */
export const GITHUB_ACCOUNT_BRIDGE_PATH = "/github-account";

/**
 * The GitHub logins Git Credential Manager holds, and the one Git uses for this
 * repository. `accounts` is empty when the folder is not a repository with an HTTPS
 * GitHub remote, or the credential manager is missing.
 */
export interface GitHubAccountResponse {
  readonly accounts: ReadonlyArray<string>;
  /** This repository's own pin, or null when it has none. */
  readonly pinned: string | null;
  /** The login Git falls back to without a pin, from the user or system config. */
  readonly defaultAccount: string | null;
}

export interface SetGitHubAccountRequest {
  readonly cwd: string;
  /** `null` removes the repository's pin so Git picks an account itself again. */
  readonly account: string | null;
}
