# Plan: spec 109, a recorded session keeps everyone's voice

Decided by the owner on 2026-12-24 and not reopened here: one mixed audio track; consent is the notice plus the microphone
off on join, exactly as AC-004 and AC-005 say; the privacy-policy question is a step for a person in
`docs/runbooks/setup-checklist.md`, to be done before promotion to main (added in this pull request).

## Approach

The recorder goes back to mixing every audio track in the call, as spec 041 did, and the people in the call are told in
words. Five tasks: the decision record, the server, the recorder, what participants see, then a browser journey that
proves whose voice is in the recording.

**Build order: after spec 108.** Spec 108 (`b/108-recording-survives-upload-trouble`) is rewriting
`recording-controller.ts`, `recorder.ts`, `uploader.ts`, `RecordButton.tsx`, `recording-api.ts`, `contracts.ts`,
`recordings.ts` and `strings.ts`. This plan is built on a `dev` that already holds 108, and its edits to those files are
additions (a few lines each, listed per task), so nothing of 108 is rewritten.

Four facts found while planning that the spec's notes did not have:

- **Pausing tells nobody today.** AC-009 says the badge and notices go when the leader pauses, "as today". Today a pause
  is local to the leader's browser: the server and the call's room metadata still say `recording`, so the badge stays for
  everyone, the leader included, for the whole pause. The plan builds what AC-009 asks: a small endpoint tells the call a
  recording is paused or running again (T-002), and the leader's own badge follows the pause (T-003).
- **Most people never see a pre-join step.** Entering a room joins its call directly (spec 049, D6): an invitee goes in
  with microphone and camera off and no pre-join step. The pre-join step appears only from the lobby's Join call button
  and from rejoining. So the sentence goes on the pre-join step as AC-005 says, and the AC-004 notice is also shown to
  anyone who arrives in a call that is already being recorded, whichever way they came in. Their microphone is already
  off on both paths; a test now holds that.
- **The transcript request says there is one speaker.** `soferRequest` in `app/src/server/jobs/transcript.ts` sends
  `num_speakers: 1` to Sofer.ai. With several voices in the audio that is no longer true, and it may cost the other
  speakers' words (AC-008). T-002 stops sending it.
- **A muted track is still in the engine's list.** `audioTracks()` in `livekit-engine.ts` returns every subscribed track,
  muted or not, and relies on a muted track carrying silence. T-003 leaves muted publications out of the list, so a muted
  person is not connected to the mix at all (AC-002 by construction, not by trust in silence).

### T-001 The decision is on record (AC-010)

- `docs/decisions/0016-record-everyones-voice.md` in the format of `0000-record-format.md`: status accepted; the date and
  decider are the spec's approval (read from the approval record at build time: who approved spec 109 and when), with
  Zohar's request and the 2026-12-22 replay as context; the decision (D1 reversed for audio, one mixed track, video
  unchanged, consent by notice and microphone off on join); consequences (a mixed track cannot be un-mixed; spec 051
  AC-001 is superseded; the privacy-policy step in the setup checklist).
- `docs/decisions/0011-shiur-owner-decisions.md`: the status line says D1 is superseded for audio by 0016; its text stays.
- `docs/plans/shiur.md`: the D1 row and section 4.3 point to 0016. `docs/design/session-recording-and-broadcast.md`: the
  capture section says the mix is everyone's audio again.
- `app/src/features/recording/decision-record.test.ts` reads those files from disk and asserts the record exists with
  its five parts, names a decider and a date, and that the D1 row names `0016`.

### T-002 The server tells the call when a recording is paused, and the transcript is not asked for one speaker (AC-008, AC-009)

- New endpoint `PUT /api/v1/recordings/{recordingId}/paused` with body `{ paused: boolean }` (zod, in `contracts.ts`).
  Only the recording's own recorder, only while its status is `recording` (the same check uploads use, `forUpload`);
  anyone else gets the same 404 or 403 as an upload. It calls the existing `setRoomRecording(roomId, !paused)`, which
  writes the call's room metadata `{ recording }`. Nothing is stored: no migration. The room's read and status keep
  saying `recording` during a pause, so someone opening the pre-join step during a pause still reads the sentence.
