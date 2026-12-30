# Plan: spec 108, a recording keeps going through a short loss of the server

## Approach

The recorder already has what AC-001 and AC-003 need: one ordered queue in `app/src/features/recording/uploader.ts` that
holds every chunk and state batch until it is sent. Today it gives up after three attempts. The plan changes when it gives
up, makes the server safe to retry against, and tells the leader what is happening. Five tasks: server, recorder, the
leader's view, the server's finishing of silent recordings, then a browser test with the server really going away.

Two facts found while planning that the spec's notes did not have:

- **A retried state batch is refused today.** `putMedia` accepts a retried chunk that already landed (by hash, spec 051
  AC-005), but `putState` answers 409 `recording.out_of_order` when a batch that landed is sent again. After an outage the
  batch in flight is exactly that case, and AC-006 makes 409 a reason to stop at once. So T-001 makes `putState` accept a
  retried batch it already holds, before T-002 treats 409 as final.
- **The 2 hour limit exists only on `finish`.** `RecordingFinishInput` in `contracts.ts` refuses a `durationMs` above two
  hours with 400; nothing stops the recorder at two hours. A recording that runs past it uploads everything and then fails
  to finish. T-002 stops the recorder itself just before the limit (AC-008).

Three more were found when the build started (30 Dec 2026):

- **A silent recording is finished only when its room or the recording itself is read.** Listing one's shiurim does not do it, so
  after a `connection-lost` stop the leader could open their shiurim and find nothing (AC-007). T-005 finishes the caller's own
  silent recordings when they list their shiurim.
- **Such a recording is listed with the time of its last reader move, not the length of its media.** The state writer sends no
  periodic keyframes, so 40 minutes with no move after the tenth reads as 10 minutes. Processing measures the real length; T-005
  writes it back.
- **`finish` is sent once and never retried**, so pressing Stop during an outage would fail the recording. T-002 retries it like an
  upload.

## Risks

