// Acceptance tests for spec 077 T-001 (a room's time, its .ics and the personal calendar feed), L2: real Postgres through the
// route tree. Each test first asserts its route is served, so on a base without scheduling it fails there.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const SCHEDULE = "/api/v1/rooms/$roomId/schedule";
const ICS = "/api/v1/rooms/$roomId/calendar.ics";
const FEED = "/api/v1/calendar/feed/$token";

function served(method: string, p: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(p);
  const r = route as { fullPath?: string; options?: { server?: { handlers?: Record<string, unknown> } } } | undefined;
  if (r?.fullPath?.replace(/\/$/, "") !== p) return undefined;
  return r.options?.server?.handlers?.[method];
}

const load = async () => (await import("../../test/integration/harness")).harness(getRouter());
type H = Awaited<ReturnType<typeof load>>;
type ErrorJson = { error: { code: string } };
type Schedule = { startsAt: string; durationMinutes: number; cancelledAt: string | null; sequence: number };
const code = (r: { status: number; json: unknown }) => `${r.status} ${(r.json as ErrorJson | null)?.error?.code ?? ""}`.trim();

let nextUser = 963_000 + Math.floor(Math.random() * 1000) * 50;
const fresh = () => `t${randomBytes(4).toString("hex")}`;

async function setup(h: H) {
  const rachel = { id: nextUser++, token: "" };
  rachel.token = await h.token(rachel.id, { name: "Rachel" });
  const ben = { id: nextUser++, token: "" };
  ben.token = await h.token(ben.id, { name: "Ben" });
  const w = fresh();
  const created = await h.call("POST", "/api/v1/rooms", { token: rachel.token, body: { title: `Bava Metzia, 21 ${w}` } });
  const roomId = (created.json as { id: string }).id;
  expect((await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: ben.token })).status).toBe(200);
  return { rachel, ben, roomId, title: `Bava Metzia, 21 ${w}` };
}

/** A GET of a calendar route, as text (text/calendar is not JSON). */
async function ics(h: H, path: string, token?: string): Promise<{ status: number; type: string | null; text: string }> {
  const res = await h.call("GET", path, token ? { token } : {});
  return { status: res.status, type: res.headers.get("content-type"), text: new TextDecoder().decode(res.bytes) };
}

const unfold = (text: string) => text.replace(/\r\n /g, "").split("\r\n");