- `soferRequest` drops `num_speakers`. Nothing else in the transcript job changes: `audio.m4a` is extracted from the
  recorded media, so it is the mixed audio.
- The route file, the regenerated `routeTree.gen.ts`, `packages/api-client/openapi.json` and `schema.ts`
  (`npm run api:generate`), and the two lists of routes in `api.contract.test.ts` and `api.routes.int.test.ts`.
- Atlas: SESS-074 (Record on and off, spec 050) gets a `changed` line for the endpoint, with a `CHANGELOG.md` line.
- Tests: `api.recordings.int.test.ts` with a local server playing LiveKit's RoomService, as `api.moderation.int.test.ts`
  does; `api.transcripts.int.test.ts` reads the request the fake Sofer.ai received.

### T-003 The recorder mixes every unmuted microphone, and a pause disconnects them (AC-001, AC-002, AC-003, AC-009)

- `recording-controller.ts`, `follow()`: the mixer is fed `media.audioTracks()` instead of `localAudioTrack()`, on every
  change of the call or its tracks, as it is re-fed today. `mixer.ts` already adds and removes sources by track id; it is
  not changed. The compositor still filters to the local participant (AC-003): untouched.
- `livekit-engine.ts`, `audioTracks()`: a publication that is muted is left out (remote and local). The engine already
  emits on `TrackMuted` and `TrackUnmuted`, so the mix follows mute and unmute at once. `media.ts`: the comment on
  `audioTracks()` says so; `localAudioTrack()` stays (nothing else uses it; removing it is not this spec's work).
- Pause and resume in the controller:
  - `pause()`: the recorder pauses first (as today), the mixer is emptied (`setTracks([])`) so no voice is even routed
    while paused, then the server is told (`setPaused(id, true)`), retried in the background if it fails. A failure here
    errs toward the badge staying, which is the safe side.
  - `resume()`: the server is told first; only when it answers does the recorder resume and the mixer get its tracks
    back. If it does not answer, the recording stays paused and the leader reads "Could not resume recording. Try
    again." A recording never runs while participants are shown no badge.
- `recording-api.ts` gains `setPaused(recordingId, paused)`; `use-recording.ts`: `useCallRecording` no longer counts the
  leader's own paused recording as recording, so the leader's badge goes with everyone's.
- `RecordButton.tsx`: one `role="alert"` line for the failed resume; `strings.ts`: that one string, English and Hebrew.
- `recorder.test.ts`: the spec 051 AC-001 test ("mixes only the recording person's microphone") is replaced by this
  spec's tests, as the spec says; the 051 AC-002 test (video) stays and gains the `@ac 109/AC-003` case beside it.

### T-004 Everyone in the call is told, in words (AC-004, AC-005, AC-006, AC-009)

- New `app/src/features/recording/RecordingNotice.tsx`: shown to a person in a call that is being recorded when the
  recording is not this browser's own and they can publish (a broadcast's view-only viewer has no microphone and gets
  none). The full sentence, a "Got it" button, inside an assertive live region that is in the page before the text is
  (so a screen reader announces it). It stays until dismissed: no timer. It appears when the call's `recording` goes
  from false to true (a start, or a resume after a pause) and when the person arrives in a call already being recorded;
  it goes when the recording pauses or stops (AC-009). A dismissal lasts until the badge next goes and comes back.
- `CallPanel.tsx` passes it in the call frame's `prompt` slot, which is shown in every size of the call window, the
  minimised pill and the phone strip included; a notice only in the open window could be missed.
- `PreJoin.tsx`: the notice reads the full sentence (the old "This call is being recorded" string goes). The microphone
  toggle is disabled until the room's recording status has answered, so the sentence is there before the microphone can
  be turned on; if the status request fails the toggle is enabled and the in-call notice still covers the person.
  `use-recording.ts`: `useRoomRecording` reports "not known yet" apart from "no".
