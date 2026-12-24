Feature: One "send it" after a grilling on the architecture document, and one review at the end

  @AC-001
  Scenario: A recorded change keeps the approval
    Given an approved spec and a build branch with a commit that only rewords a criterion and says why in a Spec-Change trailer
    When the gate checks a pull request that also changes product code
    Then the spec is approved and the gate passes
    And the next command hands out the next task

  @AC-002
  Scenario: An unrecorded change is refused
    Given an approved spec and a commit that changes the spec with no Spec-Change trailer
    When the gate checks the pull request
    Then it fails, names the commit and says how to record the change

  @AC-002
  Scenario: A spec change mixed with code is refused
    Given a commit with a Spec-Change trailer that also changes a product file
    When the gate checks the pull request
    Then it fails and says the change must be a commit of its own

  @AC-002
  Scenario: Reverting a recorded change needs nothing more
    Given a recorded change that git revert undid
    When the approval is checked
    Then the spec is approved

  @AC-003
  Scenario: A criterion cannot be removed
    Given a recorded change that removes a criterion the owner approved
    When the approval is checked
    Then it is refused, naming the criterion

  @AC-003
  Scenario: The risk cannot be raised
    Given a recorded change that sets risk to high
    When the approval is checked
    Then it is refused

  @AC-004
  Scenario: A protected path the approved plan does not name
    Given an approved high-risk plan and a task whose file list was widened to another protected path
    When the gate checks a pull request that changes that path
    Then it fails and asks for the owner's approval

  @AC-005
  Scenario: New work on a finished spec
    Given a base that holds every task of an approved spec
    When a pull request changes that spec with a recorded change
    Then the gate asks for a new approval

  @AC-014
  Scenario: The spec's pull request was merged into dev first
    Given a spec approved on a pull request that is now merged into the landing branch
    When the next command asks GitHub for the approval
    Then it finds it and hands out the first task

  @AC-006
  Scenario: The build goes on past a task set aside
    Given a plan where one task was set aside and another does not wait on it
    When the next command is asked
    Then it hands out the other task, and says done when that one is merged

  @AC-007
  Scenario: A build with a task set aside lands
    Given a build whose other tasks are merged and whose checks pass
    When landable is asked about its pull request into dev
    Then it says yes and names the task and the criteria that were not built

  @AC-007
  Scenario: A build with nothing merged does not land
    Given a build whose every task was set aside
    When landable is asked about its pull request into dev
    Then it says no

  @AC-008
  Scenario: The review runs again after three blocking reviews
    Given a task whose last three reviews were blocking
    When the review runs again
    Then the reviewer is asked, until six in a row have blocked

  @AC-009
  Scenario: A build skill that lost an instruction
    Given the build skill without the rule never to weaken a test
    When doctor runs
    Then it fails and names the missing instruction

  @AC-010
  Scenario: The grilling skill keeps its order
    Given the grilling skill with its questions after the specs are written
    When doctor runs
    Then it fails and names the misplaced step

  @AC-011
  Scenario: One comment approves two specs
    Given a pull request that holds specs 111 and 112
    When an owner comments "approve spec 111 112"
    Then an approval of each is recorded

  @AC-011
  Scenario: One of the named specs is missing
    Given a pull request that holds spec 111 only
    When an owner comments "approve spec 111 112"
    Then nothing is recorded and the reply names spec 112

  @AC-012
  Scenario: The report lists what differs from what was approved
    Given a build with a recorded spec change, a task set aside and a test that lost lines
    When the report is made
    Then it lists the change with its commit, reason and the criterion before and after
    And it lists the task, its criterion and the test
    And the result page shows the same list

  @AC-013
  Scenario: The promotion lists what differs for every spec
    Given a landing branch that holds such a build
    When the promotion report is made
    Then it lists the change, the task set aside, the result page and the test under one review
