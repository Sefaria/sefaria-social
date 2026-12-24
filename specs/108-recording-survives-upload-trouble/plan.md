# Plan: spec 108, a recording keeps going through a short loss of the server

## Approach

The recorder already has what AC-001 and AC-003 need: one ordered queue in `app/src/features/recording/uploader.ts` that
holds every chunk and state batch until it is sent. Today it gives up after three attempts. The plan changes when it gives
up, makes the server safe to retry against, and tells the leader what is happening. Four tasks: server, recorder, the
leader's view, then a browser test with the server really going away.

Two facts found while planning that the spec's notes did not have:

- **A retried state batch is refused today.** `putMedia` accepts a retried chunk that already landed (by hash, spec 051
  AC-005), but `putState` answers 409 `recording.out_of_order` when a batch that landed is sent again. After an outage the
  batch in flight is exactly that case, and AC-006 makes 409 a reason to stop at once. So T-001 makes `putState` accept a
  retried batch it already holds, before T-002 treats 409 as final.
- **The 2 hour limit exists only on `finish`.** `RecordingFinishInput` in `contracts.ts` refuses a `durationMs` above two
  hours with 400; nothing stops the recorder at two hours. A recording that runs past it uploads everything and then fails
  to finish. T-002 stops the recorder itself just before the limit (AC-008).

### T-001 The server is safe to retry against, waits 12 minutes, and logs refusals (AC-004, AC-009)

- `RECORDING_STALE_MS` in `app/src/server/services/recordings.ts` becomes 12 minutes. `finaliseStale` and `recordingOf`
  both read it, so the "recording" mark on a room card also lasts up to 12 minutes after a recorder vanishes (see Risks).
  The stale test in `app/src/api.recordings.int.test.ts` moves its clock from 3 to 13 minutes and gains a case at 11
  minutes that must still accept the next chunk.
- `putState`: when the batch's first and last `seq` equal a chunk already stored for this recording
  (`recording_state_chunks.first_seq`, `last_seq`), answer `{ stored }` and write nothing. Anything else out of order stays 409. `app/src/server/services/recording-store.ts` gains the lookup.
- The limits move to `app/src/lib/recording-limits.ts` (`MAX_MEDIA_BYTES`, `MAX_DURATION_MS`), imported by the service,
  by `contracts.ts` and, in T-002, by the recorder. Same values as today.
- AC-009: `putMedia` and `putState` are wrapped so that a refusal (`ApiError`) or a failure (anything else) writes one line,
  `recording.upload_refused`, with `recording_id`, `seq` (the chunk's, or the batch's first), `status` and `code`, then
  rethrows. The event joins `LOG_EVENTS` in `app/src/server/log/logger.ts`; the logger already redacts any field named like
  a body, header or token. An integration test captures the sink and asserts the line's fields and that nothing else is in it.

### T-002 The recorder retries for 10 minutes, holds chunks, and stops for a stated reason (AC-001, AC-003, AC-005, AC-006, AC-007, AC-008, AC-010)

- `recording-api.ts`: `RecordingApiError` carries `status` (it does) and the server's error `code` when the body parses
  with zod. Each upload gets a 30 second timeout (`AbortController`), reported as a failure that may pass.
- `uploader.ts`: one failure is classed as _may pass_ (no response, timeout, 408, 429, 5xx, and 401, because the token is
  fetched anew for every attempt) or _final_ (403, 404, 409, 413, and 400). A _may pass_ failure is retried with backoff
  1, 2, 4, 8, 16, 30, 30… seconds. The queue is unchanged, so order holds. The uploader reports `retrying` when the first
  failure happens and `recovered` when the head of the queue succeeds again, counts the bytes of media waiting, and ends
  with a reason: `connection-lost` after 10 minutes of continuous failure or when more than 60 MB of media is waiting
  (AC-005, AC-010); `size-limit`, `ended-elsewhere`, `not-allowed` or `refused` from the status and code (AC-006).
- `recorder.ts`: tracks the recording time and wall-clock time of the last media chunk the server acknowledged. On a final
  stop it halts, then calls `finish` with the stored length when the server would accept it (`size-limit`, `refused`);
  for `connection-lost` and `not-allowed` it cannot, and the server finishes the recording at 12 minutes (AC-007).
  New statuses are reported through `onChange` with the reason and the saved-until time.
- Limits (AC-008): the recorder sums the bytes it has produced. At 90% of `MAX_DURATION_MS` or of `MAX_MEDIA_BYTES` it
  reports `limit-warning` once, with the minutes left (for size, from the average rate so far). One timeslice before
  either limit it runs the normal `stop()` path (last chunk, final keyframe, finish) with reason `length-limit` or
  `size-limit`.
- Tests are unit tests with the existing fakes (`recorder.test.ts`) and a new `uploader.test.ts`, using the injected
  `sleep` and clock, so ten minutes pass instantly.

### T-003 The leader sees what is happening (AC-002, AC-005, AC-006, AC-007, AC-008)

