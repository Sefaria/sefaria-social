Feature: A recorded session keeps everyone's voice, not only the leader's

  Background:
    Given Dana owns a room and is in its call with Avi and Ruth
    And everyone's microphone is on

  @AC-001
  Scenario: AC-001 every voice is in the recording
    When Dana records while Dana, Avi and Ruth each speak in turn
    And Dana finishes the recording
    Then the recording's audio has Dana's, Avi's and Ruth's speech

  @AC-001
  Scenario: AC-001 someone who joins mid-recording is recorded from then on
    Given Dana is recording
    When Eli joins the call, turns his microphone on and speaks
    Then the recording's audio has Eli's speech from that moment

  @AC-002
  Scenario: AC-002 a muted participant is not recorded
    Given Dana is recording
    When Avi mutes his microphone and speaks
    Then the recording's audio has nothing from Avi while he is muted

  @AC-003
  Scenario: AC-003 video is still the leader's camera only
    Given Avi's camera is on
    When Dana records with her camera on
    Then the recording's video shows Dana's camera and never Avi's

  @AC-004
  Scenario: AC-004 people already in the call are told when recording starts
    When Dana presses Record
    Then Avi and Ruth each see "This session is being recorded. Your voice is recorded while your microphone is on."
    And the notice stays until each dismisses it
    And it is announced by a screen reader

  @AC-005
  Scenario: AC-005 someone joining a recorded call is told before they can speak
    Given Dana is recording
    When Eli opens the pre-join step
    Then he reads "This session is being recorded. Your voice is recorded while your microphone is on."
    And his microphone is off until he turns it on

  @AC-006
  Scenario: AC-006 the badge says voices are recorded
    Given Dana is recording
    When Avi moves to the Recording badge
    Then its name says that voices are being recorded

  @AC-007
  Scenario: AC-007 a replay plays every voice
    Given Dana recorded a session in which Avi asked a question
    When someone with the link replays it
    Then Avi's question is heard at the moment the reader shows where he asked it

  @AC-008
  Scenario: AC-008 the transcript has everyone's words
    Given Dana recorded a session in which Avi asked a question
    When the recording is transcribed
    Then the transcript contains Avi's question

  @AC-009
  Scenario: AC-009 pausing stops recording every voice
    Given Dana is recording
    When Dana pauses the recording and Avi speaks
    Then the recording has nothing of what Avi said while it was paused
    And the Recording badge is gone for everyone

  @AC-010
  Scenario: AC-010 the reversal of D1 is on record
    When this spec's build lands
    Then docs/decisions holds a record of the decision, naming who decided it and when
    And docs/plans/shiur.md D1 points to that record
