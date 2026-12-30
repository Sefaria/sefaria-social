---
id: "108"
title: A recording keeps going through a short loss of the server, and says exactly why when it has to stop
status: proposed
features: [SHIUR-015]
owner: "@Sefaria/sefaria-social-owners"
story: 50239
surfaces: [recording, call, api]
risk: normal
contract_impact: none
---

## Problem

On 2026-12-22 Akiva recorded a session with Zohar and, about 40 minutes in, the recording ended on its own with "Recording
stopped: the upload failed". The rest of the session was lost unless he noticed and pressed Record again, which makes a
second recording. The recorder uploads a chunk every 5 seconds and gives up for good after three failed attempts, which is
about four seconds of trouble (`UPLOAD_ATTEMPTS`, backoff 1 s and 3 s). A server restart, a deploy of the dev server or a
brief network drop is enough to end a recording, and the longer a session runs the more likely one is. The message does not
say what failed, and the server keeps no record of why it refused a chunk, so the cause of that day's stop could not be
found afterwards. A leader teaching for an hour needs the recording to ride out a short interruption, and needs to be told
plainly when it really cannot continue.

## Acceptance criteria

- AC-001 WHEN a media or state upload fails for a reason that may pass (no connection, a timeout, or a 408, 429 or 5xx answer)
  THE SYSTEM SHALL keep recording, hold the chunks made meanwhile in memory in order, and keep retrying with a backoff that
  grows to at most 30 seconds between attempts
- AC-002 WHILE uploads are being retried THE SYSTEM SHALL show the leader, by the Record control, "Recording: reconnecting…" in
  the interface language, announced once in a polite live region, and SHALL change nothing for the other participants
- AC-003 WHEN uploads succeed again within 10 minutes of the first failure THE SYSTEM SHALL upload every held chunk in its
  original order, clear the reconnecting notice, and the finished recording SHALL be one asset that plays through the
  interruption with no gap, its reader timeline still in step with its media
- AC-004 WHILE a recording has had no upload for less than 12 minutes THE SYSTEM SHALL keep it in status `recording` and accept
  its next chunk in sequence (replacing the 2 minutes of spec 041 AC-003); after 12 minutes with none it SHALL be finished with
  what arrived, as before. WHEN the leader who made it starts a new recording in the same room and the old one has had no upload
  for 2 minutes THE SYSTEM SHALL finish the old one with what arrived and start the new one, without waiting for the 12 minutes
- AC-005 WHEN uploads have failed continuously for 10 minutes THE SYSTEM SHALL stop recording, tell the leader "Recording
  stopped: the connection to Sefaria was lost for too long. Everything up to HH:MM was saved.", with the time of the last
  stored chunk, and keep what was stored
- AC-006 WHEN the server refuses an upload for a reason that will not pass (403, 404, 409 or 413) THE SYSTEM SHALL stop
  retrying at once, stop recording and tell the leader the reason in plain words: the recording reached its size or length
  limit; or the recording was ended elsewhere; or they are no longer allowed to record this room
- AC-007 WHEN a recording stops for any of the reasons in AC-005 or AC-006 THE SYSTEM SHALL finish it with what was stored, so
  it becomes a playable shiur of that length (specs 041 AC-008 and 079), and the stop message SHALL stay visible until the
  leader dismisses it or starts a new recording
- AC-008 WHEN a recording reaches 90% of its length limit or of its size limit THE SYSTEM SHALL warn the leader once, by the
  Record control, how many minutes remain; WHEN it reaches a limit THE SYSTEM SHALL stop it cleanly (last chunk, final
  keyframe, finish) and say which limit it reached
- AC-009 WHEN the server refuses or fails a recording upload THE SYSTEM SHALL log one line with the recording id, the chunk's
  sequence number, the status and an error code, and never the chunk, the request body, a header or a token
- AC-010 THE SYSTEM SHALL hold at most 60 MB of chunks in memory while retrying; WHEN that is exceeded before 10 minutes pass it
  SHALL stop as in AC-005

## Out of scope

- Surviving a reload or a crash of the leader's browser tab (chunks held on disk and a recording resumed after reload).
- Raising the 2 hour and 700 MB limits (spec 041), and recording on the server instead of in the leader's browser.
- Finding the cause of the stop on 2026-12-22. AC-009 makes the next one findable.
- Joining a second recording of the same session to the first.

## Notes for the planner

- `app/src/features/recording/uploader.ts` is one ordered queue; `run` tries `UPLOAD_ATTEMPTS` (3) times, then sets `fatal`
  and calls `onFatal`, which the recorder turns into `fail()` (`recorder.ts`). The queue already keeps order, so AC-001 and
  AC-003 are mostly a change of when it gives up. `putMedia` and `putState` must carry the HTTP status out so the uploader
  can tell AC-001 from AC-006; today the uploader sees only a thrown error.
- The server finalises a recording that has had no upload for `RECORDING_STALE_MS` (2 minutes, `services/recordings.ts`)
  when it is next read. During an outage nothing reads it, but a participant's page may. AC-004 raises that to 12 minutes,
  so a 10 minute retry window always fits. That changes spec 041 AC-003, and its test changes with it.
- A retried chunk that the server did store before the connection dropped must be accepted again: spec 051 AC-005 already
  accepts a retried last chunk by hash. Check that this holds for the chunk in flight when the server went away.
- Limits: `MAX_MEDIA_BYTES` is 700 MB and the bitrates are 600 kbps video and 64 kbps audio (`recorder.ts`), about 5 MB a
  minute, so 10 minutes held is about 50 MB (AC-010). At those rates the 2 hour limit comes before the 700 MB one. Where
  the 2 hour limit is enforced was not found while writing this, so find it, or say in the plan that it does not exist.
- Messages are new strings in English and Hebrew. `recordingUploadFailed` ("Recording stopped: the upload failed") is replaced
  by the specific ones.
- Logging (AC-009) follows `.claude/rules/security.md`: ids and codes only.
- Tests need a real server going away and coming back: the e2e can stop answering on the recording routes for a while, not
  mock the database.
- Asked during the build (30 Dec 2026): AC-004's 12 minutes would also have kept a leader from recording again in the room for
  that long after a crash. Akiva's answer: a leader may record again after 2 minutes. If the old recording is still reconnecting in
  another tab, it stops there as ended elsewhere. The 2 minutes are one named constant, as Akiva is still asking for an opinion.
