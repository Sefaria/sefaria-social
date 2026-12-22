Feature: Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round

  Background:
    Given Dana and Avi are in a room's call
    And Dana's camera is on

  @AC-001
  Scenario: AC-001 Dana sees her own tile mirrored
    When Dana looks at the call window
    Then her own camera tile is flipped left to right

  @AC-001
  Scenario: AC-001 the mirror holds in every window size
    When Dana switches the call window between small, medium and large
    Then her own camera tile is flipped left to right in each

  @AC-002
  Scenario: AC-002 the pre-join preview is mirrored
    Given Ruth is on the pre-join step with her camera preview showing
    Then the preview is flipped left to right

  @AC-003
  Scenario: AC-003 Avi sees Dana the right way round
    When Avi looks at the call window
    Then Dana's camera tile is not flipped

  @AC-003
  Scenario: AC-003 Dana sees Avi the right way round
    Given Avi's camera is on
    When Dana looks at the call window
    Then Avi's camera tile is not flipped

  @AC-004
  Scenario: AC-004 a recording has Dana unflipped
    Given Dana is the room's owner
    When Dana records the session and Avi replays it
    Then Dana's camera in the recording is not flipped

  @AC-005
  Scenario: AC-005 a screen share is never flipped
    When Dana shares her screen
    Then her own screen tile is not flipped
    And Avi's view of her screen tile is not flipped

  @AC-006
  Scenario: AC-006 the mirror is the same in Hebrew
    Given Dana's interface language is Hebrew
    When Dana looks at the call window
    Then her own camera tile is flipped left to right, the same as in English
