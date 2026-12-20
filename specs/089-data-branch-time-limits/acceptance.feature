Feature: Writing to the data branch gives up on a remote that does not answer, instead of waiting forever

  Background:
    Given a checkout whose remote has a factory-data branch
    And short time limits set for the test

  @AC-001
  Scenario Outline: AC-001 a remote command that does not answer is stopped and named
    Given a remote that never answers <command>
    When a metrics line is recorded
    Then <command> is stopped at its time limit
    And the reason names <command> and the number of seconds

    Examples:
      | command   |
      | ls-remote |
      | fetch     |
      | push      |

  @AC-002
  Scenario: AC-002 a write succeeds when a later attempt is answered
    Given a remote that does not answer the first push and answers the second
    When a metrics line is recorded
    Then the line is on the data branch once
    And the result says it took two attempts

  @AC-003
  Scenario: AC-003 a remote that never answers ends the write within the total time
    Given a remote that never answers fetch
    When a metrics line is recorded
    Then the command ends within the stated total time
    And the output says the write timed out and names the line that was not written
    And the exit code is not zero

  @AC-003
  Scenario: AC-003 a soft failure exits zero and still says it timed out
    Given a remote that never answers fetch
    When a file is published with a soft failure asked for
    Then the output says the write timed out and names the file that was not written
    And the exit code is zero

  @AC-004
  Scenario: AC-004 nothing changes when the remote answers
    Given a remote that answers every command
    When a metrics line is recorded and a file is published
    Then each is on the data branch after one attempt
    And the files hold exactly what they hold today

  @AC-005
  Scenario: AC-005 lines already on the branch are not appended again
    Given a metrics line that is already on the data branch
    When the same line is recorded again
    Then the month's file holds that line once
    And the data branch has no new commit
    And the write is reported as done

  @AC-005
  Scenario: AC-005 only the missing lines of a batch are appended
    Given two metrics lines, the first already on the data branch
    When both lines are recorded
    Then the month's file holds each line once

  @AC-006
  Scenario: AC-006 a file already published with the same content makes no commit
    Given a retro file that is already on the data branch with the same content
    When that file is published again
    Then the data branch has no new commit
    And the write is reported as done
