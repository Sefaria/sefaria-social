---
id: "077"
title: Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
status: proposed
features: [ROOM-058, API-082, API-083]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [room-lobby, settings, api]
risk: high
contract_impact: api-minor
---

## Problem

A room has no time. People arrange "Tuesday at 8" somewhere else and then hunt for the link. A chavruta or a shiur is usually a
fixed appointment, and the people in it live in their calendars: the room should carry its time and put itself there, with the
link to join.

## Acceptance criteria

- AC-001 WHEN the owner sets a room's time (a start date and time in their own time zone, and a length of 15 minutes to 8 hours)
  THE SYSTEM SHALL keep it as an instant and a length, show it in the lobby to every member in their own locale and time zone,
  and let the owner change it or cancel it; a cancelled time SHALL show as cancelled until the owner sets a new one. Only the
  owner may change the time (403 `room.forbidden` for a member).
- AC-002 WHEN a room has a time THE SYSTEM SHALL offer every member an "Add to Google Calendar" link that opens Google
  Calendar's event form (`https://calendar.google.com/calendar/render?action=TEMPLATE`) filled with the title, the start and end
  in UTC, and the room's link in the details; this needs no account connection and no credentials.
- AC-003 WHEN a member downloads the room's calendar file THE SYSTEM SHALL answer an iCalendar file (RFC 5545,
  `text/calendar`) with one event: a stable UID for the room, DTSTART and DTEND in UTC, SUMMARY the title, URL and DESCRIPTION
  the room's link, a SEQUENCE that grows with each change, and STATUS:CANCELLED when cancelled; text SHALL be escaped and lines
  folded as the RFC requires. A non-member is answered 404.
- AC-004 WHEN a person turns on their calendar feed (in Social settings) THE SYSTEM SHALL give them a private address that a
  calendar app can subscribe to, listing every scheduled room they are a member of (from 30 days ago on), in the same format as
  AC-003. The address carries a random secret; only its SHA-256 is stored; turning the feed off or getting a new address SHALL
  make the old one answer 404 at once. The feed is read without a sign-in token (calendar apps have none) and never names
  anyone but the rooms' titles.
- AC-005 WHERE the server is configured for Google Calendar (`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`,
  `GOOGLE_CALENDAR_REDIRECT_URI` and `GOOGLE_CALENDAR_TOKEN_KEY` all set; off when any is missing, which is the default) THE
  SYSTEM SHALL let a person connect their Google Calendar from Social settings: Google's consent asks only for the
  `https://www.googleapis.com/auth/calendar.events` scope, with offline access; the `state` is signed, names the user and expires
  in 10 minutes; the refresh token is stored encrypted (AES-256-GCM under `GOOGLE_CALENDAR_TOKEN_KEY`) and never logged or
  answered; disconnecting revokes it at Google and deletes it. Unconfigured, the settings say nothing about Google beyond AC-002,
  and the connection endpoints answer 503 `calendar.unavailable`.
- AC-006 WHEN an owner whose Google Calendar is connected sets, moves or cancels a room's time THE SYSTEM SHALL create, update or
  delete the matching event in their primary Google calendar, after answering the change (a slow or failing Google never delays
  or fails it); a failure SHALL be logged by kind only and retried with the next change; the event carries the room's link.
- AC-007 THE SYSTEM SHALL make every new control usable by keyboard alone with labels in English and Hebrew, and show times
  with the interface language's date format.

## Out of scope

- Adding invitees as attendees of the Google event: Social keeps no email addresses (spec 059), so there is nobody to add; it
  would need Sefaria to supply addresses at invitation time (a question for the owner).
- Repeating times (every Tuesday), reminders and notifications before the start, and Outlook/Microsoft 365.
- Scheduling a published shiur (spec 063) as distinct from a shiur-kind room (spec 076).

## Notes for the planner

- `rooms` gains `starts_at timestamptz`, `duration_minutes int`, `schedule_cancelled_at timestamptz`, `schedule_sequence int`.
  New tables `calendar_feeds (user_id pk, token_sha256 unique, created_at)`, `google_calendar_links (user_id pk,
refresh_token_enc, created_at)` and `google_calendar_events (room_id pk → rooms cascade, user_id, event_id)`.
- Endpoints: `PUT/DELETE /api/v1/rooms/{roomId}/schedule`, `GET /api/v1/rooms/{roomId}/calendar.ics`,
  `GET/POST/DELETE /api/v1/calendar/feed`, `GET /api/v1/calendar/feed/{token}` (public), `GET/DELETE
/api/v1/calendar/google`, `POST /api/v1/calendar/google/connect`, `GET /api/v1/calendar/google/callback` (public; the browser
  arrives from Google with no token; answers a small page that says it is connected).
- Google's endpoints are configurable (`GOOGLE_OAUTH_AUTH_URL`, `GOOGLE_OAUTH_TOKEN_URL`, `GOOGLE_OAUTH_REVOKE_URL`,
  `GOOGLE_CALENDAR_API_URL`, defaulting to Google's) so tests run against a fake Google; nothing in tests talks to Google.
- Every Google call has a timeout; a user deletion removes the feed, the link and the event rows.
