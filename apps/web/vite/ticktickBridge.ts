// oxlint-disable effecttsgo/node-builtin-import -- A standalone loopback sidecar that runs outside the Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { Plugin } from "vite-plus";

import {
  TICKTICK_BRIDGE_HEADER,
  TICKTICK_BRIDGE_PORT,
  type TickTickBridgeTask,
  type TickTickBridgeTasksResponse,
} from "../src/ticktick/bridgeProtocol.ts";

// Run with `node apps/web/vite/ticktickBridge.ts`. It reads TickTick through Executor's MCP
// endpoint, so the Executor token stays in this process. Desktop strips the page's Origin
// header from outbound requests, so callers prove themselves with a key the build bakes in.

const EXECUTOR_MCP_URL = process.env.EXECUTOR_MCP_URL?.trim() || "https://mcp.executor.sh/mcp";
const FILTER_TASKS = 'tools["ticktick-mcp"].filter_tasks';
const COMPLETE_TASK = 'tools["ticktick-mcp"].complete_task';
const STALE_AFTER_MS = 60_000;

// Derived from the Executor token, so a build and a restarted bridge agree without sharing state.
function bridgeKeyFor(executorToken: string) {
  return NodeCrypto.createHmac("sha256", executorToken)
    .update("t3code-ticktick-bridge")
    .digest("hex");
}

function hasBridgeKey(header: string | string[] | undefined, key: string) {
  if (typeof header !== "string" || header.length !== key.length) return false;
  return NodeCrypto.timingSafeEqual(Buffer.from(header), Buffer.from(key));
}

interface RawTask {
  readonly id?: string | null;
  readonly projectId?: string | null;
  readonly title?: string | null;
  readonly dueDate?: string | null;
  readonly isAllDay?: boolean | null;
  readonly priority?: number | null;
  readonly sortOrder?: number | null;
  readonly status?: number | null;
}

class ExecutorMcpClient {
  private sessionId: string | undefined;
  private nextId = 1;
  private readonly token: string;

  constructor(token: string) {
    this.token = token;
  }

  async callTool(path: string, input: unknown): Promise<unknown> {
    if (!this.sessionId) await this.initialize();
    const first = await this.callOnce(path, input).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    if ("value" in first) return first.value;
    // post() clears the session when Executor forgets it; start a new one and retry once.
    if (this.sessionId) throw first.error;
    await this.initialize();
    return this.callOnce(path, input);
  }

  private async callOnce(path: string, input: unknown): Promise<unknown> {
    const result = await this.request("tools/call", {
      name: "call",
      arguments: { calls: { path, input } },
    });
    const envelope = readToolEnvelope(result);
    const execution = envelope?.execution;
    if (!execution?.ok) {
      throw new Error(execution?.error?.message ?? `Executor could not run ${path}`);
    }
    const call = execution.value;
    if (!call?.ok) throw new Error(call?.error?.message ?? `${path} failed`);
    if (call.value?.isError) throw new Error(textOf(call.value) || `${path} returned an error`);
    return call.value;
  }

  private async initialize(): Promise<void> {
    await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t3code-ticktick-bridge", version: "1.0.0" },
    });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  private async request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.post({ jsonrpc: "2.0", id, method, params });
    const messages = await readMessages(response);
    const reply = messages.find((message) => message.id === id);
    if (!reply) throw new Error(`Executor sent no reply to ${method}`);
    if (reply.error) throw new Error(reply.error.message ?? `${method} failed`);
    return reply.result;
  }

  private async post(body: unknown): Promise<Response> {
    const response = await fetch(EXECUTOR_MCP_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status === 404 && this.sessionId) {
      this.sessionId = undefined;
      throw new Error("Executor ended the MCP session");
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error("Executor rejected the token. Check EXECUTOR_API_KEY in .env.");
    }
    if (!response.ok) throw new Error(`Executor answered ${response.status}`);
    this.sessionId = response.headers.get("mcp-session-id") ?? this.sessionId;
    return response;
  }
}

interface JsonRpcMessage {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
}

async function readMessages(response: Response): Promise<JsonRpcMessage[]> {
  const text = await response.text();
  if (!text.trim()) return [];
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[];
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  return text
    .split(/\r?\n\r?\n/)
    .map((event) =>
      event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n"),
    )
    .filter((data) => data.length > 0)
    .map((data) => JSON.parse(data) as JsonRpcMessage);
}

interface ToolEnvelope {
  readonly execution?: {
    readonly ok?: boolean;
    readonly error?: { readonly message?: string };
    readonly value?: {
      readonly ok?: boolean;
      readonly error?: { readonly message?: string };
      readonly value?: {
        readonly isError?: boolean;
        readonly content?: ReadonlyArray<{ readonly text?: string }>;
        readonly structuredContent?: { readonly result?: unknown };
      };
    };
  };
}

// Executor's `call` tool answers with its JSON envelope as structured content, or as text.
function readToolEnvelope(result: unknown): ToolEnvelope | undefined {
  const value = result as {
    structuredContent?: ToolEnvelope;
    content?: ReadonlyArray<{ text?: string }>;
  };
  if (value?.structuredContent?.execution) return value.structuredContent;
  const text = value?.content?.find((part) => typeof part.text === "string")?.text;
  return text ? (JSON.parse(text) as ToolEnvelope) : undefined;
}

