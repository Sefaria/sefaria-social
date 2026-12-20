Feature: A finished build is merged into dev without a person, and a person promotes dev to main

  @AC-001
  Scenario: The branch names come from one file
    Given factory/branches.json names "main" as default and "dev" as landing
    When a factory command needs the landing branch
    Then it uses "dev"

  @AC-001
  Scenario: Doctor fails when CI does not run on the landing branch
    Given ci.yml runs on pushes to "main" only
    When factory doctor runs
    Then it fails and names the landing branch and ci.yml

  @AC-001
  Scenario: Doctor fails when the branches file is malformed
    Given factory/branches.json has no "landing" entry
    When factory doctor runs
    Then it fails and names the file

  @AC-002
  Scenario: A finished build may land
    Given every task of the spec is merged into its build branch
    And no stop is recorded
    And CI's result passed on the head commit of the build's pull request into "dev"
    And factory report lists no blocking difference
    When factory landable is asked about that pull request
    Then it answers yes

  @AC-002
  Scenario Outline: A build that is not finished may not land
    Given a build whose pull request into "dev" is otherwise ready
    And <fault>
    When factory landable is asked about that pull request
    Then it answers no and prints "<reason>"

    Examples:
      | fault                                          | reason                    |
      | one task is not merged into the build branch   | task not merged           |
      | a stop is recorded                             | stopped                   |
      | result failed on the head commit               | result did not pass       |
      | a changed file is named by no task             | file outside every task   |
      | a criterion has no tagged test                 | criterion without a test  |
      | a HIGH review finding is open                  | review finding open       |
      | a task of the approved plan was dropped        | task dropped              |

  @AC-003
  Scenario: No automatic landing while main is unprotected
    Given the default branch has no rule that requires a pull request
    And a build that is otherwise ready to land
    When factory landable is asked about its pull request into "dev"
    Then it answers no and names the missing setting

  @AC-004
  Scenario: Nothing lands on main through the factory
    Given a pull request from "dev" into "main" with a green result
    When factory landable is asked about it
    Then it refuses and says that a person merges to main

  @AC-005
  Scenario: Doctor checks the landing steps of the orchestrating skill
    Given the build-spec skill with the landable check for the landing branch removed
    When factory doctor runs
    Then it fails and names the missing step

  @AC-005
  Scenario: Doctor checks that the owner is told
    Given the build-spec skill without the message to the owner at a stop
    When factory doctor runs
    Then it fails and names the missing step

  @AC-006
  Scenario: The message for a landed build
    Given a build of spec 123 that landed and whose result page has an address
    When factory report 123 --notify is run
    Then it prints at most three lines naming spec 123, "landed" and the address

  @AC-006
  Scenario: The message for a stopped build
    Given a build of spec 123 stopped for the reason "ci-red"
    When factory report 123 --notify is run
    Then it prints at most three lines naming spec 123, the stop, "ci-red" and the address

  @AC-007
  Scenario: What a promotion would carry
    Given "dev" holds the tasks of specs 123 and 124 that "main" does not
    And result passed on the head of "dev"
    And "dev" contains the head of "main"
    When factory promotion is run
    Then it prints specs 123 and 124 and exits zero

  @AC-007
  Scenario: A promotion that is not ready
    Given "main" has a commit that "dev" does not contain
    When factory promotion is run
    Then it says so and exits non-zero

  @AC-008
  Scenario: Several specs in one pull request
    Given specs 123 and 124 are approved and both have a task T-001
    And a pull request whose commits carry "Task: 123/T-001" and "Task: 124/T-001"
    When the gate runs on it
    Then each changed file is judged against the task of its own spec and the gate passes

  @AC-008
  Scenario: An unqualified task stays ambiguous
    Given specs 123 and 124 both have a task T-001
    And a pull request that names both specs and carries "Task: T-001"
    When the gate runs on it
    Then it fails and says to write the task with its spec number

  @AC-009
  Scenario: Doctor checks the qualified trailer in the build skill
    Given the build-task skill whose commit rule writes "Task: T-xxx" without the spec number
    When factory doctor runs
    Then it fails and names the rule