describe("spec 077: a room's time and its calendars", () => {
  // @feature ROOM-058 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
  // @ac 077/AC-001
  it("lets the owner set, move and cancel the time; every member reads it; a member may not change it", async () => {
    expect(served("PUT", SCHEDULE), `PUT ${SCHEDULE} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, roomId } = await setup(h);
    expect((await h.call("GET", `/api/v1/rooms/${roomId}`, { token: ben.token })).json).not.toHaveProperty("schedule");

    // Tuesday 20:00 in Jerusalem (UTC+2) for an hour
    const set = await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: rachel.token,
      body: { startsAt: "2026-12-15T20:00:00+02:00", durationMinutes: 60 },
    });
    expect(set.status).toBe(200);
    const read = (await h.call("GET", `/api/v1/rooms/${roomId}`, { token: ben.token })).json as { schedule: Schedule };
    expect(read.schedule).toEqual({ startsAt: "2026-12-15T18:00:00.000Z", durationMinutes: 60, cancelledAt: null, sequence: 1 });

    const moved = await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: rachel.token,
      body: { startsAt: "2026-12-16T18:30:00Z", durationMinutes: 90 },
    });
    expect((moved.json as { schedule: Schedule }).schedule).toMatchObject({ startsAt: "2026-12-16T18:30:00.000Z", sequence: 2 });

    const cancelled = await h.call("DELETE", `/api/v1/rooms/${roomId}/schedule`, { token: rachel.token });
    expect(cancelled.status).toBe(200);
    expect((cancelled.json as { schedule: Schedule }).schedule.cancelledAt).toMatch(/^\d{4}-/);
    expect((cancelled.json as { schedule: Schedule }).schedule.sequence).toBe(3);

    expect(
      code(
        await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
          token: ben.token,
          body: { startsAt: "2026-12-16T18:30:00Z", durationMinutes: 60 },
        }),
      ),
    ).toBe("403 room.forbidden");
    expect(code(await h.call("DELETE", `/api/v1/rooms/${roomId}/schedule`, { token: ben.token }))).toBe("403 room.forbidden");
    for (const durationMinutes of [10, 481])
      expect(
        code(
          await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
            token: rachel.token,
            body: { startsAt: "2026-12-16T18:30:00Z", durationMinutes },
          }),
        ),
      ).toBe("400 request.invalid");
  });

  // @ac 077/AC-003
  it("answers a member the room's .ics: one event, UTC times, the link, a growing SEQUENCE, then CANCELLED", async () => {
    expect(served("GET", ICS), `GET ${ICS} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, roomId, title } = await setup(h);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}/calendar.ics`, { token: ben.token }))).toBe(
      "404 schedule.not_found",
    );
    await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: rachel.token,
      body: { startsAt: "2026-12-15T18:00:00Z", durationMinutes: 45 },
    });
    const first = await ics(h, `/api/v1/rooms/${roomId}/calendar.ics`, ben.token);
    expect(first.status).toBe(200);
    expect(first.type).toBe("text/calendar; charset=utf-8");
    const lines = unfold(first.text);
    expect(lines.filter((l) => l === "BEGIN:VEVENT").length).toBe(1);
    expect(lines).toEqual(
      expect.arrayContaining([
        `UID:room-${roomId}@social.sefaria.org`,
        "DTSTART:20261215T180000Z",
        "DTEND:20261215T184500Z",
        "SEQUENCE:1",
        "STATUS:CONFIRMED",
        `SUMMARY:${title.replace(",", "\\,")}`,
        `URL:https://www.sefaria.org/social/r/${roomId}`,
        `DESCRIPTION:Join: https://www.sefaria.org/social/r/${roomId}`,
      ]),
    );

    await h.call("DELETE", `/api/v1/rooms/${roomId}/schedule`, { token: rachel.token });
    const after = unfold((await ics(h, `/api/v1/rooms/${roomId}/calendar.ics`, ben.token)).text);
    expect(after).toEqual(expect.arrayContaining(["SEQUENCE:2", "STATUS:CANCELLED"]));

    const outsider = await h.token(nextUser++, { name: "Outsider" });
    expect((await ics(h, `/api/v1/rooms/${roomId}/calendar.ics`, outsider)).status).toBe(404);
  });

  // @feature API-082 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
  // @ac 077/AC-004
  it("gives a private feed address read without a token, listing the person's scheduled rooms; a new address ends the old", async () => {
    expect(served("GET", FEED), `GET ${FEED} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, roomId } = await setup(h);
    await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: rachel.token,
      body: { startsAt: new Date(Date.now() + 86_400_000).toISOString(), durationMinutes: 60 },
    });
    // A room Ben is not in stays out of his feed.
    const other = await h.call("POST", "/api/v1/rooms", { token: rachel.token, body: { title: "Not Ben's" } });
    await h.call("PUT", `/api/v1/rooms/${(other.json as { id: string }).id}/schedule`, {
      token: rachel.token,
      body: { startsAt: new Date(Date.now() + 86_400_000).toISOString(), durationMinutes: 60 },
    });

    expect((await h.call("GET", "/api/v1/calendar/feed", { token: ben.token })).json).toEqual({
      enabled: false,
      createdAt: null,
    });
    const made = await h.call("POST", "/api/v1/calendar/feed", { token: ben.token });
    expect(made.status).toBe(201);
    const path = (made.json as { path: string }).path;
    expect(path).toMatch(/^\/api\/v1\/calendar\/feed\/[A-Za-z0-9_-]{43}$/);
    expect((await h.call("GET", "/api/v1/calendar/feed", { token: ben.token })).json).toMatchObject({ enabled: true });
    // only the secret's hash is stored
    const token = path.split("/").pop()!;
    const [row] = await h.sql<{ token_sha256: string }>("select token_sha256 from calendar_feeds where user_id = $1", [ben.id]);
    expect(row!.token_sha256).not.toContain(token);
    expect(row!.token_sha256).toMatch(/^[0-9a-f]{64}$/);

    const feed = await ics(h, path);
    expect(feed.status).toBe(200);
    expect(feed.type).toBe("text/calendar; charset=utf-8");
    expect(unfold(feed.text).filter((l) => l.startsWith("UID:"))).toEqual([`UID:room-${roomId}@social.sefaria.org`]);
    expect(feed.text).not.toContain("Not Ben");

    const again = (await h.call("POST", "/api/v1/calendar/feed", { token: ben.token })).json as { path: string };
    expect(again.path).not.toBe(path);
    expect((await ics(h, path)).status).toBe(404);
    expect((await ics(h, again.path)).status).toBe(200);
    expect((await h.call("DELETE", "/api/v1/calendar/feed", { token: ben.token })).status).toBe(204);
    expect((await ics(h, again.path)).status).toBe(404);
    expect((await ics(h, "/api/v1/calendar/feed/not-a-token")).status).toBe(404);
  });
});
