# Plan for spec 078

One task: the server change is small (a shiur made inside `finishRecording`, a PATCH, one public list) and the surface change
reuses existing pieces (the share menu, the Claude assets list styles), so splitting would only add handoffs.

- Server: `services/shiurim.ts` gains `shiurForFinishedRecording(tx, recording)` (called by `finishRecording` inside its
  transaction when the recording has no `shiur_id`), `updateShiur` (owner only, else 404) and `publicShiurimOf(profileId)`.
  Contracts `updateShiur` (PATCH /api/v1/shiurim/{shiurId}) and `listProfileShiurim` (GET /api/v1/profiles/{profileId}/shiurim,
  public, added to `PUBLIC_ENDPOINTS` with its reason). No migration.
- Surface: `features/profile/Shiurim.tsx` (the public list and the owner's list with a visibility select); `ShareMenu` on
  `ShiurPage` and `RecordingPage`; strings in English and Hebrew.
- Tests: `api.shiurim-from-recordings.int.test.ts` (real Postgres; AC-001–003), `surface/shiurim-profile.test.tsx` (AC-004,
  AC-005, AC-007), and the browser journey `e2e/recorded-shiur.spec.ts` (AC-001, AC-004–AC-006) on the harness with LiveKit.
- Existing lists that name every endpoint (contract and public-route tests) gain the two lines.
