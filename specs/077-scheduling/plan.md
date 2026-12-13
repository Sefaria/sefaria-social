# Plan: spec 077

## Approach

- Migration `0018_room_schedule.sql` (T-001, all of 077's tables at once so T-002 needs no migration): schedule columns on
  `rooms`; `calendar_feeds`, `google_calendar_links`, `google_calendar_events`.
- `CALENDAR_LINK_ORIGIN` (default `https://www.sefaria.org`): where an event's room link points. A new name rather than
  `ROOM_LINK_ORIGIN`, which open PR #46 removes.
- `services/schedule.ts` (new): `setSchedule`, `cancelSchedule` (owner only; bump `schedule_sequence`), `scheduleOf` for the DTO,
  `roomCalendar` (member), `feed` management (`randomBytes(32)` base64url, SHA-256 stored), `feedCalendar(token)`.
- `lib/ical.ts` (new, pure): VCALENDAR/VEVENT text with RFC 5545 escaping and 75-octet folding; and the Google Calendar template
  URL builder, shared by server and surface.
- `services/google-calendar.ts` (new): config gate; signed state (HMAC-SHA256 under the token key, user id, nonce, 10 min);
  consent URL; code exchange; AES-256-GCM token sealing; access token from refresh token; insert/patch/delete event in
  `primary`; revoke. Every call with `AbortSignal.timeout(10_000)`. Sync runs after the schedule answer; failures log
  `calendar.google_sync_failed` with a kind only.
- Config: `GOOGLE_CALENDAR_*` and the four overridable Google URLs, in `config.ts` and the Helm values.
- Routes, contracts, OpenAPI client; the callback answers a small HTML page.
- Surface: `ScheduleCard` in the lobby (owner edits; everyone sees the time, Add to Google Calendar, Download .ics); Social
  settings gains a Calendar section (feed on/off/new address; Google connect/disconnect when available).
- Tests: integration against real Postgres with a fake Google HTTP server (checks the scope, the form fields, the bearer, the
  methods); unit tests for `ical.ts`; a component test; an e2e in Chromium for scheduling and the .ics download.
