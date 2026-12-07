Feature: A live room stays inside Social, its text beside Social's page, until the person leaves

  Background:
    Given Rachel is a member of room R "Daf Yomi" and Ben follows her there

  @AC-001
  Scenario: AC-001 leaving takes the context off first
    Given Rachel entered from the lobby
    When she presses Leave
    Then the reader is first replaced by its own address without ctx, and then by the room's page
    And she is out of the room's context

  @AC-002
  Scenario: AC-002 Return to room
    When Rachel, in the room, opens the feed in Social's column
    Then a "Return to room" link to /social/r/R shows at the top
    And on the room's page it does not

  @AC-003
  Scenario: AC-003 the lobby while in the room
    When Rachel, in the room, opens the room's page
    Then it says "You're in this room" where Enter the room was

  @AC-004
  Scenario: AC-004 opening beside the text from Social in a room
    When Ben, in the room and following, presses "Open beside the text" on an asset
    Then it opens through the host's openBeside, not as a page load
    And Ben stops following Rachel

  @AC-005
  Scenario: AC-005 opening beside the text outside a room
    When Rachel, not in a room, presses "Open beside the text"
    Then it opens through the host's openBeside, not as a page load
