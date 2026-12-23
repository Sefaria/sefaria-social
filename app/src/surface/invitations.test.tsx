// @vitest-environment jsdom
// Spec 100 AC-002 and AC-009: Join and Decline beside a pending invitation in Activity. Join accepts it and enters the room
// (spec 049) with no Join in the lobby; Decline answers without joining; the answer replaces the buttons and is said in a polite
// live region; the buttons are reached by keyboard and named with the room's title, in English and Hebrew. The fake host is the
// reader and a fake social API stands in for the server. The component loads through import.meta.glob so that, on a base
// without it, the first assertion fails.
// @feature ROOM-057 Answering an invitation, and the inviter's list
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { createSocialApi, SocialApiContext, SocialApiError, type SocialApi } from "~/features/api/social-api";
import { callControllerFor } from "~/features/av/call-controller";
import { HostContext } from "~/features/host/host-context";
import { roomControllerFor } from "~/features/session/controller";
import type * as ActionsModule from "~/features/notifications/InvitationActions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mods = import.meta.glob<typeof ActionsModule>("../features/notifications/InvitationActions.tsx");

const ROOM = { id: "5d0e7c55-1c1b-4b8e-9a4b-0d1f2c3e4a51", title: "Bava Metzia 21" };
const INVITATION = { id: "9b2f6a10-7c3d-4e5f-8a9b-1c2d3e4f5a6b", status: "pending" as const };

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.restoreAllMocks();
});

type Mod = typeof ActionsModule;

async function mount(
  api: Partial<SocialApi>,
  lang: "english" | "hebrew" = "english",
  rows: (m: Mod) => ReactElement = (m) => createElement(m.InvitationActions, { invitation: INVITATION, room: ROOM }),
) {
  const mod = await mods["../features/notifications/InvitationActions.tsx"]?.();
  expect(mod, "app/src/features/notifications/InvitationActions.tsx exists").toBeDefined();
  const fake = createFakeHost({
    url: "/social/notifications",
    viewer: { id: 4242, name: "Miriam" },
    ui: { interfaceLang: lang },
  });
  const enlarge = vi.spyOn(roomControllerFor(fake.host), "enlarge").mockResolvedValue(undefined);
  const enterCall = vi.spyOn(callControllerFor(fake.host), "enter").mockResolvedValue(undefined as never);
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(SocialApiContext.Provider, { value: api as SocialApi }, rows(mod!)),
      ),
    ),
  );
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  const q = <E extends Element>(sel: string) => box.querySelector<E>(sel);
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));
  return { box, q, settle, enlarge, enterCall };
}

const accepted = {
  id: ROOM.id,
  title: ROOM.title,
  role: "member",
  calls: { available: true },
} as unknown as Awaited<ReturnType<SocialApi["acceptInvitation"]>>;

/** Two notifications of one invitation (told again on a later day) in one list, as Activity shows them. */
function twoRows(m: Mod): ReactElement {
  const row = (n: string) =>
    createElement("li", { "data-row": n }, createElement(m.InvitationActions, { invitation: INVITATION, room: ROOM }));
  return createElement(m.InvitationAnswers, null, createElement("ul", null, row("1"), row("2")));
}

