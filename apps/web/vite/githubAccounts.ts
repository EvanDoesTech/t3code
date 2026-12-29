// oxlint-disable effecttsgo/node-builtin-import -- Runs inside the standalone loopback bridge, outside the Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { GitHubAccountResponse } from "../src/githubAccount/githubAccountProtocol.ts";

/**
 * Repository-local pin Git Credential Manager reads to pick a GitHub login. Living in
 * `.git/config` makes it per project: every worktree, thread, agent and terminal in the
 * repository pushes as that account.
 */
export const GITHUB_ACCOUNT_CONFIG_KEY = "credential.https://github.com.username";

const GITHUB_LOGIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const HTTPS_GITHUB_REMOTE_PATTERN = /^https:\/\/github\.com(?::443)?\//i;
const EMPTY: GitHubAccountResponse = { accounts: [], pinned: null, defaultAccount: null };

interface GitResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runGit(cwd: string, args: ReadonlyArray<string>): Promise<GitResult> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      [...args],
      {
        cwd,
        timeout: 10_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : null;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

export function isGitHubLogin(value: unknown): value is string {
  return typeof value === "string" && GITHUB_LOGIN_PATTERN.test(value);
}

/** Only an absolute path to an existing folder is worth handing to git. */
export function isUsableCwd(value: unknown): value is string {
  if (typeof value !== "string" || !NodePath.isAbsolute(value)) return false;
  return NodeFS.statSync(value, { throwIfNoEntry: false })?.isDirectory() === true;
}

/**
 * Only an HTTPS GitHub URL without an embedded user asks the credential helper for a login.
 * SSH remotes use keys and `https://user@github.com/...` fixes the user in the URL.
 */
export function isHttpsGitHubRemote(url: string): boolean {
  return HTTPS_GITHUB_REMOTE_PATTERN.test(url.trim());
}

/** Parses `git credential-manager github list`: one login per line. */
export function parseCredentialManagerAccounts(stdout: string): string[] {
  const accounts = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const login = line.trim();
    if (GITHUB_LOGIN_PATTERN.test(login)) accounts.add(login);
  }
  return [...accounts].toSorted((left, right) =>
    left.localeCompare(right, undefined, { sensitivity: "base" }),
  );
}

async function readPushUrl(cwd: string): Promise<string | null> {
  const remotes = await runGit(cwd, ["remote"]);
  if (remotes.code !== 0) return null;
  const names = remotes.stdout.split(/\r?\n/).filter((name) => name.trim().length > 0);
  const remote = names.includes("origin") ? "origin" : names[0];
  if (remote === undefined) return null;
  const url = await runGit(cwd, ["remote", "get-url", "--push", remote]);
  return url.code === 0 ? url.stdout.trim() : null;
}

/** The login one config level resolves for `pushUrl`, or null when it sets none. */
async function readUsername(cwd: string, scope: string, pushUrl: string) {
  const result = await runGit(cwd, [
    "config",
    scope,
    "--get-urlmatch",
    "credential.username",
    pushUrl,
  ]);
  const login = result.code === 0 ? result.stdout.trim() : "";
  return login.length > 0 ? login : null;
}

export async function getGitHubAccount(cwd: string): Promise<GitHubAccountResponse> {
  const pushUrl = await readPushUrl(cwd);
  if (pushUrl === null || !isHttpsGitHubRemote(pushUrl)) return EMPTY;
  const [list, pinned, globalAccount, systemAccount] = await Promise.all([
    runGit(cwd, ["credential-manager", "github", "list"]),
    readUsername(cwd, "--local", pushUrl),
    readUsername(cwd, "--global", pushUrl),
    readUsername(cwd, "--system", pushUrl),
  ]);
  return {
    accounts: list.code === 0 ? parseCredentialManagerAccounts(list.stdout) : [],
    pinned,
    defaultAccount: globalAccount ?? systemAccount,
  };
}

/** Pins `account` in this repository's own config, or removes the pin for `null`. */
export async function setGitHubAccount(
  cwd: string,
  account: string | null,
): Promise<GitHubAccountResponse> {
  const result = await runGit(
    cwd,
    account === null
      ? ["config", "--local", "--unset-all", GITHUB_ACCOUNT_CONFIG_KEY]
      : ["config", "--local", GITHUB_ACCOUNT_CONFIG_KEY, account],
  );
  // `--unset-all` exits 5 when there was no pin to remove.
  if (result.code !== 0 && !(account === null && result.code === 5)) {
    throw new Error(
      result.stderr.trim() || "Could not save the GitHub account for this repository.",
    );
  }
  return getGitHubAccount(cwd);
}
