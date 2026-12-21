# 0015. Sefaria sends Social's email

- Status: accepted
- Date: 2026-11-29
- Deciders: Akiva Berger (owner), 2026-11-29: "definitely have Django do it", with everything Sefaria serves for Social organized in one place under its own endpoint shapes

## Context

Inviting by email (spec 059) first sent the invitation from Social's own server through Resend, with Social's own template and
sender. Sefaria already sends email: Django with anymail and Mailchimp Transactional (Mandrill), from `Sefaria
<hello@sefaria.org>`, including a near twin of this one (collection invitations, `Collection.send_invitation`). Two providers
would mean two sending domains to keep healthy, two sets of templates and translations, and two places for bounces and
suppression.

## Decision

Social does not send email. For an invited address Social calls Sefaria's `POST /api/social/internal/room-invites`; Sefaria
answers an active account's id (Social tells them in Social) or sends the email itself, from a Celery task through its own
email backend, with its own template in English and Hebrew. Everything Sefaria serves for Social lives in one Django app,
`social/`, whose routes take one of three shapes: `/api/social/<name>` for the browser (session), `/api/social/internal/<name>`
for Social's server (HMAC with a shared secret), and the token keys at `/.well-known/sefaria-social-jwks.json`.

## Consequences

- Social holds no email provider key and no email template; `RESEND_API_KEY` and its settings are gone.
- Inviting by email needs Sefaria's endpoint and the shared secret (`SEFARIA_INTERNAL_SECRET` / `SOCIAL_INTERNAL_SECRET`);
  without them it is unavailable, rather than emailing every address.
- Any future email from Social (digests, reminders) goes the same way: a new `/api/social/internal/` endpoint and template in
  Sefaria's `social/` app.
