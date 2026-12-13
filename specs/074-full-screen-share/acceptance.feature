Feature: Anyone in a call can enlarge a shared screen to fill the window or the whole screen

  @AC-001
  Scenario: AC-001 a screen tile offers Enlarge to everyone, the sharer included
    Given Dana shares her screen in a room's call that Avi is in
    When Avi and Dana each look at the call window
    Then each sees Dana's screen tile with an "Enlarge Dana's screen" button

  @AC-002
  Scenario: AC-002 Enlarge fills the window with the share and keeps the call controls
    Given Avi sees Dana's screen tile
    When he presses Enlarge
    Then a modal dialog fills the window with Dana's screen, its name, Back to the call, Full screen and the call's controls

  @AC-003
  Scenario: AC-003 Full screen and back
    Given the enlarged share is open
    When Avi presses Full screen and then Exit full screen
    Then the browser enters and leaves fullscreen and the dialog stays open

  @AC-004
  Scenario: AC-004 Escape returns to the small tile
    Given the enlarged share is open, not in fullscreen
    When Avi presses Escape
    Then the dialog closes, focus is on the Enlarge button again and the share is its tile in the call window

  @AC-005
  Scenario: AC-005 the dialog closes when sharing stops
    Given Avi has Dana's screen enlarged
    When Dana stops sharing
    Then Avi's dialog closes and he hears that the share ended

  @AC-006
  Scenario: AC-006 the share keeps playing when the call window is folded
    Given Avi has Dana's screen enlarged
    When the call window is collapsed to the pill
    Then Dana's video is still received for the dialog

  @AC-007
  Scenario: AC-007 Hebrew interface
    Given the interface is in Hebrew
    When Avi enlarges Dana's screen
    Then every new control is labelled in Hebrew and the dialog lays out right to left
