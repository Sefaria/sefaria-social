# Plan: spec 066

## Approach

- `features/session/room-reader.ts`: `localMove()` calls every callback registered through `api.onLocalInput` with "input" (the
  same path as the reader's own input, so spec 048's settle-and-compare applies).
- `features/session/controller.ts`: `localMove()` for the current room; `minimise()` takes the context off first when it returns to
  the room's page (the reader state's snapshot `url` is the reader's address without `ctx`), and moves to the page in `onContext`
  once the context is gone. Own place: as before (a reader address without `ctx`).
- `features/host/open-beside.ts`: `useOpenBeside()` (local move in a room, then `openBeside` or `navigate` with the room's context).
  `ReaderRefLink` (beside) and `ClaudeAssets`'s Open beside the text use it.
- `features/shell/ReturnToRoom.tsx` in `SocialLayout`; the lobby's "You're in this room".
- Strings, docs/ROUTING.md R10 and R12, docs/CONTRACT.md.

## Tests

`room-beside.test.tsx` (jsdom, fake host): AC-001..005 through the controller, the layout, the lobby and the two links. The reader's
half has its own unit and e2e tests (reader-next SHL-079). The two-person journey with a real call is a manual checklist in the
PR (desktop and phone), since the real-reader lane is not set up.
