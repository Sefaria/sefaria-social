---
id: "090"
title: Rooms visual identity across Social
features: [FEED-190]
status: proposed
owner: "@Sefaria/sefaria-social-owners"
surfaces: [feed, post, profile, rooms, settings]
risk: normal
contract_impact: none
---

## Problem

Replace the Daylight preview with Ellie Ohiso’s December Rooms artwork and launch palette. Keep the original mark exports and launch templates available in the design directory. Leave reader styles, routes and behavior intact.

## Acceptance criteria

- AC-001 WHEN Social renders in light or dark mode THE SYSTEM SHALL map the reader tokens within Social to Parchment or Night and use the interface sans for controls.
- AC-002 WHEN the navigation renders THE SYSTEM SHALL show only Sefaria Rooms branding, default to Night and remember a local Parchment selection.

## Out of scope

Automated inference, network calls to agents, sending invitations and reader changes.

## Notes for the planner

Use reader tokens, logical spacing and keyboard-accessible native controls in English and Hebrew. Reuse the existing Social shell.
