// @vitest-environment jsdom
// Spec 100 AC-004, AC-005, AC-009: under Invite people in the lobby, the people invited, each Waiting, Accepted or Declined and,
// once answered, when. The card is rendered with the fake host and a fake rooms API that has the real API's methods; the list
// is read when the card opens and again after each send, and an empty answer shows no list. The rooms API's own reading of the
// answer is tested against a stubbed fetch: what does not parse is refused, never shown.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, createRoomsApi, type RoomsApi } from "~/features/api/rooms-api";
import { HostContext } from "~/features/host/host-context";
import { InvitePanel } from "./InvitePanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOM = "0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10";
const TITLE = "Bava Metzia 21";
const HOUR = 3_600_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.unstubAllGlobals();
});

const wait = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

type Item = Awaited<ReturnType<NonNullable<RoomsApi["invitations"]>>>[number];
const miriam: Item = {
  id: "9d1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e01",
  invitee: { id: "5a1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e01", handle: "miriam", name: "Miriam Katz" },
  status: "declined",
  sentAt: ago(5 * HOUR),
  answeredAt: ago(2 * HOUR),
};
const noa: Item = {
  id: "9d1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e02",
  invitee: { id: "5a1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e02", handle: "noa", name: "Noa" },
  status: "pending",
  sentAt: ago(HOUR),
  answeredAt: null,
};
const avi: Item = {
  id: "9d1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e03",
  invitee: { id: "5a1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e03", handle: "avi", name: "Avi" },
  status: "accepted",
  sentAt: ago(30 * HOUR),
  answeredAt: ago(26 * HOUR),
};

async function mount(api: Partial<RoomsApi>, lang: "english" | "hebrew" = "english") {
  const fake = createFakeHost({ url: `/social/r/${ROOM}`, viewer: { id: 4242, name: "Rachel" }, ui: { interfaceLang: lang } });
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(
          RoomsApiContext.Provider,
          { value: { people: async () => [], ...api } as RoomsApi },
          createElement(InvitePanel, { roomId: ROOM, title: TITLE }),
        ),
      ),
    ),
  );
  await wait();
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  const q = <E extends Element>(sel: string) => box.querySelector<E>(sel);
  const rows = () =>
    [...box.querySelectorAll("[data-invitation-row]")].map((r) => ({
      who: r.querySelector("[data-invitee]")?.textContent,
      status: r.getAttribute("data-status"),
      says: r.querySelector("[data-invitation-status]")?.textContent,
      when: r.querySelector("time")?.textContent ?? null,
    }));
  return { box, q, rows };
}

describe("spec 100: the lobby's list of invitations", () => {
  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-004
  it("reads the list when the card opens: each person Waiting, Accepted or Declined and, once answered, when", async () => {
    const invitations = vi.fn(async () => [noa, miriam, avi]);
    const { q, rows } = await mount({ invite: vi.fn(), invitations });
    expect(invitations).toHaveBeenCalledWith(ROOM);
    expect(invitations).toHaveBeenCalledTimes(1);
    expect(rows()).toEqual([
      { who: "Noa @noa", status: "pending", says: "Waiting", when: null },
      { who: "Miriam Katz @miriam", status: "declined", says: "Declined", when: "2 h" },
      { who: "Avi @avi", status: "accepted", says: "Accepted", when: "1 d" },
    ]);
    // The time of the answer, in full, for a reader that wants it.
    expect(q(`[data-invitation-row="${miriam.id}"] time`)?.getAttribute("datetime")).toBe(miriam.answeredAt);
    // A list with a name, under the card's heading.
    const list = q<HTMLUListElement>("[data-invitation-list]");
    expect(document.getElementById(list?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Invited");
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-004
  it("shows no list to a member who invited nobody, reads it again after a send and says what it holds politely", async () => {
    const invitations = vi.fn<() => Promise<Item[]>>().mockResolvedValueOnce([]).mockResolvedValueOnce([noa]);
    const invite = vi.fn(async (_room: string, to: string[]) => ({
      kind: "ok" as const,
      results: to.map((t) => ({ to: t, status: "invited" as const })),
    }));
    const { q, rows } = await mount({ invite, invitations });
    expect(invitations).toHaveBeenCalledTimes(1);
    expect(q("[data-invitation-list]"), "no list for an empty answer").toBeNull();

    const input = q<HTMLInputElement>("[data-invite-input]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "@noa");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => q<HTMLButtonElement>("[data-action=send-invites]")!.click());
    await wait();
    expect(invite).toHaveBeenCalledWith(ROOM, ["@noa"], "en");
    expect(invitations).toHaveBeenCalledTimes(2);
    expect(rows()).toEqual([{ who: "Noa @noa", status: "pending", says: "Waiting", when: null }]);
    expect(q("[data-invitation-summary]")?.getAttribute("aria-live")).toBe("polite");
    expect(q("[data-invitation-summary]")?.textContent).toBe("Invited: 1 waiting, 0 accepted, 0 declined.");
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-005
  it("shows only what the server answers and never an address: an invitee with no profile yet is someone", async () => {
    const accepted: Item = { ...avi, id: "9d1e0c55-0a0b-4c1d-8e2f-3a4b5c6d7e04", invitee: null };
    const { box, rows } = await mount({ invite: vi.fn(), invitations: async () => [accepted] });
    expect(rows()).toEqual([{ who: "Someone", status: "accepted", says: "Accepted", when: "1 d" }]);
    expect(box.querySelector("[data-invitation-list]")?.textContent).not.toMatch(/@\S+\.\S+/);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-009
  it("speaks Hebrew in a Hebrew interface, right to left", async () => {
    const { q, rows } = await mount({ invite: vi.fn(), invitations: async () => [noa, miriam, avi] }, "hebrew");
    expect(rows().map((r) => r.says)).toEqual(["ממתין/ה", "דחה/תה", "קיבל/ה"]);
    const list = q("[data-invitation-list]");
    expect(list?.getAttribute("dir")).toBe("rtl");
    expect(list?.getAttribute("lang")).toBe("he");
    expect(document.getElementById(list?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("הוזמנו");
    expect(q("[data-invitation-summary]")?.textContent).toBe("הוזמנו: 1 ממתינים, 1 קיבלו, 1 דחו.");
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  it("says so when the list cannot be read, and shows no rows", async () => {
    const { q, rows } = await mount({ invite: vi.fn(), invitations: vi.fn().mockRejectedValue(new Error("offline")) });
    expect(rows()).toEqual([]);
    expect(q("[data-invitation-error]")?.textContent).toBe("The list of people invited could not be read.");
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  it("the rooms API parses the answer: a valid list is read, one that does not match is refused", async () => {
    const answers = [
      { invitations: [{ ...noa }, { ...miriam, invitee: null }] },
      { invitations: [{ ...noa, status: "maybe" }] },
      { invitations: [{ ...noa, invitee: { handle: "noa", name: "Noa" } }] },
    ];
    const urls: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      urls.push(request.url);
      return Response.json(answers.shift(), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    const api = createRoomsApi(createFakeHost({ viewer: { id: 4242, name: "Rachel" } }).host);
    expect(api.invitations, "the rooms API reads a room's invitations").toBeTypeOf("function");
    expect(await api.invitations!(ROOM)).toEqual([noa, { ...miriam, invitee: null }]);
    expect(urls).toEqual([`http://localhost:3200/api/v1/rooms/${ROOM}/invitations`]);
    await expect(api.invitations!(ROOM), "an unknown status").rejects.toThrow(/invitations/);
    await expect(api.invitations!(ROOM), "an invitee with no id").rejects.toThrow(/invitations/);
  });
});
