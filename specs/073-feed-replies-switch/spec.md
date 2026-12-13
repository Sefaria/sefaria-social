---
id: "073"
title: Replies come back to feed post cards, behind an on/off switch
status: proposed
features: [FEED-081]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [feed, post, profile, api]
risk: normal
contract_impact: api-minor
---

## Problem

Spec 071 took the reply action (a reply icon and "N replies", linking to the post's page) off post cards in lists, for a board
demo. The demo is over and the owner wants replies back on the cards as they worked before spec 071 (spec 024 AC-004). Hiding
the action took a spec, a code change and a release; showing it again takes the same. The next time a feature has to be hidden
for a demo or an incident it should take a configuration change on the server and a restart, not a code change. This spec
supersedes spec 071: it restores the reply action and puts it behind a switch that is on unless someone turns it off.

## Acceptance criteria

- AC-001 WHEN a post card is shown in a list of posts (the feed's timeline in either tab, or a profile's posts) and the
  feed-replies switch is on THE SYSTEM SHALL show the reply action as before spec 071: the reply icon and the post's reply count
  as one link to `/social/p/$postId`, first among the card's actions, followed by repost, quote, Yasher koach, share (and Delete
  for its author) in the same order
- AC-002 WHEN the server's `SOCIAL_FEATURES_OFF` variable is unset or empty THE SYSTEM SHALL treat every switch, the
  feed-replies switch included, as on
- AC-003 WHEN `SOCIAL_FEATURES_OFF` lists `feed-replies` (a comma-separated list; spaces and case ignored) THE SYSTEM SHALL
  draw no reply action on cards in lists, exactly as spec 071 did, and the time on the card SHALL stay the link to the post's page
- AC-004 THE SYSTEM SHALL answer `GET /api/v1/features` without credentials with the current switches (`{ "feedReplies": true }`
  or `false`), no user data, and a short cache lifetime; a name in `SOCIAL_FEATURES_OFF` it does not know SHALL be ignored, not
  fail the server
- AC-005 WHEN the surface has not yet learned the switches THE SYSTEM SHALL draw no reply action on a list card, so a switched-off
  action never flashes on screen; WHEN the switches cannot be read (the request fails) THE SYSTEM SHALL treat them as on
- AC-006 WHEN a viewer opens `/social/p/$postId` THE SYSTEM SHALL show the reply count, the replies and the reply box whatever
  the switch says, and a sent reply SHALL raise the count at once (spec 024 AC-004, spec 071 AC-002)

## Out of scope

- Switching off replying itself (the reply API, the post page's replies and reply box, reply notifications). The switch hides
  the action on list cards only; a switch for the post page would be its own spec.
- An admin screen, per-user or per-percentage rollout, or switches stored in the database. One environment variable, read at
  start, is the whole mechanism.
- Changing the reply API, `replyCount`, or the ordering of replies.

## Notes for the planner

- Supersedes spec 071 (FEED-080 "Post cards in the feed no longer show the reply action"). Spec 071's folder is left as it was
  agreed; this spec's atlas entry FEED-081 records the switch, and the build PR marks FEED-080's description as superseded by
  spec 073 and restores FEED-064's "the timeline shows reply counts".
- The card before spec 071 drew `<Link to="/social/p/$postId" data-reply-count>` with the reply icon and `t.replies(n)` when not
  `standalone` (commit e06a46e, `app/src/features/post/PostCard.tsx`). Restore that branch, gated on the switch.
- `GET /api/v1/features` is a new public endpoint: add it to `PUBLIC_ENDPOINTS` with its reason (no user data; the answer is
  the same for everyone). The switch names live in one list on the server; the response names the switches in camelCase.
- The surface reads the switches once per API instance and starts the read when the API is built, so the answer usually
  arrives before the timeline does. `SocialApi.features` is optional so the many component-test fakes need no change.
- Document `SOCIAL_FEATURES_OFF` in `docs/runbooks/server.md` with "how to hide the reply action again".
