---
id: "071"
title: Post cards in the feed no longer show the reply action
status: approved
features: [FEED-080]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [feed, post, profile]
risk: normal
contract_impact: none
---

## Problem

Every post card in the feed carries a reply action: a reply icon and "N replies", linking to the post's page (spec 024
AC-004). The owner wants the feed without it: a card in a list is for reading and for Yasher koach, and the conversation
under a post belongs on the post's own page. A learner scanning the feed today sees a reply count on every card, most of them
"0 replies". This spec takes the reply action off cards in lists and leaves replying itself as it is.

## Acceptance criteria

- AC-001 WHEN a post card is shown in a list of posts (the feed's timeline in either tab, or a profile's posts) THE SYSTEM
  SHALL show no reply action on it: no reply icon, no reply count and no reply link; the card's other actions (repost, quote,
  Yasher koach, share, and Delete for its author) SHALL stay, in the same order
- AC-002 WHEN a viewer opens `/social/p/$postId` THE SYSTEM SHALL show the post's reply count, its replies and the reply box
  as before (spec 024 AC-004), and a sent reply SHALL still raise the count at once
- AC-003 WHEN a post card is shown in a list THE SYSTEM SHALL keep the card's time as a link to `/social/p/$postId`, so the
  post's page and its replies stay one press away

## Out of scope

- Removing or changing replies: the API (`POST /api/v1/posts/{postId}/replies`, `DELETE /api/v1/replies/{replyId}`), the
  `replyCount` field on posts, the post page, the ordering of replies and reply notifications are unchanged.
- A setting or flag to bring the action back, and any new way to reply from a list.
- The repost, quote, Yasher koach and share actions.

## Notes for the planner

- Replaces one earlier acceptance line: the last sentence of spec 024 AC-004 ("In the timeline each post shows its reply
  count…"). The rest of 024 AC-004 stands and is restated here as AC-002. The atlas entry FEED-064 ("Replies under a post")
  says "the timeline shows reply counts"; update its description in the build PR.
- `app/src/features/post/PostCard.tsx` draws the action in its footer: a `<span data-reply-count>` when `standalone`, a
  `<Link data-reply-count>` otherwise. Lists render the card without `standalone` (`Timeline.tsx`, `ProfilePage.tsx`); the
  post page renders it with `standalone` and a live `replyCount`. The change is to draw nothing in the non-standalone case.
- The time link already exists on non-standalone cards (spec 023); AC-003 asks only that it is kept, with a test.
- `e2e/social.spec.ts` reads `[data-reply-count]` on the post page; that stays. Check the feed visual baselines
  (`e2e/feed-visual.spec.ts-snapshots/**`): the footer loses an item, so they need regenerating from CI's image.
- No mockup: the change removes one element and adds none.
