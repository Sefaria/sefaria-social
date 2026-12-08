Feature: In a room you see where each person is reading, and can go there

  Background:
    Given Reader A and Reader B are members of the room "Bereshit study"
    And both have the room joined in the reader

  @AC-001
  Scenario: A settled place is sent once
    Given Reader B is not following anyone
    When Reader B scrolls from Genesis 11:1 through Genesis 12:1 and stops with Genesis 12:3 on the reading line
    Then within 1 second the room holds Reader B's place as "Genesis 12:3"
    And Reader B's client sent one place message for that scroll

  @AC-002
  Scenario: A private page sends no place
    Given Reader B's place is "Genesis 12:3"
    When Reader B opens the search page and searches for "Babel"
    Then Reader B's place is none
    And no message from Reader B carries a URL or the word "Babel"

  @AC-002
  Scenario: A follower sends no place of their own
    When Reader B follows Reader A
    Then Reader B's place is none

  @AC-003
  Scenario: Only the change is sent, and only when it changed
    Given Reader B's place is "Genesis 12:3"
    When Reader B's place becomes "Genesis 12:7"
    Then Reader A receives a moved message for Reader B with the place "Genesis 12:7"
    When Reader B's client sends the place "Genesis 12:7" again
    Then the room sends nothing

  @AC-003
  Scenario: A reconnecting member gets everyone's place
    Given Reader B's place is "Genesis 12:7"
    When Reader A's connection drops and comes back
    Then the participant list Reader A receives gives Reader B's place as "Genesis 12:7"

  @AC-004
  Scenario: A bad place is dropped and the last good one kept
    Given Reader B's place is "Genesis 12:7"
    When Reader B's client sends a place of 201 characters
    Then the room still holds Reader B's place as "Genesis 12:7"
    And the message counts against Reader B's presence rate limit

  @AC-004
  Scenario: A status without a place keeps the place
    Given Reader B's place is "Genesis 12:7"
    When Reader B's client sends a status without a place, marking Reader B away
    Then the room still holds Reader B's place as "Genesis 12:7"

  @AC-005
  Scenario: A malformed message from the room is ignored
    Given Reader A's list shows Reader B at "Genesis 12:7"
    When Reader A's client receives a moved message whose place is a number
    Then Reader A's list still shows Reader B at "Genesis 12:7"
    And one room_message_invalid error is reported

  @AC-006
  Scenario: The list shows each person's place
    Given Reader B's place is "Genesis 12:3"
    And Reader C is following Reader A
    When Reader A opens the room window
    Then Reader B's entry says "Genesis 12:3"
    And Reader C's entry says "Following Reader A"

  @AC-007
  Scenario: Going to someone's place does not follow them
    Given Reader A is following Reader C
    And Reader B's place is "Genesis 12:3"
    When Reader A activates "Genesis 12:3" in Reader B's entry
    Then Reader A's reader shows Genesis 12:3
    And Reader A is following no one
    And Reader B's Follow button is not pressed

  @AC-008
  Scenario: Leaving removes the place
    Given Reader B's place is "Genesis 12:3"
    When Reader B leaves the room
    Then Reader A's list has no entry and no place for Reader B
