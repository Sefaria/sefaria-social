# Plan: spec 071

## Approach

- `app/src/features/post/PostCard.tsx`: the footer draws the reply action only when `standalone` (the post page). In a list
  (`Timeline.tsx` and `ProfilePage.tsx` render the card without `standalone`) it draws nothing in that place; the other actions
  keep their order. No new prop: "in a list" is already what "not standalone" means. The time link (`data-post-link`) is untouched.
- No change to the API, `replyCount`, `PostPage.tsx`, strings or styles. `t.replies` stays in use on the post page.
- Atlas: FEED-080 becomes `built` with its tagged tests; FEED-064's description drops "and the timeline shows reply counts".

## Files

`app/src/features/post/PostCard.tsx`, `app/src/features/post/reply-action.test.tsx` (new), `e2e/social.spec.ts`,
`docs/features/features.json`, `docs/features/CHANGELOG.md`.

## Risks

- A list card loses a second link to the post page; the time link remains (AC-003) and the e2e journey already uses it.
- Visual baselines (`e2e/feed-visual.spec.ts`): the viewer there has no posts in the timeline, so the feed screenshots hold no
  post card and are not expected to change. If CI shows a diff, regenerating baselines is a follow-up task, not part of this one.

## Tests

- `reply-action.test.tsx` (jsdom, fake host), one test tagged `@ac 071/AC-001`, `071/AC-002`, `071/AC-003`: a card with two
  replies rendered as a list card has no `[data-reply-count]`, shows repost, quote, Yasher koach and share in that order, and
  keeps `[data-post-link]` to `/social/p/<id>`; the same post rendered `standalone` with a live `replyCount` shows that count.
  It fails today on the first assertion (the list card has a `[data-reply-count]` link). AC-002 and AC-003 keep existing
  behaviour, so they are proved in the same test as the change, not alone (a test that passes on the base proves nothing).
- `e2e/social.spec.ts`: in the timeline journey, the posted card has no `[data-reply-count]` and its time opens the post page
  (AC-001, AC-003); on a profile, the card has none either (AC-001). The post-page reply journey (024/AC-004) stays and also
  carries `@ac 071/AC-002`.