describe("spec 100: answering an invitation in Activity", () => {
  // @ac 100/AC-002
  it("an answer given in one notification of an invitation shows in every notification of it", async () => {
    const declineInvitation = vi.fn(async () => undefined);
    const acceptInvitation = vi.fn(async () => accepted);
    const { box, q, settle } = await mount({ declineInvitation, acceptInvitation }, "english", twoRows);
    expect(box.querySelectorAll("button")).toHaveLength(4);
    await act(async () => q<HTMLButtonElement>("[data-row='1'] button[data-action=decline-invitation]")!.click());
    await settle();
    expect(declineInvitation).toHaveBeenCalledTimes(1);
    expect(box.querySelectorAll("button")).toHaveLength(0);
    expect([...box.querySelectorAll("[data-invitation-answer]")].map((e) => e.textContent)).toEqual(["Declined", "Declined"]);
    expect(document.activeElement, "focus stays in the row pressed").toBe(q("[data-row='1'] [data-invitation-answer]"));
  });

  // @ac 100/AC-002
  it("sends one answer at a time for an invitation, whichever of its notifications is pressed", async () => {
    let release = () => {};
    const declineInvitation = vi.fn(() => new Promise<void>((r) => (release = r)));
    const acceptInvitation = vi.fn(async () => accepted);
    const { box, q, settle, enlarge } = await mount({ declineInvitation, acceptInvitation }, "english", twoRows);
    await act(async () => q<HTMLButtonElement>("[data-row='1'] button[data-action=decline-invitation]")!.click());
    expect(q("[data-row='2'] button[data-action=accept-invitation]")?.getAttribute("aria-disabled")).toBe("true");
    await act(async () => q<HTMLButtonElement>("[data-row='2'] button[data-action=accept-invitation]")!.click());
    expect(acceptInvitation).not.toHaveBeenCalled();
    await act(async () => release());
    await settle();
    expect(enlarge).not.toHaveBeenCalled();
    expect([...box.querySelectorAll("[data-invitation-answer]")].map((e) => e.textContent)).toEqual(["Declined", "Declined"]);
  });

  it("parses each notification's invitation, and shows one that does not parse as an invitation without an answer", async () => {
    const fake = createFakeHost({ viewer: { id: 4242, name: "Miriam" } });
    const notification = (id: string, invitation: unknown) => ({
      id,
      kind: "room_invite",
      actor: null,
      post: null,
      room: ROOM,
      invitation,
      createdAt: "2026-12-01T00:00:00Z",
      read: false,
    });
    const body = {
      unread: 0,
      notifications: [
        notification("a", { id: INVITATION.id, status: "pending" }),
        notification("b", { id: "not-a-uuid", status: "pending" }),
        notification("c", { id: INVITATION.id, status: "maybe" }),
        notification("d", null),
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })),
    );
    cleanup.push(() => vi.unstubAllGlobals());
    const list = await createSocialApi(fake.host).notifications();
    expect(list.notifications.map((n) => n.invitation)).toEqual([{ id: INVITATION.id, status: "pending" }, null, null, null]);
  });

  it("refuses an accept answer that is not a room, before it can take the person anywhere", async () => {
    const fake = createFakeHost({ viewer: { id: 4242, name: "Miriam" } });
    const answers = [
      { id: "not-a-uuid", role: "member", calls: { available: true } },
      { id: ROOM.id, role: "member", calls: { available: true } },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(answers.shift()), { status: 200, headers: { "content-type": "application/json" } }),
      ),
    );
    cleanup.push(() => vi.unstubAllGlobals());
    const api = createSocialApi(fake.host);
    await expect(api.acceptInvitation(INVITATION.id)).rejects.toMatchObject({ status: 200, code: "response.invalid" });
    await expect(api.acceptInvitation(INVITATION.id)).resolves.toEqual({
      id: ROOM.id,
      role: "member",
      calls: { available: true },
    });
  });

  // @ac 100/AC-009
  it("names Join and Decline by the room, reaches them with Tab, and announces a decline pressed by keyboard", async () => {
    const declineInvitation = vi.fn(async () => undefined);
    const acceptInvitation = vi.fn(async () => accepted);
    const { box, q, settle } = await mount({ declineInvitation, acceptInvitation });
    const live = q("[aria-live=polite]");
    expect(live?.textContent, "the polite live region is there before any answer").toBe("");
    const buttons = [...box.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Join Bava Metzia 21", "Decline Bava Metzia 21"]);
    expect(buttons.map((b) => b.textContent)).toEqual(["Join", "Decline"]);
    expect(buttons.map((b) => b.type)).toEqual(["button", "button"]);
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, 0]);

    // Enter on a focused <button> is the browser's click; jsdom does not synthesise it, so the press is the click it makes.
    const decline = q<HTMLButtonElement>("button[data-action=decline-invitation]")!;
    decline.focus();
    expect(document.activeElement).toBe(decline);
    await act(async () => decline.click());
    await settle();
    expect(declineInvitation).toHaveBeenCalledWith(INVITATION.id);
    expect(acceptInvitation).not.toHaveBeenCalled();
    expect(live?.textContent).toBe("You declined the invitation to Bava Metzia 21");
    expect(q("[data-invitation-status]")?.getAttribute("data-invitation-status")).toBe("declined");
    expect(box.querySelectorAll("button")).toHaveLength(0);
    expect(q("[data-invitation-answer]")?.textContent).toBe("Declined");
    expect(document.activeElement, "focus moves to the answer, not to the page").toBe(q("[data-invitation-answer]"));
  });

  // @ac 100/AC-002
  it("Join accepts the invitation and enters the room and its call in one press, then says Accepted with no buttons", async () => {
    const acceptInvitation = vi.fn(async () => accepted);
    const declineInvitation = vi.fn(async () => undefined);
    const { box, q, settle, enlarge, enterCall } = await mount({ acceptInvitation, declineInvitation });
    await act(async () => q<HTMLButtonElement>("button[data-action=accept-invitation]")!.click());
    await settle();
    expect(acceptInvitation).toHaveBeenCalledWith(INVITATION.id);
    expect(declineInvitation).not.toHaveBeenCalled();
    expect(enlarge).toHaveBeenCalledWith(ROOM.id);
    expect(enterCall.mock.calls[0]?.[0]).toBe(ROOM.id);
    expect(q("[data-invitation-status]")?.getAttribute("data-invitation-status")).toBe("accepted");
    expect(q("[data-invitation-answer]")?.textContent).toBe("Accepted");
    expect(box.querySelectorAll("button")).toHaveLength(0);
    expect(q("[aria-live=polite]")?.textContent).toBe("You accepted the invitation to Bava Metzia 21");
  });

  // @ac 100/AC-002
  it("Decline answers without joining or entering, and a failed answer keeps the buttons and says so", async () => {
    let fail = true;
    const declineInvitation = vi.fn(async () => {
      if (fail) throw new SocialApiError(503, "unavailable");
    });
    const acceptInvitation = vi.fn(async () => accepted);
    const { box, q, settle, enlarge } = await mount({ declineInvitation, acceptInvitation });
    await act(async () => q<HTMLButtonElement>("button[data-action=decline-invitation]")!.click());
    await settle();
    expect(q("[role=alert]")?.textContent).toBe("Your answer could not be sent. Try again.");
    expect(box.querySelectorAll("button")).toHaveLength(2);
    fail = false;
    await act(async () => q<HTMLButtonElement>("button[data-action=decline-invitation]")!.click());
    await settle();
    expect(declineInvitation).toHaveBeenCalledTimes(2);
    expect(acceptInvitation).not.toHaveBeenCalled();
    expect(enlarge).not.toHaveBeenCalled();
    expect(q("[role=alert]")).toBeNull();
    expect(q("[data-invitation-answer]")?.textContent).toBe("Declined");
  });

  // @ac 100/AC-009
  it("gives the buttons, the answer and the announcement in Hebrew, laid out right to left", async () => {
    const acceptInvitation = vi.fn(async () => accepted);
    const declineInvitation = vi.fn(async () => undefined);
    const { box, q, settle } = await mount({ acceptInvitation, declineInvitation }, "hebrew");
    const root = q<HTMLElement>("[data-invitation-status]");
    expect([root?.getAttribute("lang"), root?.getAttribute("dir")]).toEqual(["he", "rtl"]);
    const buttons = [...box.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "הצטרפות אל Bava Metzia 21",
      "דחיית ההזמנה אל Bava Metzia 21",
    ]);
    expect(buttons.map((b) => b.textContent)).toEqual(["הצטרפות", "דחייה"]);
    await act(async () => q<HTMLButtonElement>("button[data-action=decline-invitation]")!.click());
    await settle();
    expect(q("[data-invitation-answer]")?.textContent).toBe("נדחתה");
    expect(q("[aria-live=polite]")?.textContent).toBe("דחית את ההזמנה אל Bava Metzia 21");
  });
});
