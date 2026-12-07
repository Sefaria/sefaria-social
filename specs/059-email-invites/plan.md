# Plan: spec 059

## Approach

- `server/services/sefaria-internal.ts`: signed POSTs to Sefaria's `/api/social/internal/*` (10 s); `inviteEmailAtSefaria`
  answers an account's id or "emailed".
- `invites.ts`: email entries, only when `SEFARIA_INTERNAL_SECRET` is set: under the inviter's lock, the 24-hour rule on the
  address's keyed hash, then after the answer and in parallel, `deliver` asks Sefaria and tells a named account in Social. The
  answer is `invited` either way.
- Config: `SEFARIA_INTERNAL_URL` (default `https://www.sefaria.org/api/social/internal`), `SEFARIA_INTERNAL_SECRET`; Helm
  values, compose and the runbooks.
- Client: when an answer says `unavailable`, the bar says inviting by email is not available here; the bar sends the interface
  language (`lang`) for the email.
- Sefaria-Project PR (base `reader-next`): the `social/` app with `/api/social/internal/room-invites`, the Celery task, the
  email templates (English and Hebrew), settings and tests.

## Tests

`api.email-invites.int.test.ts` with a fake Sefaria on a local port that checks the signature and answers like the real
endpoint; the bar's unavailable hint in jsdom. Django tests in `social/tests/room_invites_test.py` for the signature, the body,
the answers, the once-a-day rule, the email's content and escaping, and Hebrew.
