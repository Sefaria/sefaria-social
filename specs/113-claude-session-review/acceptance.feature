Feature: The independent review before a pull request is done by a clean Claude session

  Background:
    Given a task branch with a committed change and a base that has REVIEW.md
    And a fake claude on PATH that records its arguments and input

  @AC-001
  Scenario: AC-001 Claude reviews by default
    When the builder runs the review without naming a reviewer
    Then the fake claude is started once, headless
    And its input names the base and head commits and holds the base's REVIEW.md

  @AC-002
  Scenario: AC-002 the reviewing session is new and cannot write
    When the builder runs the review
    Then the fake claude was given no session to resume and told to keep no session
    And it was given no tool that writes a file, changes git state or reaches the network
    And its environment carries nothing from the builder's own Claude session

  @AC-003
  Scenario: AC-003 the change cannot configure its reviewer
    Given the change under review adds a hook and an instructions file
    When the builder runs the review
    Then the fake claude was told to load no settings, hooks, skills, instructions or MCP servers from the working tree

  @AC-004
  Scenario: AC-004 the evidence names Claude
    Given the fake claude answers with two MEDIUM findings and a counts line
    When the builder runs the review
    Then the evidence block's heading names Claude
    And it holds the Claude Code version, the model, the base and head commits, both findings and the counts

  @AC-005
  Scenario Outline: AC-005 a review that cannot run is not run
    Given the fake claude <fails>
    When the builder runs the review
    Then the review is reported as not run with the reason "<reason>" and a fix
    And it is not reported as passed

    Examples:
      | fails                          | reason         |
      | is not on PATH                 | not installed  |
      | says it is not signed in       | not signed in  |
      | says the usage limit is hit    | usage limit    |
      | exits with an error            | claude failed  |
      | gives no answer in time        | timed out      |
      | answers without a counts line  | no counts      |

  @AC-006
  Scenario: AC-006 Codex still reviews when named
    Given a fake codex on PATH
    When the builder runs the review naming Codex
    Then the fake codex is started and the fake claude is not
    And the evidence block's heading names Codex

  @AC-007
  Scenario: AC-007 one history across reviewers
    Given a blocking Codex review of this task is recorded
    When the builder runs a Claude review that is also blocking
    Then the task has two blocking reviews in its history, each with its reviewer
    And a commit made afterwards makes the latest review stale

  @AC-008
  Scenario: AC-008 a Claude review lets a task land
    Given a completed, non-blocking Claude review of the head commit
    When the build checks whether the task may land
    Then the review does not stop it

  @AC-009
  Scenario: AC-009 doctor checks the skill
    Given the build-task skill no longer names the clean Claude session as the default reviewer
    When factory doctor runs
    Then it fails and names the skill

  @AC-010
  Scenario: AC-010 tests never call the real claude
    When the factory's tests run
    Then every review in them is answered by the fake claude or the fake codex

  @AC-011
  Scenario: AC-011 the decision is recorded
    When the decision records are read
    Then one records the change of reviewer, who decided it and when, what is given up and what is kept
