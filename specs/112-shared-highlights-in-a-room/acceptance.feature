Feature: In a room, the words one learner selects are highlighted for everyone

  Background:
    Given Dana and Avi are in a room's reader on Genesis 12
    And the reader offers selection reporting and range marks
    And both read the same Hebrew version

  @AC-001
  Scenario: AC-001 the pinned contract carries the two new members
    When the pinned host contract is checked
    Then it offers a member that reports the viewer's selection and a member that marks ranges inside segments
    And the reader commit and hashes are recorded

  @AC-002
  Scenario: AC-002 a selection is sent as positions, not text
    When Dana selects three words in Genesis 12:3 and holds still for 300 ms
    Then the room receives Dana's selection as the ref, a language and a start and end position
    And the message does not contain the selected words

  @AC-003
  Scenario: AC-003 the other member sees the same words highlighted
    When Dana selects three words in Genesis 12:3
    Then within 1 second Avi sees exactly those three words highlighted in Dana's colour
    And Avi's page has not scrolled and his own selection is unchanged

  @AC-003
  Scenario: AC-003 a copy does not carry the highlight
    Given Dana's highlight shows on Avi's page
    When Avi copies Genesis 12:3
    Then the copied text is the verse's text and nothing else

  @AC-004
  Scenario: AC-004 a different version marks the whole verse
    Given Avi reads Genesis 12 in English only
    When Dana selects three Hebrew words in Genesis 12:3
    Then Avi sees Genesis 12:3 marked lightly in Dana's colour
    And no single words are highlighted on Avi's page

  @AC-005
  Scenario: AC-005 the highlighter's circle sits beside the verse
    When Dana selects three words in Genesis 12:3
    Then Avi sees Dana's circle beside Genesis 12:3 with a highlight mark
    And the circle is named "Dana, highlighting in Genesis 12:3"

  @AC-006
  Scenario: AC-006 clearing the selection removes the highlight
    Given Dana's highlight shows on Avi's page
    When Dana clicks elsewhere in the text
    Then within 1 second Avi sees no highlight from Dana

  @AC-006
  Scenario: AC-006 leaving the room removes the highlight
    Given Dana's highlight shows on Avi's page
    When Dana leaves the room
    Then within 1 second Avi sees no highlight from Dana

  @AC-007
  Scenario: AC-007 a selection outside the text is not sent
    When Dana selects text in the side panel
    Then the room receives no selection from Dana

  @AC-007
  Scenario: AC-007 nothing is sent outside a room
    Given Dana is reading alone, not in a room
    When Dana selects three words in Genesis 12:3
    Then nothing is sent

  @AC-008
  Scenario: AC-008 an oversized selection is dropped
    Given Dana's highlight shows on Avi's page
    When Dana's client sends a selection covering 11 segments
    Then the relay drops it
    And Avi sees no highlight from Dana

  @AC-009
  Scenario: AC-009 an older reader draws no highlights and keeps circles
    Given the reader does not offer selection reporting or range marks
    When Dana selects three words in Genesis 12:3
    Then nothing is sent and nothing is reported
    And Avi still sees Dana's circle beside the verse she is reading

  @AC-010
  Scenario: AC-010 the fake host can make and read selections
    When a test makes a selection on the fake host
    Then the surface is told of it
    And the test can read which ranges the surface marked

  @AC-011
  Scenario: AC-011 a follower sees and shares highlights
    Given Avi follows Dana
    When Dana selects three words in Genesis 12:3
    Then Avi sees those words highlighted
    When Avi selects two words in Genesis 12:4
    Then Dana sees those two words highlighted in Avi's colour
