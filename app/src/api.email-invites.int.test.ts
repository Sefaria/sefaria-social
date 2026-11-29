// Acceptance tests for spec 059 (inviting by email), L2: real Postgres through the route tree and a fake Sefaria on a local
// port answering POST /api/social/internal/room-invites as the real one documents (Sefaria-Project social/room_invites.py):
// it checks the signature, answers an active account's id (200), or "emailed" (202) and records the email it would send, once
// a day per address. Deliveries run after the answer; the tests wait for them with settleDeliveries. Each test first asserts
// the delivery step exists, so on a base without it the test fails there.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const invitesModule = import.meta.glob<{ settleDeliveries?: () => Promise<void> }>("./server/services/invites.ts");
const settle = async () => {
  const mod = await invitesModule["./server/services/invites.ts"]?.();
  expect(mod?.settleDeliveries, "deliveries after the answer").toBeTypeOf("function");
  await mod!.settleDeliveries!();
};

const load = async () => (await import("../../test/integration/harness")).harness(getRouter());
type H = Awaited<ReturnType<typeof load>>;
type Results = { results: { to: string; status: string }[] };
type Notification = { kind: string; room: { id: string } | null };
type Asked = { email: string; room_id: string; room_title: string; inviter_name: string; lang: string; signed: boolean };

let nextUser = 959_000 + Math.floor(Math.random() * 1000) * 20;
const fresh = () => `t${randomBytes(4).toString("hex")}`;
const SECRET = "test-internal-secret";

const bodyOf = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw));
  });