- `recording-controller.ts`: the `recording` view gains `reconnecting: boolean` and `limitWarning: { minutes, limit } | null`;
  `RecordingFailure` replaces `upload` with `connection-lost` (with `savedUntil`), `length-limit`, `size-limit`,
  `ended-elsewhere`, `not-allowed` and `refused`. A failed view already stays until `dismiss()` or the next `start()`
  (AC-007). Reports to the host stay kinds and durations only.
- `RecordButton.tsx`: by the Record control, a `role="status"` `aria-live="polite"` line for "Recording: reconnecting…"
  and for the limit warning, rendered once per change so it is announced once; the stop messages keep `role="alert"`.
  Nothing is sent to other participants: the badge they see comes from the room's `recording` flag, which this task does
  not touch (AC-002).
- `strings.ts`: new English and Hebrew strings; `recordingUploadFailed` is removed. `HH:MM` in the AC-005 message is the
  time of day of the last stored chunk, formatted for the interface language.

### T-004 A browser test where the server goes away and comes back (AC-001, AC-002, AC-003)

- `e2e/recording-outage.spec.ts`: the leader records with the reader moving; the test makes every request to the
  recording upload routes fail at the network level for 25 seconds, checks the reconnecting line appears for the leader
  and not for a second participant, restores the routes, checks the line clears, stops the recording, and asserts there is
  one asset whose media chunks are contiguous and whose length and reader timeline cover the interruption.
- `docs/features/features.json`: SHIUR-015 becomes `built` with its tagged tests; API-049's entry (spec 041's upload rules) gets a `changed` line
  for the 12 minute window; one `CHANGELOG.md` line.

## Risks

| Risk                                                                                                                             | What the plan does                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A retried state batch that already landed is answered 409, which AC-006 treats as final, so every outage would end the recording | T-001 makes `putState` accept a batch it already holds; T-002 depends on T-001                                                                                                  |
| With a 12 minute window, a room card shows "recording" for up to 12 minutes after a recorder's tab crashes, where it was 2       | Accepted: AC-004 asks for the window. A recorder that stops for a reason it can report still calls `finish`, which clears the mark at once                                      |
| The spec does not class 400 and 401. A wrong choice either stops a healthy recording or retries a hopeless one for 10 minutes    | 401 is retried (the token is fetched again for each attempt); 400 is final with a general message. Both are in `uploader.test.ts`, so the choice is visible and cheap to change |
| 409 `recording.out_of_order` is not one of AC-006's three reasons                                                                | It gets its own plain message ("the recording could not continue"), reason `refused`; after T-001 it should not occur in practice                                               |
| "Everything up to HH:MM was saved" could mean time of day or position in the recording                                           | Planned as time of day in the leader's locale, as the leader reads a clock; say so at approval if position was meant                                                            |
| Holding up to 60 MB of chunks in a phone's memory                                                                                | AC-010's cap is enforced by byte count before each new chunk is queued; over the cap the recording stops as in AC-005                                                           |
| A hung request never fails, so the queue stalls without ever "failing"                                                           | Each upload attempt has a 30 second timeout and counts as a failure that may pass                                                                                               |
| The size warning's "minutes remain" is an estimate from the average bitrate                                                      | Stated as an estimate in the string ("about N minutes"); the stop itself is by measured bytes                                                                                   |

## Test strategy

| Criterion | Test that proves it, and why it fails today                                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `uploader.test.ts`: a 503, a timeout and a network error are each retried past three attempts with backoff capped at 30 s, order kept. Fails today: the uploader calls `onFatal` after three attempts                                           |
| AC-002    | `RecordButton.test.tsx`: a polite status line "Recording: reconnecting…" while the view is reconnecting; e2e: the second participant's page never shows it. Fails today: no such view or string                                                 |
| AC-003    | `e2e/recording-outage.spec.ts`: one asset, contiguous chunks, timeline in step after a 25 s outage. Fails today: the recording fails after about 4 s. `api.recordings.int.test.ts`: a state batch sent twice is accepted once. Fails today: 409 |
| AC-004    | `api.recordings.int.test.ts`: at 11 minutes without an upload the recording still accepts the next chunk; at 13 it is ready. Fails today: stale at 2 minutes                                                                                    |
| AC-005    | `uploader.test.ts` and `recorder.test.ts`: after 10 minutes of failures the recorder stops with `connection-lost` and the saved-until time. Fails today: reason is `upload` after 4 s                                                           |
| AC-006    | `uploader.test.ts`: 403, 404, 409 and 413 each stop on the first answer with the matching reason. Fails today: each is retried three times and reported as `upload`                                                                             |
| AC-007    | `recorder.test.ts`: `finish` is called with the stored length after a `size-limit` stop; the controller's failed view survives until `dismiss()`. Fails today: `fail()` never calls `finish`                                                    |
| AC-008    | `recorder.test.ts`: one warning at 90% of the length limit with the minutes left, and a clean stop one timeslice before the limit with reason `length-limit`; the same by bytes. Fails today: no limit in the recorder                          |
| AC-009    | `api.recordings.int.test.ts`: a refused chunk writes one `recording.upload_refused` line with id, seq, status and code, and no other fields. Fails today: no such line                                                                          |
| AC-010    | `uploader.test.ts`: with more than 60 MB of media waiting the uploader ends with `connection-lost` before 10 minutes. Fails today: no byte count                                                                                                |
