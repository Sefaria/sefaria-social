Feature: The builder gets a Codex review before it opens a pull request, and the weekly retro is written on a schedule

  @AC-001
  Scenario: AC-001 Codex reviews the change against the base without write access
    Given a branch with one commit on top of its base and a codex on PATH that records how it was called
    When the review runs for that base
    Then codex was called once to review the change from the base to the head commit
    And it was called with file writes denied

  @AC-002
  Scenario: AC-002 the review rules come from the base
    Given a branch whose commit deletes the "Always CRITICAL" list from REVIEW.md
    When the review runs for its base
    Then the instructions codex received hold the "Always CRITICAL" list as it is on the base

  @AC-003
  Scenario: AC-003 a completed review leaves an evidence block
    Given a codex that returns two findings and the line "SEVERITY-COUNTS: critical=0 high=0 medium=1 low=1 info=0"
    When the review runs
    Then the evidence block names the codex version and model
    And it names the base and head commit ids the review read
    And it holds both findings word for word and the count of each severity

  @AC-004
  Scenario Outline: AC-004 a CRITICAL or HIGH finding makes the review blocking
    Given a codex that returns one <severity> finding
    When the review runs
    Then the review is reported as <result>
    And the blocking findings listed are <listed>

    Examples:
      | severity | result       | listed      |
      | CRITICAL | blocking     | that one    |
      | HIGH     | blocking     | that one    |
      | MEDIUM   | not blocking | none        |
      | INFO     | not blocking | none        |

  @AC-005
  Scenario: AC-005 a commit after the review makes it stale
    Given a completed review of one head commit
    And a later commit on the branch
    When the review is checked
    Then it is reported as stale and names both commit ids

  @AC-006
  Scenario Outline: AC-006 a review that could not run is never a pass
    Given <condition>
    When the review runs
    Then the review is reported as not run with the reason <reason>
    And the output names the command that fixes it
    And the evidence block says "not run" and holds no severity counts

    Examples:
      | condition                                       | reason             |
      | no codex on PATH                                | not installed      |
      | a codex that reports it is not signed in        | not signed in      |
      | a codex that exits with status 1                | codex failed       |
      | a codex that runs past the time limit           | timed out          |
      | a codex whose output has no SEVERITY-COUNTS line | no severity counts |

  @AC-007
  Scenario: AC-007 no fourth review of one task
    Given three blocking reviews of the active task
    When the review runs again
    Then codex is not called
    And the output says the limit of three is reached and lists the findings of the third review

  @AC-008
  Scenario Outline: AC-008 doctor fails when the build skill loses the review step
    Given a build-task skill in which <fault>
    When factory doctor runs
    Then it fails and names the build-task skill and the missing rule

    Examples:
      | fault                                                          |
      | the review step is missing                                     |
      | the review step comes before /verify                           |
      | the review step comes after the pull request is opened         |
      | nothing says a blocking, stale or not-run review means a draft |

  @AC-009
  Scenario: AC-009 the week without a narrative is pending
    Given a data branch with a finished retro for 2026-W49 and numbers with an empty narrative for 2026-W50
    When the pending retro is asked for
    Then the answer is 2026-W50

  @AC-009
  Scenario: AC-009 nothing is pending when every retro has a narrative
    Given a data branch where every published retro has a narrative
    When the pending retro is asked for
    Then no week is named

  @AC-010
  Scenario Outline: AC-010 a finished retro may differ only in its two written sections
    Given the published numbers for 2026-W50
    And a finished retro for that week in which <difference>
    When it is published
    Then the result is <result>

    Examples:
      | difference                                          | result                                |
      | only "Narrative" and "Action items" are filled in   | published                             |
      | one figure in "Numbers" is changed                  | refused, naming "Numbers"             |
      | a line of "Past action items" is removed            | refused, naming "Past action items"   |
      | "QA promotion candidates" has an added surface      | refused, naming "QA promotion candidates" |

  @AC-011
  Scenario Outline: AC-011 doctor fails when the scheduled retro has nothing to run
    Given a repository in which <fault>
    When factory doctor runs
    Then it fails and names <named>

    Examples:
      | fault                                                           | named                       |
      | the scheduled-retro prompt file is missing                      | the prompt file             |
      | the retro skill forbids use from a scheduled local session      | the retro skill             |
