# Plan: spec 106, a learner's Sefaria profile photo shows wherever Rooms shows them

## Approach

The photo is already on the server: every authenticated request upserts the token's `picture` into `user_display.img`
(`upsertDisplay` in `app/src/server/services/users.ts`; the table is `userDisplay` in `schema.ts`, keyed by `user_id`).
This plan serves it, draws it, and carries it into calls. Three tasks, server first, the call last.

### T-001 The API carries `picture` (AC-001, AC-002, AC-006)

- One server helper, `app/src/server/services/picture.ts`: `servedPicture(img: string | null): string | null` returns the
  URL only when it parses as an `https:` URL, else `null`. The token schema in `identity.ts` stays as it is (the spec's note):
  an `http:` photo is stored and served as `null`.
- `profileDto()` in `profiles.ts` (the one place that builds `getMe`, `getProfile`, `getProfileByHandle` and `suggested`)
  left-joins `user_display` on `profiles.user_id` and adds `picture`. Institutions have no `user_id`, so the join gives
  `null` (AC-001, and the spec's out-of-scope line).
- Authors: `posts.ts` builds every `AuthorDto` (posts, replies, quoted posts, `repostedBy` via `authorsById`). Each select
  adds the same left join and `picture`. The shared `Author` contract (`contracts.ts`) gains `picture: z.string().url().nullable()`,
  so `Post.author`, `Reply.author`, `QuotedPost.author` and `repostedBy` all carry it (AC-002).
- Activity: `listNotifications` in `notifications.ts` already left-joins `profiles` for the actor; it joins `user_display` too,
  and `Notification.actor` gains `picture` (AC-002).
- `Profile` gains `picture` the same way. All additions are a new nullable field: additive, `api:breaking` stays green. The
  OpenAPI document and the generated client types are regenerated (`npm run api:generate`); the client does not zod-parse
  these responses today, so the generated types are its whole change.
- Amended during the build (the owner's call, 2026-12-22): `user_display` is not written on every authenticated request,
  only on room, broadcast and recording calls, so a learner who only reads, posts or follows would have no photo.
  `ensurePersonProfile` in `person-profile.ts` (called by `getMe`, `createPost`, `createReply`, follows and the rest) now
  also calls `upsertDisplay(db, identity)`. `features/notifications/sentence.test.ts` is added because its actor fixture
  must carry the new `picture` field to type-check. Both files are added to T-001.
- AC-006 then needs no further code: the photo is read at request time from `user_display`, which the next token overwrites. An
  integration test proves it by sending a second token with a new `picture` and reading the profile again.

### T-002 Avatars draw the photo (AC-003, AC-004, AC-007)

- `app/src/ui/Avatar.tsx` takes an optional `picture`. When it is a string, it renders the initials span as today and, on top
  of it inside the same box, an `<img src={picture} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer">`
  with no `crossOrigin` attribute, sized to the avatar and `object-fit: cover`, clipped by the avatar's own radius
  (`kit.module.css`). The box keeps its fixed `inline-size`/`block-size`, so loading or failing never shifts layout (AC-004).
- On `error` the image is removed (state set once), leaving the initials: no broken-image mark (AC-004). No photo, no `<img>`.
- A plain `<img>` without `crossorigin` sends no credentials to another origin, and `no-referrer` keeps the page's URL out of
  the request; the token is never in an image request because images are not fetched through the API client (AC-007).
- The seven callers pass the photo they now receive: `PostCard` (`post.author`, and the repost line if it draws one),
  `PostPage` (`reply.author` and the post's author), `QuotedPost` (`quoted.author`), `Composer` (`me.picture`; an institution
  it administers has none), `ProfilePage` (`profile`), `WhoToFollow` (`p`), `ActivityPage` (`n.actor`).

### T-003 Call tiles and the pill (AC-005, AC-007)

The picture travels in the LiveKit token's participant metadata, not through a client lookup: a call participant is known
by its LiveKit identity (the Sefaria user id), and no endpoint maps that to a profile.

- `mintCallToken` and `mintBroadcastToken` in `livekit.ts` take `picture` and write `metadata: {v: 1, role, picture}`
  (`servedPicture` applied, so only https or `null`). `rooms.ts` and `broadcasts.ts` pass `identity.picture`.
- `livekit-engine.ts` `participant()` parses `p.metadata` with a zod schema (unknown or bad metadata gives `picture: null`)
  and `CallParticipant` (`media.ts`) gains `picture: string | null`; `test-media.ts` follows.
- `Tiles.tsx` and `Pill.tsx`, where the camera is off, draw the participant through the same photo-over-initials rule as
  `Avatar` (the `<img>` with `alt=""`, lazy, `no-referrer`, removed on error), sized to the tile's initials circle.
- Lane B (specs 104 and 105) changes `Tiles.tsx`, `Pill.tsx` and `av.module.css` at the same time. This task is last, and
  `origin/dev` is merged into the build branch before it starts and again before the landing pull request, so lane B's
  changes are underneath; a conflict keeps both behaviours.
- `docs/features/features.json`: IDENT-108 becomes `built` with its tagged tests, one `CHANGELOG.md` line.

Photo hosts: no Content-Security-Policy with `img-src` is set by the Social server or the harness (only the sandboxed Claude
asset content has one, which does not draw avatars), and none was found in the reader's Django code. If the reader's
production headers turn out to block Google Cloud Storage images, that is a stop for a spec change (no proxy), per the spec.

## Risks

| Risk                                                                                    | What the plan does                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A test asserts the exact old token metadata `{v:1, role}` or the exact old DTO shape    | T-001 and T-003 list those tests (`api.calls.int.test.ts`, `api.broadcasts.int.test.ts`, `call-controller.test.ts`, the profile and post integration tests) and update them |
| An `http:` photo or a junk URL reaches an `<img>`                                       | `servedPicture` serves only `https:`; the client draws only what the API or metadata gave, and the engine's zod schema drops anything else                                  |
| A photo that 404s shows a broken image or shifts the layout                             | the initials are always rendered underneath; the `<img>` is removed on `error`; the box has a fixed size                                                                    |
| Lane B's changes to `Tiles.tsx` and `Pill.tsx` conflict                                 | T-003 is last; `origin/dev` is merged in before it and before landing; conflicts keep both behaviours                                                                       |
| The reader page blocks the photo host by CSP                                            | none found; if found, a `spec-change` stop, no proxy                                                                                                                        |
| Avatars outside the listed places (presence on the text, recordings) change by accident | they do not use `Avatar` or the call tiles; out of scope and untouched                                                                                                      |

## Test strategy

| Criterion | Test, and why it fails today                                                                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-001    | `api.profiles.int.test.ts`: a user signed in with an https `picture`, one without, one with an `http:` URL and an institution; `/profiles/me`, `/profiles/{id}` and `?suggested=1` return the URL, `null`, `null`, `null`; today there is no `picture` field |
| AC-002    | `api.posts.int.test.ts`: a post, a reply, a quoted post and a feed item carry `author.picture`; `api.profiles.int.test.ts` (activity): the actor carries `picture`; today absent                                                                             |
| AC-006    | `api.profiles.int.test.ts`: a second token with a new `picture`, then the profile returns the new URL; fails today for want of the field                                                                                                                     |
| AC-003    | `app/src/ui/Avatar.test.tsx`: with `picture`, an `img` fills the circle at the avatar's size; caller tests (`profile-handle.test.tsx`, `RepostQuote.test.tsx`) see the photo on a profile page and a post card; today no `img`                               |
| AC-004    | `Avatar.test.tsx`: without `picture` only initials; after the `img` fires `error` it is gone and the initials remain, the box's size unchanged; today the prop does not exist                                                                                |
| AC-007    | `Avatar.test.tsx`: the `img` has `alt=""`, `loading="lazy"`, `referrerpolicy="no-referrer"` and no `crossorigin`; `Tiles.test.tsx` the same for tiles                                                                                                        |
| AC-005    | `Tiles.test.tsx`: a camera-off participant with `picture` shows the photo on the tile and in the pill, one without shows initials; `api.calls.int.test.ts`: the token's metadata carries the https picture or `null`; today the metadata is `{v:1, role}`    |
