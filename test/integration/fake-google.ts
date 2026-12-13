// A fake of the parts of Google that spec 077 uses, served over real HTTP on a local port: the OAuth token and revoke endpoints
// and Calendar v3 events (insert, patch, delete) on the primary calendar. It answers as Google does for the cases the server
// handles (409 for an event id that exists, 404 for one that does not, 400 invalid_grant for an unknown refresh token), so a
// change in what the server sends fails the tests. Nothing here talks to Google.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const SCOPE = "https://www.googleapis.com/auth/calendar.events";

export interface Seen {
  method: string;
  path: string;
  form?: Record<string, string>;
  json?: Record<string, unknown>;
  auth?: string;
}

export interface FakeGoogle {
  origin: string;
  seen: Seen[];
  /** Events by id, as Google keeps them (a deleted event stays, cancelled). */
  events: Map<string, Record<string, unknown> & { status: string }>;
  /** Codes the token endpoint accepts, and what each grants. */
  codes: Map<string, { refresh?: string; scope: string }>;
  /** When set, every Calendar call answers this status. */
  failCalendarWith: number | null;
  /** Milliseconds every Calendar call waits before answering. */
  calendarDelayMs: number;
  close(): Promise<void>;
}

async function read(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startFakeGoogle(): Promise<FakeGoogle> {
  const refreshTokens = new Set<string>();
  const accessTokens = new Set<string>();
  let issued = 0;
  const fake: Omit<FakeGoogle, "origin" | "close"> = {
    seen: [],
    events: new Map(),
    codes: new Map(),
    failCalendarWith: null,
    calendarDelayMs: 0,
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const raw = await read(req);
      const type = req.headers["content-type"] ?? "";
      const form = type.startsWith("application/x-www-form-urlencoded")
        ? Object.fromEntries(new URLSearchParams(raw))
        : undefined;
      const json = type.startsWith("application/json") && raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
      fake.seen.push({ method: req.method ?? "", path: url.pathname, form, json, auth: req.headers.authorization });
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };

      if (req.method === "POST" && url.pathname === "/token") {
        if (form?.grant_type === "authorization_code") {
          const granted = form.code ? fake.codes.get(form.code) : undefined;
          if (!granted) return send(400, { error: "invalid_grant" });
          fake.codes.delete(form.code!);
          if (granted.refresh) refreshTokens.add(granted.refresh);
          const access = `access-${++issued}`;
          accessTokens.add(access);
          return send(200, { access_token: access, refresh_token: granted.refresh, scope: granted.scope, expires_in: 3599 });
        }
        if (form?.grant_type === "refresh_token" && form.refresh_token && refreshTokens.has(form.refresh_token)) {
          const access = `access-${++issued}`;
          accessTokens.add(access);
          return send(200, { access_token: access, scope: SCOPE, expires_in: 3599 });
        }
        return send(400, { error: "invalid_grant" });
      }
      if (req.method === "POST" && url.pathname === "/revoke") {
        if (form?.token) refreshTokens.delete(form.token);
        return send(200, {});
      }

      const m = /^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/.exec(url.pathname);
      if (m) {
        if (fake.calendarDelayMs) await new Promise((r) => setTimeout(r, fake.calendarDelayMs));
        const bearer = req.headers.authorization?.replace(/^Bearer /, "");
        if (!bearer || !accessTokens.has(bearer)) return send(401, { error: { code: 401 } });
        if (fake.failCalendarWith) return send(fake.failCalendarWith, { error: { code: fake.failCalendarWith } });
        const id = m[1] ? decodeURIComponent(m[1]) : undefined;
        if (req.method === "POST" && !id) {
          const newId = String(json?.id ?? `gen${fake.events.size}`);
          if (fake.events.has(newId))
            return send(409, { error: { code: 409, message: "The requested identifier already exists." } });
          const event = { ...json, id: newId, status: "confirmed" };
          fake.events.set(newId, event);
          return send(200, event);
        }
        const event = id ? fake.events.get(id) : undefined;
        if (!event) return send(404, { error: { code: 404 } });
        if (req.method === "PATCH") {
          Object.assign(event, json);
          return send(200, event);
        }
        if (req.method === "DELETE") {
          if (event.status === "cancelled") return send(410, { error: { code: 410 } });
          event.status = "cancelled";
          return send(204);
        }
      }
      send(404, { error: "not found" });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(fake, {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}