- `RecordingBadge.tsx`: the visible word stays "Recording"; `aria-label` and `title` say "Recording: voices in this call
  are being recorded".
- `strings.ts`, English and Hebrew. The sentence is the spec's, word for word; the Hebrew is proposed:
  "המפגש הזה מוקלט. הקול שלכם מוקלט כל עוד המיקרופון שלכם פועל." Badge: "מקליטים: הקולות בשיחה מוקלטים". Button: "הבנתי".

### T-005 A browser journey proves whose voice is recorded (AC-001, AC-002, AC-004, AC-005, AC-007, AC-009)

- `e2e/recording-voices.spec.ts` on the real stack (server, relay, LiveKit). Three Chromium instances, each launched
  with its own `--use-file-for-fake-audio-capture` file: a pulsed tone in its own frequency band (Dana low, Avi middle,
  Ruth high), written by `e2e/stack/tones.ts` at test time (no binary fixture in the repo). The finished asset's audio
  is fetched from the public asset endpoints, decoded in a page with `decodeAudioData`, and the energy in each person's
  band is measured second by second. That says who is heard and when, which a decoded-byte count cannot.
- One recording, in this order: Dana and Avi are in the call, Dana records (Avi reads the notice and dismisses it; the
  badge's name says voices are recorded); Avi mutes for a few seconds and unmutes; Ruth enters mid-recording (she reads
  the notice; her microphone is off); Dana pauses (the badge and notice go for Avi and Ruth); during the pause Ruth
  turns her microphone on for a few seconds and off again; Dana resumes (the badge is back); Ruth turns her microphone
  on as Dana moves the reader to the next chapter; Dana stops.
- Asserted from the audio: Dana's and Avi's bands from the start (AC-001); Avi's band at the floor while muted and back
  after (AC-002); Ruth's band nowhere before the reader's move, so nothing she said during the pause was kept (AC-009),
  and present after it (AC-001, joining mid-recording); Ruth's band begins within 1.5 s of the reader's move in the
  asset's state track, and a signed-out visitor's player plays that asset (AC-007).
- Audio capture from a fake microphone works on Linux (CI) and not from a sandboxed tool on macOS; like
  `e2e/calls.spec.ts`, the audio assertions run where `process.platform === "linux"` or `E2E_CALL_AUDIO=1`.
- Atlas: SHIUR-016 becomes `built` with its tagged tests; SHIUR-002 (only the leader is recorded, spec 051) gets a
  `changed` line: audio is everyone's, video is still the leader's; a `CHANGELOG.md` line.

## Risks

| Risk                                                                                                                                                 | What the plan does                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec 108 is being built now and changes the same recorder files                                                                                      | 109 is built after 108 has landed on `dev`; its edits to the shared files are additions of a few lines each. If 108 is not on `dev` when the build starts, the build waits                                   |
| AC-009 says the badge goes on pause "as today", but today a pause tells nobody and the badge stays                                                   | T-002 adds an endpoint that sets the call's `recording` flag off on pause and on again on resume; T-003 uses it. Say so at approval if the badge was meant to stay during a pause                            |
| A recording resumes but the call is not told, so voices are recorded with no badge                                                                   | Resume asks the server first and only then resumes the recorder; if the server does not answer the recording stays paused and the leader is told                                                             |
| A remote WebRTC track read through Web Audio can be silent in Chromium                                                                               | The engine attaches each remote track to a hidden audio element already; the journey measures each person's own frequency band in the finished asset, so a silent remote track fails it                      |
| Chromium's noise suppression may flatten a steady test tone                                                                                          | The test tones are pulsed and warble inside their band. If a band still does not survive the call's audio processing, the builder widens the bands; the assertion stays "this person's band, at these times" |
| Most people join a call without a pre-join step, so a sentence only there would miss them                                                            | The in-call notice is shown to anyone who arrives in a recorded call, as well as when a recording starts; the pre-join step also has the sentence                                                            |
| The notice returns after every resume, which may be more than the owner wants                                                                        | Chosen as the careful reading of AC-004: someone who joined during a pause has not been told. Cheap to change to "once per call"; say so at approval                                                         |
| The owner entering their own recorded room from a second browser joins with their remembered microphone choice, which may be on                      | Left as is: it is the owner's own voice and their own recording. Everyone else enters with the microphone off (D6), now held by a test                                                                       |
| A pause longer than the server's stale window (2 minutes today, 12 after spec 108) lets the server finish the recording, because nothing is uploaded | Exists today and is not changed here; reported to the owner as a follow-up for a spec of its own                                                                                                             |
| Dropping `num_speakers` changes what Sofer.ai returns for one-speaker recordings too                                                                 | The field is a hint; without it the service decides. If Sofer.ai's API requires the field, the builder stops and reports instead of guessing a number                                                        |
| The Hebrew sentences are proposed by the planner                                                                                                     | They are quoted in this plan (T-004) for the owner to correct at approval                                                                                                                                    |
| Whether the privacy policy or terms need a line about recorded voices                                                                                | Not decided by this build: a step for a person in `docs/runbooks/setup-checklist.md`, to be done before promotion to main                                                                                    |

