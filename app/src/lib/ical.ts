// Calendar formats for a room's time (spec 077), shared by the server (the .ics files and the feed) and the surface (the
// "Add to Google Calendar" link). Pure functions, no I/O.
//
// iCalendar (RFC 5545): lines end in CRLF; TEXT values escape backslash, semicolon, comma and newline (3.3.11); a line longer
// than 75 octets is folded by CRLF and one space, never inside a UTF-8 sequence (3.1); times are UTC ("Z" form, 3.3.5).

export interface CalendarEvent {
  /** Stable for the room, so a calendar app updates the event instead of adding another. */
  uid: string;
  start: Date;
  end: Date;
  summary: string;
  /** The room's link (where to join). */
  url: string;
  description: string;
  /** Grows with each change, so calendar apps take the newer copy (5545 3.8.7.4). */
  sequence: number;
  cancelled: boolean;
  /** When this copy was made (DTSTAMP). */
  stamp: Date;
}

/** A UTC time in iCalendar's basic form: 20261215T180000Z. */
export function icsTime(d: Date): string {
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** A TEXT value, escaped (RFC 5545 3.3.11). */
export function icsText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/** Fold one content line at 75 octets (RFC 5545 3.1), without splitting a character. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    // The first line holds 75 octets; each continuation line starts with a space, so it holds 74 more.
    const limit = parts.length === 0 ? 75 : 74;
    if (octets + size > limit) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += ch;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

/** A VCALENDAR with these events, CRLF line ends, ready to serve as text/calendar. */
export function calendar(events: readonly CalendarEvent[], name?: string): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Sefaria//Social//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...(name ? [`X-WR-CALNAME:${icsText(name)}`] : []),
  ];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${icsTime(e.stamp)}`,
      `DTSTART:${icsTime(e.start)}`,
      `DTEND:${icsTime(e.end)}`,
      `SEQUENCE:${e.sequence}`,
      `STATUS:${e.cancelled ? "CANCELLED" : "CONFIRMED"}`,
      `SUMMARY:${icsText(e.summary)}`,
      `URL:${e.url}`,
      `DESCRIPTION:${icsText(e.description)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * Google Calendar's "add an event" form, filled in (spec 077 AC-002): no account connection, no credentials. Times in UTC.
 */
export function googleCalendarTemplate(input: { title: string; start: Date; end: Date; details: string }): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: input.title,
    dates: `${icsTime(input.start)}/${icsTime(input.end)}`,
    details: input.details,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