| Risk                                                                                                                             | What the plan does                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A retried state batch that already landed is answered 409, which AC-006 treats as final, so every outage would end the recording | T-001 makes `putState` accept a batch it already holds; T-002 depends on T-001                                                                                                  |
| With a 12 minute window, a room card shows "recording" for up to 12 minutes after a recorder's tab crashes, where it was 2       | Accepted: AC-004 asks for the window. A recorder that stops for a reason it can report still calls `finish`, which clears the mark at once                                      |
| With a 12 minute window, the room would refuse a new recording for up to 12 minutes after a crash                                | T-005: the same leader may start again after 2 silent minutes, which finishes the old one (Akiva's answer, 30 Dec 2026)                                                         |
| The spec does not class 400 and 401. A wrong choice either stops a healthy recording or retries a hopeless one for 10 minutes    | 401 is retried (the token is fetched again for each attempt); 400 is final with a general message. Both are in `uploader.test.ts`, so the choice is visible and cheap to change |
| 409 `recording.out_of_order` is not one of AC-006's three reasons                                                                | It gets its own plain message ("the recording could not continue"), reason `refused`; after T-001 it should not occur in practice                                               |
| "Everything up to HH:MM was saved" could mean time of day or position in the recording                                           | Chosen without asking: time of day in the leader's locale, as the leader reads a clock                                                                                          |
| Holding up to 60 MB of chunks in a phone's memory                                                                                | AC-010's cap is enforced by byte count before each new chunk is queued; over the cap the recording stops as in AC-005                                                           |
| A hung request never fails, so the queue stalls without ever "failing"                                                           | Each upload attempt has a 30 second timeout and counts as a failure that may pass                                                                                               |
| The size warning's "minutes remain" is an estimate from the average bitrate                                                      | Stated as an estimate in the string ("about N minutes"); the stop itself is by measured bytes                                                                                   |

## Test strategy

| Criterion | Test that proves it, and why it fails today                                                                                                                                                                                                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-001    | `uploader.test.ts`: a 503, a timeout and a network error are each retried past three attempts with backoff capped at 30 s, order kept. Fails today: the uploader calls `onFatal` after three attempts                                                                                                                                                                          |
| AC-002    | `RecordButton.test.tsx`: a polite status line "Recording: reconnecting…" while the view is reconnecting; e2e: the second participant's page never shows it. Fails today: no such view or string                                                                                                                                                                                |
| AC-003    | `e2e/recording-outage.spec.ts`: one asset, contiguous chunks, timeline in step after the API process was killed for 25 s and started again. Fails today: the recording fails after about 4 s. `api.recordings.int.test.ts`: a state batch sent twice is accepted once. Fails today: 409                                                                                        |
| AC-004    | `api.recordings.int.test.ts`: at 11 minutes without an upload the recording still accepts the next chunk; at 13 it is ready. Fails today: stale at 2 minutes                                                                                                                                                                                                                   |
| AC-005    | `uploader.test.ts` and `recorder.test.ts`: after 10 minutes of failures the recorder stops with `connection-lost` and the saved-until time. Fails today: reason is `upload` after 4 s                                                                                                                                                                                          |
| AC-006    | `uploader.test.ts`: 403, 404, 409 and 413 each stop on the first answer with the matching reason. Fails today: each is retried three times and reported as `upload`                                                                                                                                                                                                            |
| AC-007    | `recorder.test.ts`: `finish` is called with the stored length after a `size-limit` stop; the controller's failed view survives until `dismiss()`. Fails today: `fail()` never calls `finish`. `api.recording-shiur.int.test.ts`: listing one's shiurim after 13 silent minutes shows the shiur, and after processing its length is the media's. Fails today: the list is empty |
| AC-008    | `recorder.test.ts`: one warning at 90% of the length limit with the minutes left, and a clean stop one timeslice before the limit with reason `length-limit`; the same by bytes. Fails today: no limit in the recorder                                                                                                                                                         |
| AC-009    | `api.recordings.int.test.ts`: a refused chunk writes one `recording.upload_refused` line with id, seq, status and code, and no other fields. Fails today: no such line                                                                                                                                                                                                         |
| AC-010    | `uploader.test.ts`: with more than 60 MB of media waiting the uploader ends with `connection-lost` before 10 minutes. Fails today: no byte count                                                                                                                                                                                                                               |

## Tasks

### T-001 The server accepts a retried state batch, waits 12 minutes before finishing a silent recording, and logs each refused upload

- Criteria: AC-004, AC-009
- Depends on: none
- Verify: `npm run test:integration`, `npm run api:breaking`, `npm run typecheck`, `npm run lint`

`RECORDING_STALE_MS` becomes 12 minutes; `finaliseStale` and `recordingOf` both read it. `putState` answers a batch it already
holds (the same first and last `seq`) with `{ stored }` and writes nothing; anything else out of order stays 409. The limits move
to `app/src/lib/recording-limits.ts` with the same values. A refused or failed upload writes one `recording.upload_refused` line
(`recording_id`, `seq`, `status`, `code`), also when the body reader refuses an oversize chunk before the service runs.

### T-002 The recorder retries failed uploads for 10 minutes, holds at most 60 MB, and stops for a stated reason or cleanly at a limit

- Criteria: AC-001, AC-003, AC-005, AC-006, AC-007, AC-008, AC-010
- Depends on: T-001
- Verify: `npm test -- uploader`, `npm test -- recorder`, `npm run typecheck`, `npm run lint`

- `recording-api.ts`: `RecordingApiError` carries the server's error `code` when the body parses with zod. Each upload has a 30
  second timeout, reported as a failure that may pass.
- `uploader.ts`: a failure _may pass_ (no response, timeout, 408, 429, 5xx, and 401, as the token is fetched anew for every
  attempt) or is _final_ (403, 404, 409, 413 and any other 4xx). One that may pass is retried after 1, 2, 4, 8, 16, 30, 30… seconds.
  It reports `retrying` at the first failure and `recovered` at the next success, counts the bytes waiting, and ends with
  a reason: `connection-lost` after 10 minutes of continuous failure or with more than 60 MB waiting; `size-limit`,
  `ended-elsewhere`, `not-allowed` or `refused` from the status and code.
- `recorder.ts`: keeps the recording time and the time of day of the last stored media chunk. On a final stop it halts and, when the
  server would accept it (`size-limit`, `refused`), calls `finish` with the stored length; otherwise the server finishes it (T-005).
- `finish` is retried like an upload, so Stop pressed during an outage still ends in a finished recording.
- At 90% of either limit it reports one warning with the minutes left (for size, from the average rate). One timeslice before
  a limit it runs the normal `stop()` (last chunk, final keyframe, finish) with reason `length-limit` or `size-limit`. The 2 hour
  limit exists today only as the greatest `durationMs` that `finish` accepts; nothing stops a recorder at it.

### T-003 The leader sees reconnecting, the limit warning and the exact reason a recording stopped, in English and Hebrew

- Criteria: AC-002, AC-004, AC-005, AC-006, AC-007, AC-008
- Depends on: T-002
- Verify: `npm test -- RecordButton`, `npm test -- recorder`, `npm run typecheck`, `npm run lint`

- `recording-controller.ts`: the view carries `reconnecting` and the limit warning; `RecordingFailure` replaces `upload` with the
  reasons of T-002, `connection-lost` with the time saved until. A failed view stays until `dismiss()` or the next `start()`.
- `RecordButton.tsx`, both controls: a polite live region that stays mounted, for "Recording: reconnecting…" and the limit
  warning; the stop messages keep `role="alert"` and gain a dismiss button. Nothing changes for other participants.
- `strings.ts`: English and Hebrew; `recordingUploadFailed` goes. `HH:MM` is the time of day of the last stored chunk.
- Closing the room during an outage does not wait for the retries: the room closes after a short wait and the upload goes on.
- A start refused because the room is already being recorded says so in its own words (AC-004).
- While another room's recording is still stopping, the Record control shows "Stopping…", disabled, with the reconnecting notice, and
  offers Record again when it ends. Nothing is queued.
- The notices stay when the leader's own network drops: in the room window while its owner does not lead, and in the call window
  while the call reconnects or has ended. Why a recording ended by itself is shown in whichever room its leader is.
- What the recording has to say is always on screen: while no Record control or notice is mounted to say it (the room closed, its
  window folded or minimised, another room recording), a card in the persistent mount does. Mounted places register themselves.

### T-004 A browser test records through a loss of the server and gets one asset that plays through it

- Criteria: AC-001, AC-002, AC-003
- Depends on: T-003, T-005
- Verify: `npm run test:e2e -- recording-outage`, `npm run factory -- atlas`
- Completes: SHIUR-015

`e2e/recording-outage.spec.ts` runs an API process of its own, on its own port and the stack's real database, so killing it does
not disturb the journeys beside it. The leader records with the reader moving; the process is killed for 25 seconds and started
again. The leader sees the reconnecting line and a second participant does not; the line clears; the recording is stopped; there
is one asset whose chunks are contiguous and whose length and timeline cover the interruption. SHIUR-015 becomes `built`,
API-049 gets a `changed` line for the 12 minutes, and `CHANGELOG.md` a line.

### T-005 A recording the leader's browser could not finish is in their shiurim with its real length, and does not block the next one

- Criteria: AC-004, AC-007
- Depends on: T-001
- Verify: `npm run test:integration`, `npm run typecheck`, `npm run lint`

Listing one's own shiurim first finishes the caller's own recordings that have been silent for 12 minutes. When processing
measures a media length greater than the stored `duration_ms`, it is written back, so the shiur is listed with the length that
was stored and not the time of the last reader move.

Starting a recording finishes the same leader's earlier recording in that room when it has been silent for 2 minutes
(`RECORDING_RESTART_MS`, one named constant beside `RECORDING_STALE_MS`); a recording that uploaded more recently still answers
409 `recording.already_running`. A room has one recorder, its owner, so nobody else's recording can be ended this way.
