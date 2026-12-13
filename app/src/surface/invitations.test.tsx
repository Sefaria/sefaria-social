// @vitest-environment jsdom
// Spec 076 in the surface: the invitee answers in Activity (Join enters the room, Decline does not), the inviter sees the
// answers in the Invite card, and a room says what it is for. Rendered with the fake host, a router and fake APIs that have the
// real APIs' methods. On a base without spec 076 the first assertion of each test fails (no buttons, no list, no kind).
// @feature ROOM-057 Invite people to a session, a chavruta or a shiur, and see who accepted or declined
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, type RoomsApi } from "~/features/api/rooms-api";
import { SocialApiContext, type Notification, type SocialApi } from "~/features/api/social-api";
import { callControllerFor } from "~/features/av/call-controller";
import { HostContext } from "~/features/host/host-context";
import { ActivityPage } from "~/features/notifications/ActivityPage";
import { InvitePanel } from "~/features/room/InvitePanel";
import { RoomLobbyPage } from "~/features/room/RoomLobbyPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const INVITATION = "6f1c2d3e-4b5a-4c6d-8e7f-0000000000a1";
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  localStorage.clear();
});

const theRoom = {
  id: ROOM,
  title: "Bava Metzia 21",
  kind: "chavruta" as const,
  ownerUserId: 5151,
  role: "member" as const,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  calls: { available: true },
};

const invitationNote = (status: "pending" | "accepted" | "declined"): Notification =>
  ({
    id: "6f1c2d3e-4b5a-4c6d-8e7f-0000000000b1",
    kind: "room_invite",
    actor: { id: "6f1c2d3e-4b5a-4c6d-8e7f-0000000000c1", name: "Rachel" },
    post: null,
    room: { id: ROOM, title: theRoom.title, kind: "chavruta" },
    invitation: { id: INVITATION, status },
    createdAt: "2026-12-10T10:00:00.000Z",
    read: true,
  }) as Notification;

async function mount(
  node: ReactElement,
  opts: { lang?: "english" | "hebrew"; social?: Partial<SocialApi>; rooms?: Partial<RoomsApi>; url?: string } = {},
) {
  const fake = createFakeHost({
    url: opts.url ?? "/social/notifications",
    viewer: { id: 4242, name: "Ben" },
    ui: { interfaceLang: opts.lang ?? "english" },
  });
  const enter = vi.fn(async () => undefined);
  Object.assign(callControllerFor(fake.host), { enter });
  const tree = createElement(
    HostContext.Provider,
    { value: fake.host },
    createElement(
      SocialApiContext.Provider,
      { value: (opts.social ?? null) as SocialApi | null },
      createElement(RoomsApiContext.Provider, { value: (opts.rooms ?? null) as RoomsApi | null }, node),
    ),
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: () => tree }),
    history: createMemoryHistory({ initialEntries: ["/social"] }),
  });
  await router.load();
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () => root.render(createElement(RouterProvider, { router: router as never })));
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  const button = (action: string) => box.querySelector<HTMLButtonElement>(`button[data-action=${action}]`);
  return { box, fake, enter, button };
}

const socialWith = (status: "pending" | "accepted" | "declined") => ({
  notifications: vi.fn(async () => ({ notifications: [invitationNote(status)], unread: 0 })),
  readNotifications: vi.fn(async () => undefined),
  answerInvitation: vi.fn(async (_id: string, answer: "accept" | "decline") => (answer === "accept" ? theRoom : null)),
});

