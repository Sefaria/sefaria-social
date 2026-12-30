Feature: A recording keeps going through a short loss of the server, and says exactly why when it has to stop

  Background:
    Given Dana owns a room and is recording a session in it

  @AC-001
  Scenario: AC-001 a failed upload does not stop the recording
    When the server stops answering recording uploads
    Then Dana's recording keeps running
    And the chunks made meanwhile are held in order and retried

  @AC-001
  Scenario: AC-001 retries back off to at most 30 seconds
    When the server has not answered for 3 minutes
    Then no two upload attempts are more than 30 seconds apart

  @AC-002
  Scenario: AC-002 the leader is told it is reconnecting
    When the server stops answering recording uploads
    Then Dana sees "Recording: reconnecting…" by the Record control
    And Avi, who is in the call, sees only the Recording badge as before

  @AC-003
  Scenario: AC-003 the recording continues unbroken after a short outage
    Given the server stopped answering recording uploads for 3 minutes
    When the server answers again
    Then every held chunk is uploaded in its original order
    And the reconnecting notice is gone
    And the finished recording is one asset that plays through those 3 minutes with the reader in step

  @AC-004
  Scenario: AC-004 the server still accepts a chunk after an 8 minute gap
    Given the recording's last stored chunk is 8 minutes old
    When someone reads the room's recordings
    Then the recording is still in status "recording"
    And its next chunk in sequence is accepted

  @AC-004
  Scenario: AC-004 a recording silent for 12 minutes is finished with what arrived
    Given the recording's last stored chunk is 12 minutes old
    When someone reads the room's recordings
    Then the recording is ready with the length of what arrived

  @AC-004
  Scenario: AC-004 the leader records again two minutes after a recording was cut off
    Given the recording's last stored chunk is 3 minutes old
    When Dana starts a new recording in the same room
    Then the old recording is ready with the length of what arrived
    And the new recording is running

  @AC-004
  Scenario: AC-004 a recording that is still uploading is not replaced
    Given the recording's last stored chunk is 1 minute old
    When Dana starts a new recording in the same room
    Then she is told that a recording is already running
    And the old recording is still in status "recording"

  @AC-005
  Scenario: AC-005 ten minutes without the server ends the recording with a clear message
    When the server has not answered recording uploads for 10 minutes
    Then the recording stops
    And Dana reads "Recording stopped: the connection to Sefaria was lost for too long. Everything up to" followed by the time of the last stored chunk

  @AC-006
  Scenario Outline: AC-006 a refusal that will not pass stops at once with its reason
    When the server answers a recording upload with <status>
    Then no further upload is attempted
    And the recording stops
    And Dana is told <reason>

    Examples:
      | status | reason                                               |
      | 413    | the recording reached its size or length limit       |
      | 409    | the recording was ended elsewhere                    |
      | 403    | she is no longer allowed to record this room         |
      | 404    | the recording was ended elsewhere                    |

  @AC-007
  Scenario: AC-007 a stopped recording is still a playable shiur
    Given the recording stopped after 40 minutes because the connection was lost for too long
    When Dana opens her shiurim
    Then the shiur is there and plays for the 40 minutes that were stored
    And the stop message stays until she dismisses it or starts a new recording

  @AC-008
  Scenario: AC-008 a warning before the limit and a clean stop at it
    When the recording reaches 90% of its length limit
    Then Dana is told once how many minutes remain
    When the recording reaches the limit
    Then it is finished cleanly and Dana is told it reached its length limit

  @AC-009
  Scenario: AC-009 a refused upload leaves a findable log line
    When the server refuses a recording upload with 413
    Then the server log has one line with the recording id, the chunk's sequence number, the status and an error code
    And the log holds no chunk bytes, request body, header or token

  @AC-010
  Scenario: AC-010 held chunks are bounded
    When more than 60 MB of chunks are held while retrying
    Then the recording stops as it does after 10 minutes without the server
