import { LOCAL_BRIDGE_HEADER, LOCAL_BRIDGE_PORT } from "./protocol";

const BRIDGE_ORIGIN = `http://127.0.0.1:${LOCAL_BRIDGE_PORT}`;

/** Calls the local bridge with the build's key. Rejects only when the bridge can't be reached. */
export function localBridgeFetch(path: string, init?: RequestInit) {
  return fetch(BRIDGE_ORIGIN + path, {
    ...init,
    headers: {
      [LOCAL_BRIDGE_HEADER]: import.meta.env.VITE_LOCAL_BRIDGE_KEY ?? "",
      "content-type": "application/json",
    },
  });
}