function textOf(value: { readonly content?: ReadonlyArray<{ readonly text?: string }> }) {
  return (value.content ?? []).map((part) => part.text ?? "").join("\n");
}

function toBridgeTask(raw: RawTask): TickTickBridgeTask | undefined {
  if (!raw.id || !raw.projectId || raw.status !== 0) return undefined;
  return {
    id: raw.id,
    projectId: raw.projectId,
    title: raw.title?.trim() || "(untitled)",
    // TickTick sends offsets as -0500, which Date.parse can't read.
    dueDate: raw.dueDate?.replace(/([+-]\d{2})(\d{2})$/, "$1:$2") ?? null,
    isAllDay: raw.isAllDay ?? false,
    priority: raw.priority ?? 0,
    sortOrder: raw.sortOrder ?? 0,
  };
}

function compareTasks(a: TickTickBridgeTask, b: TickTickBridgeTask) {
  if (a.dueDate && b.dueDate) return Date.parse(a.dueDate) - Date.parse(b.dueDate);
  if (a.dueDate) return -1;
  if (b.dueDate) return 1;
  return a.sortOrder - b.sortOrder;
}

function createTaskCache(client: ExecutorMcpClient) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let state: TickTickBridgeTasksResponse = { tasks: [], fetchedAt: null, error: null };
  let inFlight: Promise<void> | undefined;
  const completing = new Set<string>();

  const refresh = () =>
    (inFlight ??= client
      .callTool(FILTER_TASKS, { filter: { status: [0] }, client_timezone: timeZone })
      .then((value) => {
        const result = (value as { structuredContent?: { result?: RawTask[] } }).structuredContent
          ?.result;
        const tasks = (result ?? [])
          .map(toBridgeTask)
          .filter((task): task is TickTickBridgeTask => task !== undefined)
          .filter((task) => !completing.has(task.id))
          .toSorted(compareTasks);
        state = { tasks, fetchedAt: new Date().toISOString(), error: null };
      })
      .catch((error: unknown) => {
        state = { ...state, error: error instanceof Error ? error.message : String(error) };
      })
      .finally(() => {
        inFlight = undefined;
      }));

  return {
    async read(force: boolean): Promise<TickTickBridgeTasksResponse> {
      const age = state.fetchedAt ? Date.now() - Date.parse(state.fetchedAt) : Infinity;
      if (state.fetchedAt === null || force) {
        await refresh();
      } else if (age > STALE_AFTER_MS) {
        void refresh();
      }
      return state;
    },
    async complete(projectId: string, taskId: string): Promise<void> {
      completing.add(taskId);
      state = { ...state, tasks: state.tasks.filter((task) => task.id !== taskId) };
      const completed = await client
        .callTool(COMPLETE_TASK, { project_id: projectId, task_id: taskId })
        .then(
          () => true,
          (error: unknown) => error,
        );
      completing.delete(taskId);
      if (completed !== true) {
        void refresh();
        throw completed;
      }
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

function startBridge(executorToken: string, log: (message: string) => void) {
  const cache = createTaskCache(new ExecutorMcpClient(executorToken));
  const bridgeKey = bridgeKeyFor(executorToken);
  const server: NodeHttp.Server = NodeHttp.createServer((req, res) => {
    // Any origin may ask; only a caller holding the bridge key gets an answer.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", `content-type, ${TICKTICK_BRIDGE_HEADER}`);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.headers["access-control-request-private-network"]) {
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (!hasBridgeKey(req.headers[TICKTICK_BRIDGE_HEADER], bridgeKey)) {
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

    if (req.method === "GET" && url.pathname === "/tasks") {
      cache.read(url.searchParams.get("refresh") === "1").then((state) => send(200, state), fail);
      return;
    }
    if (req.method === "POST" && url.pathname === "/tasks/complete") {
      readJsonBody(req)
        .then((body) => {
          const { projectId, taskId } = body as { projectId?: unknown; taskId?: unknown };
          if (typeof projectId !== "string" || typeof taskId !== "string") {
            send(400, { error: "projectId and taskId are required" });
            return;
          }
          return cache.complete(projectId, taskId).then(() => send(200, { ok: true }));
        })
        .catch(fail);
      return;
    }
    send(404, { error: "Not found" });
  });
  server.on("error", (error) => {
    log(`[TickTick] bridge stopped: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(TICKTICK_BRIDGE_PORT, "127.0.0.1", () =>
    log(`[TickTick] bridge on http://127.0.0.1:${TICKTICK_BRIDGE_PORT}`),
  );
}

/** Bakes the bridge key into the web build, for dev and for `vp build` alike. */
export function ticktickBridgeKeyPlugin(): Plugin {
  const executorToken = process.env.EXECUTOR_API_KEY?.trim();
  return {
    name: "t3code:ticktick-bridge-key",
    config: () => ({
      define: {
        "import.meta.env.VITE_TICKTICK_BRIDGE_KEY": JSON.stringify(
          executorToken ? bridgeKeyFor(executorToken) : "",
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
  const executorToken = process.env.EXECUTOR_API_KEY?.trim();
  if (!executorToken) {
    console.error(`[TickTick] EXECUTOR_API_KEY is missing from ${envFile}`);
    process.exit(1);
  }
  startBridge(executorToken, (message) => console.log(`${new Date().toISOString()} ${message}`));
}
