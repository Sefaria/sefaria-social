Feature: Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step

  @AC-001
  Scenario: AC-001 the owner sets, moves and cancels the time
    When Rachel sets her room for Tuesday 20:00 Jerusalem time for an hour
    Then Ben, in New York, sees Tuesday 13:00 in the lobby
    And when Rachel cancels it the lobby says it is cancelled, and Ben may not change it

  @AC-002
  Scenario: AC-002 add to Google Calendar without connecting
    Then the lobby has "Add to Google Calendar", a calendar.google.com template link with the times in UTC and the room's link

  @AC-003
  Scenario: AC-003 the room's calendar file
    When Ben downloads the calendar file
    Then it is one VEVENT with the room's UID, times in UTC, the link, and after a change a higher SEQUENCE
    And after cancelling, STATUS:CANCELLED

  @AC-004
  Scenario: AC-004 the personal feed
    When Ben turns on his calendar feed
    Then its address lists his scheduled rooms without a token
    And after he gets a new address the old one answers 404

  @AC-005
  Scenario: AC-005 connecting Google Calendar
    Given the server is configured for Google Calendar against a fake Google
    When Rachel connects
    Then the consent address asks only for calendar.events offline, the stored token is encrypted, and disconnecting revokes it
    And with no configuration the connection endpoints answer 503

  @AC-006
  Scenario: AC-006 the owner's Google event follows the room
    Given Rachel is connected
    When she sets, moves and cancels her room's time
    Then the fake Google sees an insert, a patch and a delete for her primary calendar

  @AC-007
  Scenario: AC-007 keyboard and languages
    When Rachel sets the time in Hebrew with the keyboard
    Then every control is labelled in Hebrew and the time shows in Hebrew format
