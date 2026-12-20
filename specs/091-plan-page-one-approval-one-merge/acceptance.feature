Feature: The owner approves one plan page, the build runs to the end, and one pull request merges to main

  @AC-001
  Scenario: AC-001 the page is rendered from the spec's files
    Given spec 900 with a plan, two tasks and three acceptance criteria
    When the page for spec 900 is rendered
    Then one HTML file is written that loads nothing from outside itself
    And it names each of the three criteria and each of the two tasks with its criteria and files
    And it shows the risks from the plan and the planner's figure

  @AC-002
  Scenario: AC-002 a spec that is not approved shows the approval button
    Given spec 900 with a plan and tasks and no recorded approval
    When the page for spec 900 is rendered
    Then the approval band has a button that copies "approve spec 900"
    And a link to the spec's pull request

  @AC-002
  Scenario: AC-002 an approved spec shows who approved it
    Given spec 900 with a recorded approval by a code owner
    When the page for spec 900 is rendered
    Then the approval band names the approver and the commit
    And it has no approval button

  @AC-003
  Scenario Outline: AC-003 a spec the page cannot show is refused
    Given spec 900 <state>
    When the page for spec 900 is rendered
    Then no file is written
    And the output names <missing> and the exit code is not zero

    Examples:
      | state                                       | missing        |
      | with no plan                                | the plan       |
      | with no tasks                               | the tasks      |
      | with a task that names an unknown criterion | the criterion  |
      | with a figure that contains a script        | the figure     |

  @AC-004
  Scenario: AC-004 doctor fails when the planning skill no longer publishes the page
    Given the planning skill without the step that renders and publishes the page
    When factory doctor runs
    Then it fails and names the missing step

  @AC-005
  Scenario: AC-005 the result page says the build went as planned
    Given spec 900 with every task merged into its build branch and no difference from the approved plan
    When the result page for spec 900 is rendered
    Then the result band says the build went as planned
    And it lists each task as merged and links to the pull request to main

  @AC-005
  Scenario: AC-005 the result page lists what changed
    Given spec 900 with every task merged and one file changed that no task names
    When the result page for spec 900 is rendered
    Then the result band lists that file as a difference from the plan

  @AC-006
  Scenario: AC-006 an approval records the plan it covers
    Given a pull request that holds spec 900 with its plan and tasks
    When a code owner's approval comment for spec 900 is recorded
    Then the record holds the spec's content hash and a hash of the plan and tasks

  @AC-006
  Scenario: AC-006 an approval of a spec without a plan records no plan hash
    Given a pull request that holds spec 900 with no plan
    When a code owner's approval comment for spec 900 is recorded
    Then the record holds the spec's content hash and no plan hash

  @AC-007
  Scenario: AC-007 a changed plan is reported, not refused
    Given spec 900 approved with its plan
    And the tasks file changed after the approval
    When the gate and the report run for spec 900
    Then the gate still finds spec 900 approved
    And the report lists the tasks file as changed since approval

  @AC-007
  Scenario: AC-007 a changed spec still ends the approval
    Given spec 900 approved with its plan
    And a criterion in the spec changed after the approval
    When the gate runs for spec 900
    Then spec 900 is not approved

  @AC-008
  Scenario: AC-008 the next task is the first whose dependencies are merged
    Given spec 900 approved with its plan, with tasks T-001 and T-002 where T-002 depends on T-001
    And T-001 is merged into the build branch
    When the next task of spec 900 is asked for
    Then the answer is T-002

  @AC-008
  Scenario: AC-008 parallel tasks are offered together only when their files differ
    Given spec 900 approved with its plan, with tasks T-001 and T-002 both marked parallel
    When the next task of spec 900 is asked for with files <files>
    Then the answer is <answer>

    Examples:
      | files                  | answer          |
      | that do not overlap    | T-001 and T-002 |
      | that share one file    | T-001           |

  @AC-008
  Scenario: AC-008 nothing is offered without an approved plan
    Given spec 900 with an approval that records no plan hash
    When the next task of spec 900 is asked for
    Then the answer is a refusal that names the missing approval of the plan

  @AC-008
  Scenario: AC-008 a finished build says done
    Given spec 900 with every task merged into the build branch
    When the next task of spec 900 is asked for
    Then the answer is done

  @AC-009
  Scenario Outline: AC-009 a task's pull request may land only when everything passed on its head
    Given a task's pull request into the build branch of spec 900 <state>
    When it is asked whether the pull request may land
    Then the answer is <answer>

    Examples:
      | state                                                  | answer                          |
      | with result passed and the review passed on its head   | yes                             |
      | with result failed                                     | no, naming result               |
      | with result still running                              | no, naming result               |
      | with the review passed on an earlier commit            | no, naming the stale review     |
      | with a blocking review                                 | no, naming the review           |

  @AC-009
  Scenario: AC-009 a pull request to the default branch is never landable
    Given a pull request from the build branch of spec 900 into the default branch with everything passed
    When it is asked whether the pull request may land
    Then the answer is no and says that a human merges to main

  @AC-010
  Scenario: AC-010 the report lists every kind of difference
    Given spec 900 built with one task added, one file changed that no task names, one criterion without a tagged test and one review finding left open
    When the report for spec 900 runs
    Then it lists each of the four differences by kind
    And each task's state

  @AC-010
  Scenario: AC-010 the report is empty when the build went as planned
    Given spec 900 built exactly as its approved plan says
    When the report for spec 900 runs
    Then the list of differences is empty and the exit code is zero

  @AC-011
  Scenario Outline: AC-011 doctor fails when the orchestrating skill loses a step
    Given the orchestrating skill without <step>
    When factory doctor runs
    Then it fails and names <step>

    Examples:
      | step                                 |
      | the next-task step                   |
      | the landable check before a merge    |
      | the report and result page           |
      | the stop conditions                  |

  @AC-012
  Scenario Outline: AC-012 a stopped build stays stopped and says why
    Given spec 900 with a recorded stop for the reason <reason>
    When the next task of spec 900 is asked for and the result page is rendered
    Then the next-task answer is the stop and its reason
    And the result band shows the stop first

    Examples:
      | reason                               |
      | the review still blocks at its limit |
      | CI is red after two fixes            |
      | a task needs a file outside its list |
      | the spec would have to change        |

  @AC-012
  Scenario: AC-012 clearing a stop resumes the build
    Given spec 900 whose recorded stop has been removed
    When the next task of spec 900 is asked for
    Then the answer is a task