/** Sefaria's /api/social/internal/room-invites. */
async function fakeSefaria(accounts: Record<string, number>, opts: { failFor?: string; slowMs?: number } = {}) {
  const asked: Asked[] = [];
  const emailed: string[] = [];
  const today = new Set<string>();
  const server = createServer((req, res) => {
    void bodyOf(req).then(async (raw) => {
      if (req.url !== "/api/social/internal/room-invites" || req.method !== "POST") return res.writeHead(404).end();
      if (opts.slowMs) await new Promise((r) => setTimeout(r, opts.slowMs));
      const signed = req.headers["x-sefaria-signature"] === `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`;
      const body = JSON.parse(raw) as Omit<Asked, "signed">;
      asked.push({ ...body, signed });
      if (!signed) return res.writeHead(401).end();
      if (opts.failFor && body.email === opts.failFor) return res.writeHead(503).end();
      const id = accounts[body.email.toLowerCase()];
      if (id !== undefined)
        return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ user_id: id }));
      if (!today.has(body.email.toLowerCase())) {
        today.add(body.email.toLowerCase());
        emailed.push(body.email);
      }
      return res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ emailed: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { origin, asked, emailed, close: () => new Promise<void>((r) => server.close(() => r())) };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup(opts: { configured?: boolean; accounts?: Record<string, number>; failFor?: string; slowMs?: number } = {}) {
  const h = await load();
  const f = await fakeSefaria(opts.accounts ?? {}, { failFor: opts.failFor, slowMs: opts.slowMs });
  const env: Record<string, string> =
    opts.configured === false
      ? // A Resend key alone no longer turns email invitations on (decision 0015): only Sefaria's shared secret does.
        { SEFARIA_INTERNAL_URL: `${f.origin}/api/social/internal`, RESEND_API_KEY: "re_old_key" }
      : { SEFARIA_INTERNAL_URL: `${f.origin}/api/social/internal`, SEFARIA_INTERNAL_SECRET: SECRET };
  Object.assign(process.env, env);
  const { resetConfig } = await import("~/server/config");
  resetConfig();
  cleanup = async () => {
    for (const k of Object.keys(env)) delete process.env[k];
    resetConfig();
    await f.close();
  };
  const rachelId = nextUser++;
  const rachel = await h.token(rachelId, { name: "Rachel Cohen" });
  const title = `Daf Yomi ${fresh()}`;
  const room = (await h.call("POST", "/api/v1/rooms", { token: rachel, body: { title } })).json as { id: string; title: string };
  const otherRoom = (
    (await h.call("POST", "/api/v1/rooms", { token: rachel, body: { title: `Second room ${fresh()}` } })).json as { id: string }
  ).id;
  const inviteTo = async (roomId: string, to: string[], lang?: "en" | "he") =>
    (await h.call("POST", `/api/v1/rooms/${roomId}/invites`, { token: rachel, body: { to, ...(lang ? { lang } : {}) } }))
      .json as Results;
  const invite = (to: string[], lang?: "en" | "he") => inviteTo(room.id, to, lang);
  return { h, f, rachel, rachelId, room, otherRoom, invite, inviteTo };
}

const activity = async (h: H, token: string) =>
  ((await h.call("GET", "/api/v1/notifications", { token })).json as { notifications: Notification[] }).notifications;

describe("spec 059: inviting by email", () => {
  // @feature ROOM-056 Inviting by email
  // @ac 059/AC-001
  it("asks Sefaria after the answer and tells the active account it names in Social", async () => {
    await settle(); // the delivery step exists (on a base without it, this assertion fails first)
    const benId = nextUser++;
    const w = fresh();
    const { h, f, room, invite } = await setup({ accounts: { [`ben_${w}@example.org`]: benId } });
    const ben = await h.token(benId, { name: "Ben" });
    const res = await invite([`Ben_${w}@Example.org`]);
    expect(res.results).toEqual([{ to: `Ben_${w}@Example.org`, status: "invited" }]);
    await settle();
    expect(f.asked).toEqual([
      {
        email: `ben_${w}@example.org`,
        room_id: room.id,
        room_title: room.title,
        inviter_name: "Rachel Cohen",
        lang: "en",
        signed: true,
      },
    ]);
    expect(f.emailed).toEqual([]);
    expect((await activity(h, ben)).filter((n) => n.kind === "room_invite").map((n) => n.room?.id)).toEqual([room.id]);
  });

  // @feature ROOM-056 Inviting by email
  // @ac 059/AC-002
  it("leaves the email to Sefaria, asks about an address once a day whatever the room, and passes the inviter's language", async () => {
    await settle(); // the delivery step exists (on a base without it, this assertion fails first)
    const w = fresh();
    const { f, otherRoom, invite, inviteTo } = await setup();
    const to = `new_${w}@example.org`;
    expect((await invite([to])).results).toEqual([{ to, status: "invited" }]);
    expect((await invite([to, to])).results.map((r) => r.status)).toEqual(["invited", "invited"]);
    expect((await inviteTo(otherRoom, [to])).results.map((r) => r.status)).toEqual(["invited"]);
    await settle();
    expect(f.asked.map((a) => a.email)).toEqual([to]);
    expect(f.emailed).toEqual([to]);
    await invite([`he_${w}@example.org`], "he");
    await settle();
    expect(f.asked.at(-1)?.lang).toBe("he");
  });

  // @feature ROOM-056 Inviting by email
  // @ac 059/AC-003
  it("answers invited at once whether or not the address has an account, keeps only keyed hashes, and removes old rows", async () => {
    await settle(); // the delivery step exists (on a base without it, this assertion fails first)
    const w = fresh();
    const known = `known_${w}@example.org`;
    const unknown = `unknown_${w}@example.org`;
    const { h, room, invite } = await setup({ accounts: { [known]: nextUser++ }, slowMs: 1500 });
    const started = Date.now();
    expect((await invite([known, unknown])).results.map((r) => r.status)).toEqual(["invited", "invited"]);
    expect(Date.now() - started, "the answer does not wait for Sefaria").toBeLessThan(1000);
    await settle();
    const rows = await h.sql<Record<string, unknown>>("select * from room_invites where room_id = $1", [room.id]);
    expect(JSON.stringify(rows)).not.toContain("example.org");
    const plain = [known, unknown].map((e) => createHash("sha256").update(e).digest("hex"));
    const kept = rows.flatMap((r) => (r.email_sha256 ? [String(r.email_sha256)] : []));
    expect(kept).toHaveLength(2);
    for (const k of kept) expect(plain, "not a plain hash anyone could compute").not.toContain(k);
    await h.sql("update room_invites set created_at = now() - interval '3 days' where room_id = $1", [room.id]);
    await invite([`later_${w}@example.org`]);
    await settle();
    expect(
      (await h.sql("select 1 from room_invites where room_id = $1 and created_at < now() - interval '2 days'", [room.id])).length,
    ).toBe(0);
  });

  // @feature ROOM-056 Inviting by email
  // @ac 059/AC-004
  it("answers unavailable without the shared secret, asks Sefaria nothing, and handles still work", async () => {
    await settle(); // the delivery step exists (on a base without it, this assertion fails first)
    const { h, f, invite } = await setup({ configured: false, accounts: { "a@example.org": 1 } });
    const benId = nextUser++;
    const ben = await h.token(benId, { name: "Ben" });
    const w = fresh();
    await h.call("PATCH", "/api/v1/profiles/me", { token: ben, body: { handle: `ben_${w}` } });
    expect((await invite(["a@example.org", `@ben_${w}`])).results.map((r) => r.status)).toEqual(["unavailable", "invited"]);
    await settle();
    expect(f.asked).toEqual([]);
  });

  // @feature ROOM-056 Inviting by email
  // @ac 059/AC-005
  it("logs a failure at Sefaria without telling the inviter, and requests sent together cannot pass the hourly limit", async () => {
    await settle(); // the delivery step exists (on a base without it, this assertion fails first)
    const w = fresh();
    const bad = `bad_${w}@example.org`;
    const { h, f, rachelId, room, invite } = await setup({ failFor: bad });
    const res = await invite([bad, `good_${w}@example.org`]);
    expect(res.results.map((r) => r.status)).toEqual(["invited", "invited"]);
    await settle();
    expect(f.emailed).toEqual([`good_${w}@example.org`]);
    // 10 requests of 10 addresses at the same moment: at most 50 an hour get through, the rest are refused.
    const rachel = await h.token(rachelId, { name: "Rachel" });
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, r) =>
        h.call("POST", `/api/v1/rooms/${room.id}/invites`, {
          token: rachel,
          body: { to: Array.from({ length: 10 }, (_, i) => `burst_${w}_${r}_${i}@example.org`) },
        }),
      ),
    );
    const accepted = answers.filter((a) => a.status === 200).length;
    expect(answers.every((a) => a.status === 200 || a.status === 429)).toBe(true);
    expect(accepted * 10 + 2, "at most 50 an hour").toBeLessThanOrEqual(50);
    await settle();
  });
});
