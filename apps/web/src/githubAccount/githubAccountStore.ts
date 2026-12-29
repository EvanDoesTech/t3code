import { useSyncExternalStore } from "react";

import { localBridgeFetch } from "../localBridge/client";
import {
  GITHUB_ACCOUNT_BRIDGE_PATH,
  type GitHubAccountResponse,
  type SetGitHubAccountRequest,
} from "./githubAccountProtocol";

/** Last answer per project folder. A missing entry means nothing has loaded yet. */
const accounts = new Map<string, GitHubAccountResponse>();
const listeners = new Map<string, Set<() => void>>();
const subscribers = new Map<string, (listener: () => void) => () => void>();

async function bridgeRequest(query: string, init?: RequestInit) {
  const response = await localBridgeFetch(GITHUB_ACCOUNT_BRIDGE_PATH + query, init);
  const body = (await response.json()) as GitHubAccountResponse | { readonly error?: string };
  if (!response.ok || !("accounts" in body)) {
    throw new Error(("error" in body && body.error) || `Bridge answered ${response.status}`);
  }
  return body;
}

function publish(cwd: string, account: GitHubAccountResponse) {
  accounts.set(cwd, account);
  for (const listener of listeners.get(cwd) ?? []) listener();
}

/** A bridge that is down just leaves the picker hidden. */
function load(cwd: string) {
  bridgeRequest(`?cwd=${encodeURIComponent(cwd)}`).then(
    (account) => publish(cwd, account),
    () => undefined,
  );
}

/** One stable subscribe per folder; it loads on first use and again when the window regains focus. */
function subscribeTo(cwd: string) {
  let subscribe = subscribers.get(cwd);
  if (subscribe) return subscribe;
  const onFocus = () => load(cwd);
  subscribe = (listener) => {
    let folderListeners = listeners.get(cwd);
    if (!folderListeners) listeners.set(cwd, (folderListeners = new Set()));
    folderListeners.add(listener);
    if (folderListeners.size === 1) {
      load(cwd);
      window.addEventListener("focus", onFocus);
    }
    return () => {
      folderListeners.delete(listener);
      if (folderListeners.size === 0) window.removeEventListener("focus", onFocus);
    };
  };
  subscribers.set(cwd, subscribe);
  return subscribe;
}

export function useGitHubAccount(cwd: string): GitHubAccountResponse | null {
  return useSyncExternalStore(subscribeTo(cwd), () => accounts.get(cwd) ?? null);
}

/** Pins `account` for the project at `cwd`, or clears the pin for `null`. */
export async function setGitHubAccount(cwd: string, account: string | null) {
  const request: SetGitHubAccountRequest = { cwd, account };
  publish(cwd, await bridgeRequest("", { method: "POST", body: JSON.stringify(request) }));
}
