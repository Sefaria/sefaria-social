---
id: "115"
title: Being in a room and being in its call are one step, run from the room's side window
status: proposed
features: [SESS-087, SESS-088, SESS-089]
owner: "@Sefaria/sefaria-social-owners"
story: 50147
surfaces: [session, call]
risk: normal
contract_impact: none
---

## Problem

On 29 December 2026 Akiva and Zohar were both in a room, but Akiva was not in its video and did not notice at first. One press
on Start, Join or Enter already takes a person into the room and its call (spec 049), but other ways in take them into the room
alone, and its side window then offers "Join call" as a second step. Being in the room and being in its call should not be two
separate steps, and the side window should be enough to run the call.

## Acceptance criteria

- AC-001 WHEN this is built THE SYSTEM SHALL have the case of 29 December reproduced and written down in the pull request: each
  way into a room that leaves the person outside its call, with a test that shows it on the code as it was
- AC-002 WHEN a person comes into a room where its side window shows, by any way in (a live card, Enlarge, the room's reader
  address, Back or Forward, signing in there) and the server offers calls THE SYSTEM SHALL join them to the room's call without
  another press; the owner of a room they started as a broadcast, or are broadcasting from, is not joined to the room's call,
  since a broadcast has its own (spec 043)
- AC-003 WHEN a person is joined to a call by coming into its room THE SYSTEM SHALL start the room's owner with their last
  microphone and camera choice and everyone else with both off, and SHALL never turn on a microphone or camera by surprise: a
  person who came by an address alone, with no press and no call to go back to, starts with both off, the owner too
- AC-004 WHILE a person who left the call on purpose stays in the room THE SYSTEM SHALL not put them back into it, also after a
  reload; Join call stays for them, with its device step; WHEN they leave the room and come into it again THE SYSTEM SHALL join
  them as in AC-002
- AC-005 WHILE a person is already in the call, or joining it, in this tab or in another tab of this browser THE SYSTEM SHALL not
  join them a second time by itself; WHEN they join the same call somewhere else THE SYSTEM SHALL end it here, say so, and not
  fight for it
- AC-006 WHILE the server does not offer calls THE SYSTEM SHALL take people into the room as before, with nothing about a call
- AC-007 WHEN a person who was in the call reloads the page in the room THE SYSTEM SHALL join them again by itself, unless they
  had left the call: the room's owner with the microphone and camera as they were, everyone else with both off
- AC-008 (Akiva's addition of 30 December 2026: "right now, in order to join the call, you need to join the video separately from
  joining the room. I want all of that to happen at once. You can join the room from the side window instantly, and join video
  as well. And sort of control everything from that window.") WHILE a person is in the room's call THE SYSTEM SHALL let them
  turn their own microphone and camera on and off and leave the call from the room's side window, with the call's own controls,
  without opening another page or step
- AC-009 WHEN the end-to-end tests run THE SYSTEM SHALL have a browser journey that comes into a room without pressing Join
  call, is in its call, uses the side window's controls, leaves the call, and is not put back by a reload

## Out of scope

- Changing the device step for someone who left a call and comes back.
- Sharing sound from an asset or from a shared screen.
- A redesign of the side window or of the call window; screen sharing, devices and recording stay where they are.

## Notes for the planner

- Changes 034/AC-010 (a reload "SHALL NOT join the call … by itself") and 034/AC-003, and adds to 049: Akiva took the story's
  assumption that a reload reconnects. Each of those specs changes in a commit of its own.
- The three ways in found by reading and to be reproduced: a live card in the feed (`FeedCard.tsx`), the mini view's Enlarge
  (`FollowBar.tsx`), and an address with the room's ctx, by reload, link, Back or Forward (`controller.ts` `onContext`).

Chosen without asking:

- The owner who arrives by an address alone starts with both off. The story says "the owner starts with their last choice" and
  Akiva says "never by surprise"; anyone can send an address, so an address alone never opens a microphone.
- Enter in the room's lobby is a press of its own, like Join call: it takes someone who had left the call back into it, as
  today.
- "Leaves the room" means out of its reader context with no mini view left, or Leave.
- Someone the owner removed from the call, or whose call moved to another tab or device, counts as having left it.
- Coming into a room never ends another room's call, a broadcast or a replay by itself; Join call, which asks first, stays.
- When another tab of this browser is in the call, the new tab stays out of it and offers Join call.
- LiveKit lets one connection per person into a call. Until now the older one reconnected and pushed the newer one out again,
  in turns; it now ends with "You joined this call in another window or device." and Rejoin.
- The side window shows Microphone, Camera and Leave call. Folded to its pill it shows none of them, as today.
- The mini view keeps its two buttons; its Enlarge now joins the call too.
