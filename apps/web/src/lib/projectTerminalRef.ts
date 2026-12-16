import { ThreadId, type ScopedProjectRef, type ScopedThreadRef } from "@t3tools/contracts";

/**
 * Terminals in T3 Code belong to a *project*, not a thread: every thread in a
 * project shares one terminal namespace. The server and client-runtime treat a
 * terminal's owner id as an opaque string (validated only as a non-empty
 * `threadId`), so we make terminals per-project entirely on the client by using
 * the project id as that owner id.
 *
 * This returns a {@link ScopedThreadRef}-shaped value whose `threadId` IS the
 * project id, so it drops straight into the thread-keyed terminal stores and the
 * `terminalEnvironment.open/write/close/attach` RPCs. Because
 * `scopedRefKey` keys both refs off `${environmentId}:${localId}`, the resulting
 * key is byte-identical to `scopedProjectKey(ref)` — i.e. it round-trips through
 * `parseScopedProjectKey`.
 */
export function projectTerminalRef(ref: ScopedProjectRef): ScopedThreadRef {
  return { environmentId: ref.environmentId, threadId: ThreadId.make(ref.projectId) };
}
