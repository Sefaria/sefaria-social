Feature: Being in a room and being in its call are one step, run from the room's side window

  @AC-001 @AC-002
  Scenario: A live card takes a person into the room and its call
    Given a server that offers calls
    When a member presses a live room's card in the feed
    Then they are in the room and its call is connected without another press

  @AC-001 @AC-002
  Scenario: Enlarge takes a person back into the room and its call
    Given a member who is in a room but not in its call, and has not left the call
    When they press Enlarge in the mini view
    Then the room's call is connected

  @AC-001 @AC-002
  Scenario: The room's address takes a person into the room and its call
    Given a member who has not been in the room in this tab
    When they open a reader address that carries the room
    Then the room's call is connected

  @AC-002
  Scenario: A broadcast has its own call
    Given an owner who started a room as a broadcast, or is broadcasting from it
    When they come into the room, or reload the page there
    Then they are not joined to the room's call
    And the broadcast's own call starts without a question about another call

  @AC-003
  Scenario: Microphone and camera on coming into a room
    Given the owner's last choice is the microphone and the camera on
    When the owner presses their room's card
    Then they join with both on
    But a member joins with both off
    And the owner who opens the room's address joins with both off

  @AC-004
  Scenario: Someone who left the call is not put back
    Given a person who pressed Leave call in the room
    When they minimise and enlarge the room, or reload the page
    Then they are not in the call and Join call is offered
    When they leave the room and come into it again
    Then they are in the call

  @AC-005
  Scenario: Nobody joins twice
    Given a person who is in the call in one tab
    When the same tab comes into the room again, or another tab opens the room
    Then there is still one connection to the call

  @AC-005
  Scenario: The call moved somewhere else
    Given a person who is in the call
    When they join the same call on another device
    Then the call ends here, says so, and does not reconnect

  @AC-006
  Scenario: No calls on this server
    Given a server that does not offer calls
    When a member comes into the room
    Then the room opens as before and nothing about a call is loaded

  @AC-007
  Scenario: A reload goes back into the call
    Given the owner in the call with the camera on and the microphone off
    When the page is reloaded
    Then they join again with the camera on and the microphone off
    And a member who reloads joins again with both off

  @AC-008
  Scenario: The side window runs the call
    Given a person in the room's call
    When they use Microphone, Camera and Leave call in the side window
    Then their microphone and camera turn on and off, the call window agrees, and they leave the call but not the room

  @AC-009
  Scenario: The browser journey
    Given two people and a real call server
    When one opens the room's address, uses the side window's controls, leaves the call and reloads
    Then each step shows in the page, and they are not put back into the call