describe("spec 076: answering an invitation in Activity", () => {
  // @ac 076/AC-003
  // @ac 076/AC-007
  it("offers Join and Decline named with the room; Decline answers without joining and says so", async () => {
    const social = socialWith("pending");
    const { box, button, enter, fake } = await mount(createElement(ActivityPage), { social });
    await vi.waitFor(() => expect(box.querySelector("[data-activity-list]")).not.toBeNull());
    expect(button("decline-invitation")?.getAttribute("aria-label")).toBe("Decline: Bava Metzia 21");
    expect(button("accept-invitation")?.getAttribute("aria-label")).toBe("Join: Bava Metzia 21");
    expect(box.querySelector("[data-notification=room_invite] a")?.textContent).toBe(
      "Rachel invited you to the chavruta Bava Metzia 21",
    );

    await act(async () => button("decline-invitation")!.click());
    expect(social.answerInvitation.mock.calls).toEqual([[INVITATION, "decline"]]);
    expect(box.querySelector("[data-invitation-answer]")?.textContent).toBe("Declined");
    expect(button("decline-invitation")).toBeNull();
    expect(box.querySelector("[data-invitation-status] [aria-live=polite]")?.textContent).toBe(
      "Declined the invitation to Bava Metzia 21",
    );
    expect(enter.mock.calls).toEqual([]);
    expect(fake.calls.navigate).toEqual([]);
  });

  // @ac 076/AC-003
  it("Join accepts the invitation and takes the person into the room and its call", async () => {
    const social = socialWith("pending");
    const { box, button, enter, fake } = await mount(createElement(ActivityPage), { social });
    await vi.waitFor(() => expect(button("accept-invitation")).not.toBeNull());
    await act(async () => button("accept-invitation")!.click());
    await vi.waitFor(() => expect(fake.calls.navigate.at(-1)?.to).toBe(`/texts?ctx=social.room.${ROOM}`), { timeout: 4000 });
    expect(social.answerInvitation.mock.calls).toEqual([[INVITATION, "accept"]]);
    expect(enter.mock.calls).toEqual([[ROOM, { mic: false, camera: false }]]);
    expect(box.querySelector("[data-invitation-answer]")?.textContent).toBe("Accepted");
  });

  // @ac 076/AC-007
  it("speaks Hebrew: the sentence, the buttons and an answered invitation", async () => {
    const { box, button } = await mount(createElement(ActivityPage), { social: socialWith("pending"), lang: "hebrew" });
    await vi.waitFor(() => expect(button("decline-invitation")).not.toBeNull());
    expect(button("decline-invitation")?.getAttribute("aria-label")).toBe("דחייה: Bava Metzia 21");
    expect(button("accept-invitation")?.textContent).toBe("הצטרפות");
    expect(box.querySelector("[data-notification=room_invite] a")?.textContent).toBe(
      "Rachel הזמין/ה אותך לחברותא Bava Metzia 21",
    );

    const answered = await mount(createElement(ActivityPage), { social: socialWith("accepted"), lang: "hebrew" });
    await vi.waitFor(() => expect(answered.box.querySelector("[data-invitation-answer]")?.textContent).toBe("התקבלה"));
    expect(answered.button("decline-invitation")).toBeNull();
  });
});

describe("spec 076: the inviter sees the answers", () => {
  // @ac 076/AC-005
  it("lists the people invited with their answers, and reads the list again after an invitation is sent", async () => {
    const invitations = vi.fn(async () => [
      {
        id: "i1",
        invitee: { profileId: null, name: "Ben Levi", handle: "ben" },
        inviterUserId: 5151,
        status: "accepted" as const,
        createdAt: "2026-12-10T10:00:00.000Z",
        respondedAt: "2026-12-10T11:00:00.000Z",
      },
      {
        id: "i2",
        invitee: { profileId: null, name: "Dina", handle: "dina" },
        inviterUserId: 5151,
        status: "pending" as const,
        createdAt: "2026-12-10T10:00:00.000Z",
        respondedAt: null,
      },
    ]);
    const invite = vi.fn(async (_room: string, to: string[]) => ({
      kind: "ok" as const,
      results: to.map((t) => ({ to: t, status: "invited" as const })),
    }));
    const { box } = await mount(createElement(InvitePanel, { roomId: ROOM, title: theRoom.title }), {
      rooms: { invitations, invite, people: async () => [] },
    });
    await vi.waitFor(() => expect(box.querySelectorAll("[data-invitation]").length).toBe(2));
    const rows = [...box.querySelectorAll("[data-invitation]")].map(
      (li) =>
        `${li.querySelector("bdi")?.textContent} ${li.getAttribute("data-invitation")} ${li.lastElementChild?.textContent?.split(" · ")[0]}`,
    );
    expect(rows).toEqual(["Ben Levi accepted Accepted", "Dina pending Waiting"]);
    expect(box.querySelector("[data-invitations] h3")?.textContent).toBe("Invited");

    const input = box.querySelector<HTMLInputElement>("[data-invite-input]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "@eli");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => box.querySelector<HTMLButtonElement>("button[data-action=send-invites]")!.click());
    await vi.waitFor(() => expect(invitations.mock.calls.length).toBe(2));
  });
});

describe("spec 076: what a room is for", () => {
  // @ac 076/AC-001
  it("shows the kind in the lobby, and the owner changes it in the room's settings", async () => {
    const owned = { ...theRoom, role: "owner" as const, ownerUserId: 4242 };
    let current = owned;
    const setKind = vi.fn(
      async (_id: string, kind: "session" | "chavruta" | "shiur") => (current = { ...owned, kind: kind as never }),
    );
    const { box } = await mount(createElement(RoomLobbyPage, { roomId: ROOM }), {
      url: `/social/r/${ROOM}`,
      rooms: {
        getRoom: async () => ({ kind: "member" as const, room: current }),
        join: async () => ({ kind: "joined" as const, room: current }),
        setKind,
      },
    });
    await vi.waitFor(() => expect(box.querySelector("[data-room-kind]")?.textContent).toBe("Chavruta"));
    const select = box.querySelector<HTMLSelectElement>("select[data-room-kind-select]")!;
    expect([...select.options].map((o) => o.textContent)).toEqual(["Session", "Chavruta", "Shiur"]);
    await act(async () => {
      select.value = "shiur";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(setKind.mock.calls).toEqual([[ROOM, "shiur"]]);
    await vi.waitFor(() => expect(box.querySelector("[data-room-kind]")?.textContent).toBe("Shiur"));
  });
});
