Feature: Anyone in a call can enlarge a shared screen to fill the window or the whole screen

  Background:
    Given Dana and Avi are in a room's call
    And Dana shares her screen

  @AC-001
  Scenario: AC-001 a screen tile offers Enlarge to a viewer
    When Avi looks at the call window
    Then Dana's screen tile has a button named "Enlarge Dana's screen"

  @AC-001
  Scenario: AC-001 the sharer can enlarge their own share
    When Dana looks at the call window
    Then her own screen tile has an Enlarge button

  @AC-002
  Scenario: AC-002 Enlarge fills the window with the share and keeps the call controls
    When Avi presses Enlarge on Dana's screen tile
    Then a modal dialog fills the browser window, over Social and the reader
    And it shows Dana's screen whole, as large as fits, with its aspect kept
    And it shows "Dana's screen", a "Back to the call" button and the microphone, camera, screen share and Leave call controls
    And focus is inside the dialog

  @AC-003
  Scenario: AC-003 full screen and back
    Given Avi has Dana's screen enlarged in a browser that allows fullscreen
    When he presses "Full screen"
    Then the dialog's content is in the browser's fullscreen mode and the button reads "Exit full screen"
    When he presses "Exit full screen"
    Then the browser leaves fullscreen and the dialog is still open

  @AC-003
  Scenario: AC-003 the browser's Escape leaves fullscreen only
    Given Avi has Dana's screen enlarged and in fullscreen
    When the browser leaves fullscreen on Escape
    Then the dialog is still open and the button reads "Full screen"

  @AC-004
  Scenario: AC-004 no Full screen button where the browser has no fullscreen
    Given Avi's browser does not allow fullscreen
    When he presses Enlarge on Dana's screen tile
    Then the dialog opens with no "Full screen" button
    And "Back to the call" and the call controls work

  @AC-005
  Scenario: AC-005 Escape returns to the small tile
    Given Avi has Dana's screen enlarged, not in fullscreen
    When he presses Escape
    Then the dialog closes
    And focus is on the Enlarge button of Dana's screen tile
    And Dana's screen is a tile in the call window as before

  @AC-005
  Scenario: AC-005 Back to the call does the same
    Given Avi has Dana's screen enlarged, not in fullscreen
    When he presses "Back to the call"
    Then the dialog closes and focus is on the Enlarge button of Dana's screen tile

  @AC-006
  Scenario Outline: AC-006 the dialog closes when the share ends
    Given Avi has Dana's screen enlarged and in fullscreen
    When <ending>
    Then the browser leaves fullscreen and the dialog closes
    And a polite live region says that Dana stopped sharing her screen

    Examples:
      | ending                              |
      | Dana stops sharing                  |
      | Dana leaves the call                |
      | the owner removes Dana from the call |

  @AC-007
  Scenario: AC-007 the share keeps playing when the call window is folded
    Given Avi has Dana's screen enlarged
    When the call window is collapsed to the pill
    Then Avi still receives Dana's screen video for the dialog

  @AC-008
  Scenario: AC-008 closing the dialog over a pill stops the video
    Given the call window is collapsed to the pill and Avi has Dana's screen enlarged
    When he closes the dialog
    Then Avi receives video for no one

  @AC-009
  Scenario: AC-009 a new share stays a tile until a viewer enlarges it
    Given Avi and Noa are in the call and no dialog is open
    When Dana starts sharing her screen
    Then Avi and Noa each see it as a tile and no dialog opens
    When Avi presses Enlarge
    Then Noa still sees the tile and no dialog

  @AC-010
  Scenario: AC-010 Hebrew interface
    Given Avi's interface is in Hebrew
    When he enlarges Dana's screen
    Then the Enlarge, Back to the call and Full screen controls are named in Hebrew
    And the dialog lays out right to left
