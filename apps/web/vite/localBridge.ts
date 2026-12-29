// oxlint-disable effecttsgo/node-builtin-import -- A standalone loopback sidecar that runs outside the Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { Plugin } from "vite-plus";

import { GITHUB_ACCOUNT_BRIDGE_PATH } from "../src/githubAccount/githubAccountProtocol.ts";
import { LOCAL_BRIDGE_HEADER, LOCAL_BRIDGE_PORT } from "../src/localBridge/protocol.ts";
import {
  PROJECT_TRACKER_COMPLETE_PATH,
  PROJECT_TRACKER_TODOS_PATH,
  type ProjectTrackerSnapshot,
  type ProjectTrackerTodosResponse,
} from "../src/projectTracker/protocol.ts";
import {
  getGitHubAccount,
  isGitHubLogin,
  isUsableCwd,
  setGitHubAccount,
} from "./githubAccounts.ts";

// Run with `node apps/web/vite/localBridge.ts`. It reads project-tracker's Convex HTTP API
// (`/t3/*`), so the API key stays in this process. Desktop strips the page's Origin header
// from outbound requests, so callers prove themselves with a key the build bakes in.

const STALE_AFTER_MS = 30_000;

interface ProjectTrackerConfig {
  /** The Convex deployment's `.convex.site` origin. */
  readonly url: string;
  readonly apiKey: string;
}

function readProjectTrackerConfig(): ProjectTrackerConfig | undefined {
  const url = process.env.PROJECT_TRACKER_API_URL?.trim().replace(/\/+$/, "");
  const apiKey = process.env.PROJECT_TRACKER_API_KEY?.trim();
  return url && apiKey ? { url, apiKey } : undefined;
}

// Derived from the API key, so a build and a restarted bridge agree without sharing state.
function bridgeKeyFor(apiKey: string) {
  return NodeCrypto.createHmac("sha256", apiKey).update("t3code-local-bridge").digest("hex");
}

function hasBridgeKey(header: string | string[] | undefined, key: string) {
  if (typeof header !== "string" || header.length !== key.length) return false;
  return NodeCrypto.timingSafeEqual(Buffer.from(header), Buffer.from(key));
}

function createProjectTrackerClient(config: ProjectTrackerConfig) {
  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(config.url + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 401) {
      throw new Error("project-tracker rejected the key. Check PROJECT_TRACKER_API_KEY in .env.");
    }
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!response.ok) throw new Error(body?.error ?? `project-tracker answered ${response.status}`);
    return body;
  };

  let state: ProjectTrackerTodosResponse = {
    projects: [],
    groups: [],
    tasks: [],
    fetchedAt: null,
    error: null,
  };
  let inFlight: Promise<void> | undefined;

  const refresh = () =>
    (inFlight ??= call("/t3/todos")
      .then((body) => {
        const snapshot = body as ProjectTrackerSnapshot;
        state = {
          projects: snapshot.projects,
          groups: snapshot.groups,
          tasks: snapshot.tasks,
          fetchedAt: new Date().toISOString(),
          error: null,
        };
      })
      .catch((error: unknown) => {
        state = { ...state, error: error instanceof Error ? error.message : String(error) };
      })
      .finally(() => {
        inFlight = undefined;
      }));

  return {
    async read(force: boolean): Promise<ProjectTrackerTodosResponse> {
      const age = state.fetchedAt ? Date.now() - Date.parse(state.fetchedAt) : Infinity;
      if (state.fetchedAt === null || force) {
        await refresh();
      } else if (age > STALE_AFTER_MS) {
        void refresh();
      }
      return state;
    },
    async setCompleted(taskId: string, completed: boolean): Promise<void> {
      await call("/t3/tasks/complete", {
        method: "POST",
        body: JSON.stringify({ taskId, completed }),
      });
      const completedAt = completed ? Date.now() : null;
      state = {
        ...state,
        tasks: state.tasks.map((task) =>
          task.id === taskId ? { ...task, completed, completedAt } : task,
        ),
      };
    },
  };
}

