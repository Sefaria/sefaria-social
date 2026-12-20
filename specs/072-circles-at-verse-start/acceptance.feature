Feature: Each person's circle sits at the start of the verse they are reading, with their initials and colour

  Background:
    Given Akiva Berger, Rivka Levi and Dan Mor are members of the room "Bereshit study"
    And Akiva Berger is in the room's reader on Genesis 12

  @AC-001
  Scenario: The pinned contract is SurfaceHost 1.4
    When the host contract is re-pinned from the reader
    Then a decoration layer's slot may be "inline-start" or "inline-end"
    And reader.segments has an optional slots list
    And the source commit and the file hashes are recorded and factory doctor passes

  @AC-002
  Scenario: Circles are at the start of the verse when the reader offers that slot
    Given the reader offers the "inline-start" slot
    When Rivka Levi's place becomes "Genesis 12:3"
    Then Rivka Levi's circle is in the "inline-start" slot of Genesis 12:3

  @AC-002
  Scenario: An older reader keeps the small circles after the verse
    Given the reader offers reader.segments without a slots list
    When Rivka Levi's place becomes "Genesis 12:3"
    Then Rivka Levi's circle is in the "inline-end" slot of Genesis 12:3 and is 16px across

  @AC-003
  Scenario: A circle carries the person's initials and colour
    Given the reader offers the "inline-start" slot
    When Rivka Levi's place becomes "Genesis 12:3"
    Then her circle reads "RL", is 24px across and round
    And its colour is the colour of Rivka Levi's avatar

  @AC-003
  Scenario Outline: Initials for other names
    Then the initials of "<name>" are "<initials>"

    Examples:
      | name          | initials |
      | Akiva Berger  | AB       |
      | Akiva         | A        |
      | עקיבא ברגר    | עב       |
      |               | ?        |

  @AC-004
  Scenario: Several people on one verse stack down the margin
    Given the reader offers the "inline-start" slot
    When four members' places are "Genesis 12:4"
    Then two circles and "+2" are stacked beside Genesis 12:4, the first on the verse's first line

  @AC-004
  Scenario: Followers are a count on the corner of the person they follow
    Given Dan Mor follows Rivka Levi
    When Rivka Levi's place becomes "Genesis 12:3"
    Then Rivka Levi's circle shows "+1" and still reads "RL"
    And Dan Mor has no circle

  @AC-005
  Scenario: Away is hollow and the leader has a second ring
    Given Rivka Levi leads the room and Dan Mor is away
    Then Rivka Levi's circle has the lead ring and Dan Mor's circle is hollow
    And each circle's name says so in words

  @AC-006
  Scenario: A circle glides to the next verse
    Given Rivka Levi's circle is beside Genesis 12:3
    When Rivka Levi's place becomes "Genesis 12:5"
    Then her circle starts where it was and ends beside Genesis 12:5 in one motion

  @AC-006
  Scenario: Reduced motion
    Given Akiva Berger prefers reduced motion
    When Rivka Levi's place becomes "Genesis 12:5"
    Then her circle is beside Genesis 12:5 at once, with no motion

  @AC-007
  Scenario: The fake host offers both slots
    When a test builds the fake host
    Then reader.segments.slots lists "inline-end" and "inline-start"
    And a Hebrew fake verse has its "inline-start" slot on the right and an English one on the left
    And a test can build a 1.3 host that offers only "inline-end"
