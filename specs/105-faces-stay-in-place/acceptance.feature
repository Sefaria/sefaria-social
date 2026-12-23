Feature: Faces in the call window stay in place when someone starts speaking

  Background:
    Given Dana joined a room's call first, then Avi, then Ruth, then Eli
    And Ruth's call window is at the medium size

  @AC-001
  Scenario: AC-001 own tile first, then the others in join order
    When Ruth looks at the call window
    Then the tiles read Ruth, Dana, Avi, Eli

  @AC-002
  Scenario: AC-002 a speaker's tile does not move
    When Eli starts speaking
    Then the tiles still read Ruth, Dana, Avi, Eli
    And Eli's tile shows the speaking ring

  @AC-002
  Scenario: AC-002 the order holds as speakers change
    When Avi speaks, then Eli, then Dana
    Then the tiles read Ruth, Dana, Avi, Eli the whole time

  @AC-003
  Scenario: AC-003 a newcomer goes last
    When Noa joins the call
    Then the tiles read Ruth, Dana, Avi, Eli and "+1"

  @AC-003
  Scenario: AC-003 someone leaving closes the gap
    When Avi leaves the call
    Then the tiles read Ruth, Dana, Eli

  @AC-004
  Scenario: AC-004 rejoining counts as arriving
    When Dana leaves the call and joins it again
    Then the tiles read Ruth, Avi, Eli, Dana

  @AC-005
  Scenario: AC-005 a speaker beyond the window's limit stays counted
    Given Noa joined after Eli
    When Noa starts speaking
    Then the tiles read Ruth, Dana, Avi, Eli and "+1"

  @AC-006
  Scenario: AC-006 the pill keeps the same order
    When Ruth collapses the call window to the pill
    And Eli starts speaking
    Then the pill's avatars read Ruth, Dana, Avi, Eli

  @AC-007
  Scenario: AC-007 everyone agrees on the order of the others
    When Avi looks at the call window
    Then the tiles read Avi, Dana, Ruth, Eli