async function readJsonBody(req: NodeHttp.IncomingMessage): Promise<unknown> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw new Error("Request body too large");
  }
  return JSON.parse(body || "{}");
}

function startBridge(config: ProjectTrackerConfig, log: (message: string) => void) {
  const tracker = createProjectTrackerClient(config);
  const bridgeKey = bridgeKeyFor(config.apiKey);
  const server: NodeHttp.Server = NodeHttp.createServer((req, res) => {
    // Any origin may ask; only a caller holding the bridge key gets an answer.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", `content-type, ${LOCAL_BRIDGE_HEADER}`);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.headers["access-control-request-private-network"]) {
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (!hasBridgeKey(req.headers[LOCAL_BRIDGE_HEADER], bridgeKey)) {
      res.writeHead(403).end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const fail = (error: unknown) =>
      send(502, { error: error instanceof Error ? error.message : String(error) });

    if (req.method === "GET" && url.pathname === PROJECT_TRACKER_TODOS_PATH) {
      tracker.read(url.searchParams.get("refresh") === "1").then((state) => send(200, state), fail);
      return;
    }
    if (req.method === "POST" && url.pathname === PROJECT_TRACKER_COMPLETE_PATH) {
      readJsonBody(req)
        .then((body) => {
          const { taskId, completed } = body as { taskId?: unknown; completed?: unknown };
          if (typeof taskId !== "string" || typeof completed !== "boolean") {
            send(400, { error: "taskId and completed are required" });
            return;
          }
          return tracker.setCompleted(taskId, completed).then(() => send(200, { ok: true }));
        })
        .catch(fail);
      return;
    }
    if (req.method === "GET" && url.pathname === GITHUB_ACCOUNT_BRIDGE_PATH) {
      const cwd = url.searchParams.get("cwd");
      if (!isUsableCwd(cwd)) {
        send(400, { error: "cwd must be an existing folder" });
        return;
      }
      getGitHubAccount(cwd).then((account) => send(200, account), fail);
      return;
    }
    if (req.method === "POST" && url.pathname === GITHUB_ACCOUNT_BRIDGE_PATH) {
      readJsonBody(req)
        .then((body) => {
          const { cwd, account } = body as { cwd?: unknown; account?: unknown };
          if (!isUsableCwd(cwd) || (account !== null && !isGitHubLogin(account))) {
            send(400, { error: "cwd must be a folder and account a GitHub login or null" });
            return;
          }
          return setGitHubAccount(cwd, account).then((result) => send(200, result));
        })
        .catch(fail);
      return;
    }
    send(404, { error: "Not found" });
  });
  server.on("error", (error) => {
    log(`[bridge] stopped: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(LOCAL_BRIDGE_PORT, "127.0.0.1", () =>
    log(`[bridge] listening on http://127.0.0.1:${LOCAL_BRIDGE_PORT}`),
  );
}

/** Bakes the bridge key into the web build, for dev and for `vp build` alike. */
export function localBridgeKeyPlugin(): Plugin {
  const config = readProjectTrackerConfig();
  return {
    name: "t3code:local-bridge-key",
    config: () => ({
      define: {
        "import.meta.env.VITE_LOCAL_BRIDGE_KEY": JSON.stringify(
          config ? bridgeKeyFor(config.apiKey) : "",
        ),
      },
    }),
  };
}

if (
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodeURL.fileURLToPath(import.meta.url)
) {
  const envFile = NodeURL.fileURLToPath(new URL("../../../.env", import.meta.url));
  process.loadEnvFile(envFile);
  const config = readProjectTrackerConfig();
  if (!config) {
    console.error(
      `[bridge] PROJECT_TRACKER_API_URL and PROJECT_TRACKER_API_KEY must be set in ${envFile}`,
    );
    process.exit(1);
  }
  startBridge(config, (message) => console.log(`${new Date().toISOString()} ${message}`));
}
