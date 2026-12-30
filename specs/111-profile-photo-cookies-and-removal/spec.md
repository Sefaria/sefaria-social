---
id: "111"
title: A profile photo is fetched without cookies, and a removed photo stops showing
status: proposed
features: [IDENT-110]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [profile, feed, post, notifications, call, api]
risk: normal
contract_impact: none
---

## Problem

Spec 106 put Sefaria profile photos on avatars and call tiles. Its reviews left two gaps.

First, the browser may send cookies to the photo's host. Spec 106 AC-007 says no cookies go there, but its planner note said
to leave out the `crossorigin` attribute "so no credentials are sent". That is backwards: an `<img>` without `crossorigin`
sends the host whatever cookies the browser holds for it. The build followed the note, and its tests assert the attribute is
absent. The viewer's Sefaria token and the referrer are not sent, so the exposure is small, but AC-007 is not met.

Second, a photo that a learner removes on Sefaria keeps showing in Rooms. The feed, profile and post paths save a photo
when the learner's token carries one and do nothing when it carries none, so that a stand-in identity (a recording's
owner, built without a photo) cannot wipe a real one. Only joining a room, hosting a broadcast or recording clears it. A
learner who removes their photo and then only reads the feed is still shown with the old photo to everyone.

## Acceptance criteria

- AC-001 WHEN Rooms draws a person's photo, on an avatar, a call tile or the pill THE SYSTEM SHALL request it so that the
  browser sends the photo's host no cookies, no Sefaria token and no referrer
- AC-002 WHEN a photo cannot be loaded under AC-001, including when its host refuses a request without credentials THE SYSTEM
  SHALL draw the initials avatar, with no broken-image mark and no layout shift
- AC-003 WHEN a learner whose Sefaria profile has a photo opens Rooms THE SYSTEM SHALL still show that photo after this
  change, for photos served from Sefaria's own photo host
- AC-004 WHEN a signed-in learner whose identity token carries no photo makes any request that reads or creates their own
  Rooms profile THE SYSTEM SHALL clear their saved photo, so that every viewer then sees their initials
- AC-005 WHEN the server builds an identity for someone other than the caller, such as a recording's owner THE SYSTEM SHALL
  leave that person's saved photo unchanged

## Out of scope

- Clearing a removed photo before the learner next opens Rooms. Rooms learns about a photo only from the learner's own
  token; a push from Sefaria on profile change would be its own spec.
- Serving photos through the Social server, or copying them into Social's storage.
- Making `picture` a required field on a call participant in the client types. It is optional today so that older test
  fixtures compile; that is tidying, not behaviour.
- Uploading a photo from Rooms (spec 107).

## Notes for the planner

- AC-001: `crossorigin="anonymous"` on the `<img>` makes the request without credentials, but the browser then shows the
  image only if the host answers with `Access-Control-Allow-Origin`. Keep `referrerpolicy="no-referrer"`. The three places
  are `app/src/ui/Avatar.tsx` and the photo elements in `app/src/features/av/Tiles.tsx` (tile and pill). The tests in
  `Avatar.test.tsx` and `Tiles.test.tsx` that assert `crossorigin` is absent must flip.
- AC-003 is the risk. Before building, find which hosts real `picture` claims point at (Sefaria's profile bucket, set by
  `PROFILES_BUCKET` in Sefaria-Project's `google_storage_manager.py`; older accounts may point elsewhere) and check, with a
  request carrying an `Origin` header, whether each answers with `Access-Control-Allow-Origin`. If Sefaria's bucket does
  not, the bucket's CORS setting is a human step: add it to `docs/runbooks/setup-checklist.md` and do not ship AC-001 until
  it is done, or photos disappear for everyone. Photos on other hosts that refuse fall back to initials under AC-002; say
  in the plan how many accounts that affects if it can be counted.
- AC-004 and AC-005: `ensurePersonProfile` in `app/src/server/services/person-profile.ts` cannot tell the caller's real
  identity from the stand-in built in `app/src/server/services/shiurim.ts` (line 141, `picture: null`). Make that
  difference explicit, for example a separate entry point or a flag for stand-ins, and not a guess from the value of
  `picture`. `upsertDisplay` in `services/users.ts` already overwrites with null and is correct for real identities.
- Real Postgres in the tests for AC-004 and AC-005: one learner with a saved photo, then a token without one on a feed
  read; and a recording whose owner has a saved photo, published by the stand-in path.
- A browser test for AC-001 can assert on the request the page makes for the photo (no `Cookie` header) against a local
  host that sets a cookie first.