## Test strategy

| Criterion | Test that proves it, and why it fails today                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `recorder.test.ts`: with a guest and a third person in the fake call the mixer is given all three tracks, then two when one leaves, then three when another joins. Fails today: the mixer is given only `mic`. Journey: Dana's, Avi's and Ruth's bands are in the asset's audio. Fails today: only Dana's band is there                                                                                                                                       |
| AC-002    | `recorder.test.ts`: when the call's track list drops a muted person's track the mixer is re-fed without it, and with it again on unmute. Fails today: the mixer never holds a guest's track. Journey: Avi's band is present, at the floor while he is muted, and present again; it fails today at "present"                                                                                                                                                   |
| AC-003    | `recorder.test.ts`, one test: while the mixer holds the guest's audio track the compositor draws only the leader's tile. Fails today at the first assertion: the mixer does not hold the guest's track                                                                                                                                                                                                                                                        |
| AC-004    | `RecordingNotice.test.tsx`: when the fake call's `recording` turns on, a participant sees the exact sentence in an assertive live region, in Hebrew with a Hebrew host, still there after time passes, gone after "Got it". Fails today: the module does not exist, and the test loads it through `import.meta.glob` so the first assertion fails                                                                                                             |
| AC-005    | `RecordingBadge.test.tsx`: the pre-join notice is the exact sentence, the microphone toggle is not pressed, and it is disabled until the status answers. Fails today: the text is "This call is being recorded". `RecordingNotice.test.tsx`: joining a call already recorded shows the notice with the microphone off. Fails today: no notice                                                                                                                 |
| AC-006    | `RecordingBadge.test.tsx`: the badge's `aria-label` and `title` are "Recording: voices in this call are being recorded", and the Hebrew. Fails today: the badge has neither                                                                                                                                                                                                                                                                                   |
| AC-007    | Journey: in the public asset, Ruth's band begins within 1.5 s of the reader's move in the state track, and a signed-out visitor's player plays it. Fails today: Ruth's band is not in the asset                                                                                                                                                                                                                                                               |
| AC-008    | `api.transcripts.int.test.ts`: the request the fake Sofer.ai receives carries the asset's audio and no `num_speakers`. Fails today: it carries `num_speakers: 1`                                                                                                                                                                                                                                                                                              |
| AC-009    | `api.recordings.int.test.ts`: `PUT …/paused` by the recorder sets the fake LiveKit room's metadata to not recording, and back; another member gets 404. Fails today: the route answers 404 for the recorder. `recorder.test.ts`: `pause()` empties the mixer, `resume()` waits for the server. Fails today: the mixer keeps its tracks. Journey: what Ruth said during the pause is nowhere in the asset, and the badge is gone for Avi and Ruth while paused |
| AC-010    | `decision-record.test.ts`: `docs/decisions/0016-record-everyones-voice.md` exists with a decider and a date, and the D1 row of `docs/plans/shiur.md` names 0016. Fails today: `expect(existsSync(record)).toBe(true)` is false                                                                                                                                                                                                                                |
