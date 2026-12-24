---
id: "109"
title: A recorded session keeps everyone's voice, not only the leader's
status: proposed
features: [SHIUR-016]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [recording, call, room-lobby, shiur]
risk: high
contract_impact: none
---

## Problem

When Akiva replayed the session he recorded with Zohar on 2026-12-22, only his own voice was there: Zohar's half of the
conversation was missing. That is how recording was decided on 2026-11-25 (docs/plans/shiur.md D1, built by spec 051): a
recording is the leader's shiur, and no other participant's audio or video is kept. For a chavruta or a shiur with questions,
half a conversation is not worth replaying, and its transcript reads as one person answering nobody. Zohar asked for
recording to keep everyone by default. This spec reverses D1 for audio. Other people's voices are personal data, so
everyone in the call must know, before they speak, that their voice is being kept.

## Acceptance criteria

- AC-001 WHILE the leader records a session with other people in its call THE SYSTEM SHALL record one audio track that mixes
  the leader's microphone with every other participant's microphone as it is heard in the call, adding and removing voices
  as people join, leave, unmute and mute
- AC-002 WHILE a participant's microphone is muted THE SYSTEM SHALL record nothing from that participant
- AC-003 WHILE the leader records THE SYSTEM SHALL keep recording video as today: the leader's own camera only, and no other
  participant's camera or screen
- AC-004 WHEN a recording starts while other participants are in the call THE SYSTEM SHALL tell each of them, in a notice that
  stays until dismissed and is announced in an assertive live region, "This session is being recorded. Your voice is recorded
  while your microphone is on.", in the interface language
- AC-005 WHEN someone joins a call that is being recorded THE SYSTEM SHALL show the same sentence on the pre-join step, before
  they can turn their microphone on, and SHALL keep their microphone off until they turn it on themself
- AC-006 WHILE a recording is running THE SYSTEM SHALL show every participant the Recording badge (spec 041 AC-006), and its
  accessible name and tooltip SHALL say that voices are being recorded
- AC-007 WHEN the recording is replayed, by the leader or by anyone with its link THE SYSTEM SHALL play every recorded voice in
  step with the reader, as the leader's voice is today
- AC-008 WHEN the recording is transcribed (spec 054) THE SYSTEM SHALL transcribe the mixed audio, so every participant's words
  appear in the transcript
- AC-009 WHEN the leader pauses or stops recording (D5) THE SYSTEM SHALL record no participant's voice from that moment, and
  the badge and notices SHALL go, as today
- AC-010 THE SYSTEM SHALL record the reversal of D1 as a decision record in `docs/decisions/` naming who decided it and when,
  and update docs/plans/shiur.md D1 to point to it

## Out of scope

- A "speaker only" version of a recording, and clips that leave the audience out (Zohar's follow-up). One mixed track cannot
  be un-mixed later. If that version is wanted, say so before this spec is approved: it changes how audio is stored.
- Other participants' cameras and screen shares in the recording (D1 stands for video).
- Naming who said what in the transcript (speaker labels).
- A per-participant refusal ("do not record me") beyond muting, and removing one person's voice from a finished recording.
- Changing who may open a recording (D2: anyone with its link).

## Notes for the planner

- Spec 051 changed the recorder to feed the mixer `CallMedia.localAudioTrack()` only
  (`app/src/features/recording/recording-controller.ts`, about line 186). Spec 041's original mixing used
  `CallMedia.audioTracks()`, which still exists in `livekit-engine.ts` (subscribed remote audio plus the local microphone),
  and `mixer.ts` still adds and removes tracks by id. AC-001 is mostly going back to `audioTracks()` and calling `setTracks`
  on every media change.
- This supersedes spec 051 AC-001 (and its test). AC-002 of 051 (video) stands. SHIUR-002's atlas entry gets a `changed` line.
- A remote WebRTC audio track read through Web Audio can come out silent in Chromium unless the track is also attached to a
  media element. The engine already attaches each remote track to a hidden audio element, so check the mix has real samples
  in the e2e (spec 079's `webkitAudioDecodedByteCount` check is not enough: it only proves audio exists, not whose).
- Muting: a muted LiveKit microphone publication sends silence or nothing, so AC-002 should hold by construction. Test it.
- Consent is the reason this is `risk: high`. The notice (AC-004) and the pre-join sentence (AC-005) are the product's whole
  notice to participants: do not shorten them to an icon. Hebrew strings are needed for each. Whether Sefaria's privacy
  policy or terms need a line about recorded sessions is a question for a person: add it to
  `docs/runbooks/setup-checklist.md`.
- AC-010: the decision is the owner's. Their approval of this spec is the decision. The task writes the record
  (`docs/decisions/NNNN-record-everyones-voice.md`, format in `0000-record-format.md`) with the approver as decider.
  Decision record 0011 is the one being partly reversed.
