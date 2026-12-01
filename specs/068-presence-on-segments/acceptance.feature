Feature: In a room's reader, a small circle beside a verse shows who is reading there

  Background:
    Given Reader A, Reader B and Reader C are members of the room "Bereshit study"
    And Reader A is in the room's reader on Genesis 11 and 12

  @AC-001
  Scenario: The pinned contract is SurfaceHost 1.3
    When the host contract is re-pinned from the reader
    Then the pinned contract has an optional reader.segments with layer, set and dispose
    And the source commit and the file hashes are recorded and factory doctor passes

  @AC-002
  Scenario: A circle appears beside the verse another member is reading, and moves with them
    When Reader B's place becomes "Genesis 12:3"
    Then a circle for Reader B is beside Genesis 12:3 in Reader A's reader within 1 second
    When Reader B's place becomes "Genesis 12:7"
    Then the circle is beside Genesis 12:7 and no longer beside Genesis 12:3

  @AC-002
  Scenario: The circle goes when the place goes
    Given a circle for Reader B is beside Genesis 12:3
    When Reader B opens the search page
    Then no circle for Reader B is shown

  @AC-003
  Scenario: Followers fold into whom they follow
    Given Reader B's place is "Genesis 12:3"
    When Reader C follows Reader B
    Then Reader C has no circle
    And Reader B's circle shows "+1"

  @AC-003
  Scenario: At most three circles on one verse
    Given five members other than Reader A are reading Genesis 12:3 on their own
    Then Genesis 12:3 shows three circles and "+2"

  @AC-003
  Scenario: The viewer never sees their own circle
    Given Reader A's own place is "Genesis 11:4"
    Then no circle is beside Genesis 11:4

  @AC-004
  Scenario: A circle is a named button
    Given Reader B's place is "Genesis 12:3" and Reader C follows Reader B
    Then Reader B's circle is a button named "Reader B, reading Genesis 12:3, 1 following"
    When Reader B's tab is hidden
    Then Reader B's circle is drawn hollow and its name says Reader B is away

  @AC-005
  Scenario: A circle opens a popover with Follow, and moves nothing until Follow
    Given Reader B's place is "Genesis 12:3"
    When Reader A activates Reader B's circle
    Then a popover shows "Reader B", "Genesis 12:3" and a Follow button
    And Reader A's reader has not moved
    When Reader A presses Escape
    Then the popover is closed and focus is on Reader B's circle
    When Reader A activates Reader B's circle and presses Follow
    Then Reader A follows Reader B

  @AC-006
  Scenario: An older reader gets no circles and no errors
    Given the host is SurfaceHost 1.2
    When Reader B's place becomes "Genesis 12:3"
    Then no circle is drawn and nothing is reported

  @AC-006
  Scenario: Leaving the room takes every circle away
    Given a circle for Reader B is beside Genesis 12:3
    When Reader A leaves the room
    Then no circle is shown in Reader A's reader

  @AC-007
  Scenario: The fake host decorates its segments like the reader
    Given a fake host with segments for Genesis 12:3 and Genesis 12:4
    When a layer's set is "Genesis 12:3"
    Then only Genesis 12:3's slot holds an element of that layer
    When the segment for Genesis 12:3 is removed
    Then the layer's cleanup for it has run

  @AC-008
  Scenario: Social never reads the reader's markup
    Given a file under app/src that queries "[data-ref]"
    When the architecture tests run
    Then they fail naming that file
