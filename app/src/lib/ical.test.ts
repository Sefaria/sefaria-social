// Unit tests for the calendar formats of spec 077 (lib/ical.ts): RFC 5545 escaping and folding, and Google's template link.
// @feature ROOM-058 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
import { describe, expect, it } from "vitest";
import { calendar, foldLine, googleCalendarTemplate, icsText, icsTime } from "./ical";

const event = {
  uid: "room-6f1c2d3e-4b5a-4c6d-8e7f-001122334455@social.sefaria.org",
  start: new Date("2026-12-15T18:00:00Z"),
  end: new Date("2026-12-15T19:00:00Z"),
  summary: "Bava Metzia 21; with Ben, Dina",
  url: "https://www.sefaria.org/social/r/6f1c2d3e-4b5a-4c6d-8e7f-001122334455",
  description: "Join: https://www.sefaria.org/social/r/6f1c2d3e-4b5a-4c6d-8e7f-001122334455",
  sequence: 2,
  cancelled: false,
  stamp: new Date("2026-12-14T09:30:15.123Z"),
};

describe("calendar formats (spec 077)", () => {
  it("writes UTC times in iCalendar's basic form", () => {
    expect(icsTime(new Date("2026-12-14T09:30:15.123Z"))).toBe("20261214T093015Z");
  });

  it("escapes text values", () => {
    expect(icsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
  });

  it("folds long lines at 75 octets without splitting a Hebrew letter", () => {
    const line = `SUMMARY:${"ב".repeat(60)}`; // 8 + 120 octets
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    expect(parts.map((p) => new TextEncoder().encode(p).length).every((n) => n <= 75)).toBe(true);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(line);
    expect(foldLine("SHORT:x")).toBe("SHORT:x");
  });

  it("writes one event with its UID, times, sequence, status and link, CRLF-terminated", () => {
    const text = calendar([event], "Social");
    expect(text.endsWith("\r\n")).toBe(true);
    const lines = text.replace(/\r\n /g, "").split("\r\n");
    expect(lines).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Sefaria//Social//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Social",
      "BEGIN:VEVENT",
      `UID:${event.uid}`,
      "DTSTAMP:20261214T093015Z",
      "DTSTART:20261215T180000Z",
      "DTEND:20261215T190000Z",
      "SEQUENCE:2",
      "STATUS:CONFIRMED",
      "SUMMARY:Bava Metzia 21\\; with Ben\\, Dina",
      `URL:${event.url}`,
      `DESCRIPTION:Join: ${event.url}`,
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ]);
    expect(calendar([{ ...event, cancelled: true }])).toContain("\r\nSTATUS:CANCELLED\r\n");
  });

  it("fills Google Calendar's event form with UTC times and the room's link", () => {
    const url = new URL(googleCalendarTemplate({ title: "Daf Yomi", start: event.start, end: event.end, details: event.url }));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: "TEMPLATE",
      text: "Daf Yomi",
      dates: "20261215T180000Z/20261215T190000Z",
      details: event.url,
    });
  });
});
