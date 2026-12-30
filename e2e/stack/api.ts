// The built Start server (app/dist/server/server.js) on a port: the stack's own API (start.ts), and an API process of a test's own
// that it can kill and start again without disturbing the journeys beside it. Both use the stack's database, JWKS, relay, LiveKit
// and asset store (.data/assets under the repository).
//
//   const api = apiProcess(port); await api.start(); await api.kill(); await api.start(); …; await api.kill()
//
// The process ends with the test that started it even when that test's worker dies: it exits when its standard input closes.
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { nodeHandler } from "../../app/scripts/node-serve";
import { STACK } from "./config";

const FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(FILE), "../..");
const Stack = z.object({ serverEnv: z.record(z.string(), z.string()) });

/** Serve the built API from this process. */
export async function serveApi(env: Record<string, string>, port: number): Promise<void> {
  Object.assign(process.env, env, { DATABASE_URL: STACK.databaseUrl });
  const built = pathToFileURL(path.join(ROOT, "app", "dist", "server", "server.js")).href;
  const { default: app } = (await import(built)) as { default: { fetch(req: Request): Promise<Response> } };
  const server = createServer(nodeHandler((req) => app.fetch(req)));
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
}

/** An API process of the caller's own on `port`, with what the running stack's API runs with. */
export function apiProcess(port: number) {
  let child: ChildProcess | null = null;
  const healthy = () =>
    fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(2_000) }).then(
      (r) => r.ok,
      () => false,
    );
  return {
    /** Resolves when it answers. */
    async start(): Promise<void> {
      // Node itself, not the tsx command: that one starts a second process, which would outlive a kill.
      const started = spawn(process.execPath, ["--import", "tsx", FILE, String(port)], {
        cwd: ROOT,
        stdio: ["pipe", "ignore", "inherit"],
      });
      child = started;
      const until = Date.now() + 30_000;
      while (!(await healthy())) {
        if (started.exitCode !== null) throw new Error(`the API process on port ${port} exited with ${started.exitCode}`);
        if (Date.now() > until) throw new Error(`the API process on port ${port} did not answer within 30 seconds`);
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    /** Ends it at once, as a crash does: no request is finished. Resolves when it is gone; nothing when there is none. */
    async kill(): Promise<void> {
      const running = child;
      child = null;
      if (!running || running.exitCode !== null || running.signalCode !== null) return;
      const gone = once(running, "exit");
      running.kill("SIGKILL");
      await gone;
    },
  };
}

if (process.argv[1] === FILE) {
  process.stdin.on("close", () => process.exit(0)).resume();
  const { serverEnv } = Stack.parse(JSON.parse(readFileSync(path.join(ROOT, "test-results", "e2e-stack.json"), "utf8")));
  await serveApi(serverEnv, Number(process.argv[2]));
}
