// @vitest-environment jsdom
// Spec 077 in the surface: the lobby's Time card (the owner sets, moves and cancels; every member sees it in their locale and
// time zone, with Add to Google Calendar and the .ics) and the Calendar tab of Social settings (the private feed). Rendered with
// the fake host, a router and fake APIs with the real APIs' methods. On a base without spec 077 the first assertion fails.
// @feature ROOM-058 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, type Room, type RoomsApi } from "~/features/api/rooms-api";
import { SocialApiContext, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import { RoomLobbyPage } from "~/features/room/RoomLobbyPage";
import { SettingsPage } from "~/features/settings/SettingsPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  localStorage.clear();
});

const base: Room = {
  id: ROOM,
  title: "Bava Metzia 21",
  kind: "chavruta",
  ownerUserId: 4242,
  role: "owner",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  calls: { available: false },
};

async function mount(
  node: ReactElement,
  opts: { lang?: "english" | "hebrew"; social?: Partial<SocialApi>; rooms?: Partial<RoomsApi> } = {},
) {
  const fake = createFakeHost({
    url: `/social/r/${ROOM}`,
    viewer: { id: 4242, name: "Rachel" },
    ui: { interfaceLang: opts.lang ?? "english" },
  });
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
  const button = (action: string) => box.querySelector<HTMLButtonElement>(`[data-action=${action}]`);
  const set = async (el: HTMLInputElement | HTMLSelectElement, value: string) =>
    act(async () => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
  return { box, fake, button, set };
}

/** A lobby whose room changes as the fake API is told. */
function roomsApi(initial: Room) {
  let current = initial;
  return {
    api: {
      getRoom: vi.fn(async () => ({ kind: "member" as const, room: current })),
      join: vi.fn(async () => ({ kind: "joined" as const, room: current })),
      setSchedule: vi.fn(async (_id: string, startsAt: string, durationMinutes: number) => {
        current = {
          ...current,
          schedule: { startsAt, durationMinutes, cancelledAt: null, sequence: (current.schedule?.sequence ?? 0) + 1 },
        };
        return current;
      }),
      cancelSchedule: vi.fn(async () => {
        current = { ...current, schedule: { ...current.schedule!, cancelledAt: "2026-12-14T10:00:00.000Z" } };
        return current;
      }),
      calendarFile: vi.fn(async () => new Blob(["BEGIN:VCALENDAR"], { type: "text/calendar" })),
    },
  };
}

describe("spec 077: the room's time in its lobby", () => {
  // @ac 077/AC-001
  it("the owner sets a time in their own time zone, sees it, and cancels it", async () => {
    const { api } = roomsApi(base);
    const { box, button, set } = await mount(createElement(RoomLobbyPage, { roomId: ROOM }), { rooms: api });
    await vi.waitFor(() => expect(box.querySelector("[data-schedule]")?.textContent).toContain("No time set."));
    await act(async () => button("edit-schedule")!.click());
    await set(box.querySelector<HTMLInputElement>("[data-schedule-input]")!, "2026-12-15T20:00");
    await set(box.querySelector<HTMLSelectElement>("[data-schedule-length]")!, "90");
    await act(async () => box.querySelector<HTMLFormElement>("[data-schedule-form]")!.requestSubmit());
    const startsAt = new Date("2026-12-15T20:00").toISOString(); // read in this browser's time zone
    expect(api.setSchedule.mock.calls).toEqual([[ROOM, startsAt, 90]]);
    await vi.waitFor(() => expect(box.querySelector("[data-schedule-when]")?.getAttribute("data-schedule-when")).toBe(startsAt));
    const shown = new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short" }).format(new Date(startsAt));
    expect(box.querySelector("[data-schedule-when] time")?.textContent).toBe(shown);

    await act(async () => button("cancel-schedule")!.click());
    expect(api.cancelSchedule.mock.calls).toEqual([[ROOM]]);
    await vi.waitFor(() => expect(box.querySelector("[data-schedule-cancelled]")?.textContent).toBe("Cancelled"));
    expect(button("add-to-google-calendar")).toBeNull();
    expect(button("edit-schedule")?.textContent).toBe("Set a time");
  });

  // @ac 077/AC-002
  // @ac 077/AC-003
  it("offers a member Add to Google Calendar (UTC times, the room's link) and the .ics, and no editing", async () => {
    const scheduled = {
      ...base,
      role: "member" as const,
      ownerUserId: 5151,
      schedule: { startsAt: "2026-12-15T18:00:00.000Z", durationMinutes: 60, cancelledAt: null, sequence: 1 },
    };
    const { api } = roomsApi(scheduled);
    const { box, button } = await mount(createElement(RoomLobbyPage, { roomId: ROOM }), { rooms: api });
    await vi.waitFor(() => expect(button("add-to-google-calendar")).not.toBeNull());
    const href = new URL(button("add-to-google-calendar")!.getAttribute("href")!);
    expect(href.origin + href.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(href.searchParams.get("dates")).toBe("20261215T180000Z/20261215T190000Z");
    expect(href.searchParams.get("text")).toBe("Bava Metzia 21");
    expect(href.searchParams.get("details")).toContain(`/social/r/${ROOM}`);
    expect(button("add-to-google-calendar")!.getAttribute("target")).toBe("_blank");
    expect(button("edit-schedule")).toBeNull();

    URL.createObjectURL = vi.fn(() => "blob:ics");
    URL.revokeObjectURL = vi.fn();
    await act(async () => button("download-ics")!.click());
    expect(api.calendarFile.mock.calls).toEqual([[ROOM]]);
    expect(vi.mocked(URL.createObjectURL).mock.calls.length).toBe(1);
    expect(box.querySelector("[data-schedule]")?.textContent).toContain("Times are shown in your time zone");
  });

  // @ac 077/AC-007
  it("speaks Hebrew: the card, its labels and the date", async () => {
    const { api } = roomsApi({
      ...base,
      schedule: { startsAt: "2026-12-15T18:00:00.000Z", durationMinutes: 120, cancelledAt: null, sequence: 1 },
    });
    const { box, button } = await mount(createElement(RoomLobbyPage, { roomId: ROOM }), { rooms: api, lang: "hebrew" });
    await vi.waitFor(() => expect(box.querySelector("[data-schedule] h2")?.textContent).toBe("מועד"));
    const shown = new Intl.DateTimeFormat("he", { dateStyle: "full", timeStyle: "short" }).format(
      new Date("2026-12-15T18:00:00.000Z"),
    );
    expect(box.querySelector("[data-schedule-when] time")?.textContent).toBe(shown);
    expect(button("add-to-google-calendar")?.textContent).toBe("הוספה ליומן Google");
    await act(async () => button("edit-schedule")!.click());
    const labels = [...box.querySelectorAll("[data-schedule-form] label > span")].map((s) => s.textContent);
    expect(labels).toEqual(["התחלה", "משך"]);
    expect(box.querySelector<HTMLSelectElement>("[data-schedule-length]")!.selectedOptions[0]!.textContent).toBe("שעתיים");
  });
});

describe("spec 077: the calendar feed in settings", () => {
  // @ac 077/AC-004
  it("turns the feed on and shows its address once, gives a new one, and turns it off", async () => {
    let n = 0;
    const social = {
      calendarFeed: vi.fn(async () => ({ enabled: false, createdAt: null })),
      newCalendarFeed: vi.fn(async () => ({
        url: `http://127.0.0.1:3200/api/v1/calendar/feed/secret${++n}`,
        createdAt: "2026-12-14T10:00:00.000Z",
      })),
      deleteCalendarFeed: vi.fn(async () => undefined),
    };
    const { box, button } = await mount(createElement(SettingsPage, { tab: "calendar" }), { social });
    await vi.waitFor(() => expect(button("new-calendar-feed")?.textContent).toBe("Turn on the calendar feed"));
    expect(box.querySelector("[data-calendar-feed]")?.getAttribute("data-calendar-feed")).toBe("off");
    await act(async () => button("new-calendar-feed")!.click());
    const address = () => box.querySelector<HTMLInputElement>("[data-calendar-feed-address]")?.value;
    expect(address()).toBe("http://127.0.0.1:3200/api/v1/calendar/feed/secret1");
    expect(box.querySelector(`label[for="${box.querySelector("[data-calendar-feed-address]")!.id}"]`)?.textContent).toBe(
      "Calendar feed address",
    );
    expect(button("new-calendar-feed")?.textContent).toBe("Get a new address");
    await act(async () => button("new-calendar-feed")!.click());
    expect(address()).toBe("http://127.0.0.1:3200/api/v1/calendar/feed/secret2");
    await act(async () => button("calendar-feed-off")!.click());
    expect(social.deleteCalendarFeed.mock.calls.length).toBe(1);
    expect(address()).toBeUndefined();
    expect(box.querySelector("[data-calendar-feed]")?.getAttribute("data-calendar-feed")).toBe("off");
  });
});

describe("spec 077: Google Calendar in settings", () => {
  // @ac 077/AC-005
  it("is absent when the server does not offer it, and connects through Google's address then disconnects", async () => {
    const quiet = await mount(createElement(SettingsPage, { tab: "calendar" }), {
      social: {
        calendarFeed: vi.fn(async () => ({ enabled: false, createdAt: null })),
        newCalendarFeed: vi.fn(),
        deleteCalendarFeed: vi.fn(),
        googleCalendar: vi.fn(async () => null),
        connectGoogleCalendar: vi.fn(),
        disconnectGoogleCalendar: vi.fn(),
      },
    });
    await vi.waitFor(() => expect(quiet.button("new-calendar-feed")).not.toBeNull());
    expect(quiet.box.querySelector("[data-google-calendar]")).toBeNull();
    expect(quiet.box.textContent).not.toContain("Google");

    let connected = false;
    const social = {
      googleCalendar: vi.fn(async () =>
        connected ? { connected: true, connectedAt: "2026-12-14T10:00:00.000Z" } : { connected: false, connectedAt: null },
      ),
      connectGoogleCalendar: vi.fn(async () => "https://accounts.google.com/o/oauth2/v2/auth?state=s"),
      disconnectGoogleCalendar: vi.fn(async () => undefined),
    };
    const { box, button } = await mount(createElement(SettingsPage, { tab: "calendar" }), { social });
    await vi.waitFor(() => expect(button("connect-google-calendar")?.textContent).toBe("Connect Google Calendar"));
    await act(async () => button("connect-google-calendar")!.click());
    const go = box.querySelector<HTMLAnchorElement>("[data-action=continue-to-google]")!;
    expect(go.getAttribute("href")).toBe("https://accounts.google.com/o/oauth2/v2/auth?state=s");
    expect(go.getAttribute("target")).toBe("_blank");
    expect(go.getAttribute("rel")).toBe("noopener noreferrer");
    expect(document.activeElement).toBe(go);

    // the person consents in the other tab and comes back here
    connected = true;
    await act(async () => window.dispatchEvent(new Event("focus")));
    await vi.waitFor(() =>
      expect(box.querySelector("[data-google-calendar]")?.getAttribute("data-google-calendar")).toBe("connected"),
    );
    expect(box.querySelector("[data-google-calendar]")?.textContent).toContain("Connected since Dec 14, 2026.");
    await act(async () => button("disconnect-google-calendar")!.click());
    expect(social.disconnectGoogleCalendar.mock.calls.length).toBe(1);
    expect(box.querySelector("[data-google-calendar]")?.getAttribute("data-google-calendar")).toBe("off");
  });
});
