Feature: The faces stay in view over an enlarged shared screen, and can be tucked away

  Background:
    Given Dana, Avi and Ruth are in a room's call with cameras on
    And Dana shares her screen
    And Avi has enlarged Dana's screen

  @AC-001
  Scenario: AC-001 the faces float over the enlarged share
    When Avi looks at the dialog
    Then a panel at the top inline-end corner shows Avi's, Dana's and Ruth's camera tiles with their names
    And Ruth's tile shows the speaking ring while she speaks

  @AC-002
  Scenario: AC-002 the faces stay in fullscreen
    When Avi presses "Full screen"
    Then the faces panel is still shown over the share

  @AC-003
  Scenario: AC-003 at most four faces, and never the share's own tile
    Given Eli, Noa and Tal have also joined the call
    When Avi looks at the dialog
    Then the panel shows four faces and "+2"
    And the panel has no tile of Dana's screen

  @AC-004
  Scenario: AC-004 the faces can be hidden and brought back
    When Avi presses "Hide faces"
    Then the panel collapses to a pill of avatars with a "Show faces" button
    When Avi presses "Show faces"
    Then the panel shows the camera tiles again

  @AC-004
  Scenario: AC-004 the choice is remembered for the call
    Given Avi pressed "Hide faces"
    When Avi closes the dialog and enlarges Dana's screen again
    Then the faces are still collapsed to the pill

  @AC-005
  Scenario: AC-005 the panel can be moved to another corner
    When Avi drags the panel by its handle towards the bottom inline-start corner and releases
    Then the panel snaps to that corner of the dialog

  @AC-005
  Scenario: AC-005 the panel moves from the keyboard
    When Avi focuses the panel's handle and opens its menu
    Then it offers the four corners

  @AC-006
  Scenario: AC-006 hidden faces cost no video
    When Avi presses "Hide faces"
    Then Avi receives no camera video for the faces in the pill

  @AC-007
  Scenario: AC-007 the call window comes back as it was
    Given Avi's call window was at the medium size in the bottom inline-end corner before enlarging
    When Avi moves the panel and then presses "Back to the call"
    Then the call window is at the medium size in the bottom inline-end corner

  @AC-008
  Scenario: AC-008 the panel is reachable by keyboard and named in Hebrew
    Given Avi's interface language is Hebrew
    When Avi tabs through the dialog
    Then focus reaches the panel's handle and its Hide faces button, each named in Hebrew
    And the panel sits at the dialog's top inline-end corner, which is the left
