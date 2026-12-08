Feature: A code owner approves a spec with a review on its pull request

  @AC-001
  Scenario: AC-001 an owner's approving review approves the spec at the reviewed content
    Given a pull request containing spec 900 and an approving review by a listed code owner on its head commit
    When approval of spec 900 is evaluated
    Then spec 900 is approved at the hash of its spec.md and acceptance.feature in that commit
    And specs/approvals.json has no entry for 900

  @AC-002
  Scenario: AC-002 a change to the spec after the review removes the approval
    Given spec 900 approved by review at one commit
    And a later commit that changes one word of acceptance.feature
    When approval of spec 900 is evaluated at the later commit
    Then spec 900 is not approved and the reason says its content changed since the review

  @AC-003
  Scenario Outline: AC-003 a review that does not count
    Given spec 900 whose only approving review is <review>
    When approval of spec 900 is evaluated
    Then spec 900 is not approved and the reason names <reason>

    Examples:
      | review                               | reason             |
      | by an account not listed as an owner | not a code owner   |
      | by a bot account                     | a bot or app       |
      | by an owner and later dismissed      | the dismissal      |

  @AC-004
  Scenario: AC-004 the gate passes a build on an approval by review
    Given a full-lane pull request for spec 900 with a work order compiled before approval
    And an approving review of spec 900 by a code owner at its current content
    When spec-gate runs
    Then the approved rule passes and specs/approvals.json is unchanged

  @AC-005
  Scenario: AC-005 approving after CI re-evaluates the gate
    Given a pull request whose spec-gate failed with "spec 900 not approved"
    When a code owner submits an approving review and no commit is pushed
    Then spec-gate is evaluated again for that pull request

  @AC-006
  Scenario: AC-006 the failure names where to approve
    Given a full-lane pull request for spec 900 with no approval
    When spec-gate runs
    Then its failure prints the URL of the pull request where spec 900 can be reviewed

  @AC-007
  Scenario: AC-007 the pass names who approved
    Given spec 900 approved by review
    When spec-gate runs
    Then it prints a notice with the approver's login and the review's URL

  @AC-008
  Scenario: AC-008 no access to GitHub is a notice
    Given a full-lane change for spec 900 and no GitHub token or network
    When the gate runs
    Then it reports approval of spec 900 as not checked, in a notice, and the approved rule does not fail

  @AC-009
  Scenario: AC-009 an approval recorded by the command still counts
    Given spec 900 with a matching entry in specs/approvals.json and no review
    When approval of spec 900 is evaluated
    Then spec 900 is approved

  @AC-010
  Scenario: AC-010 doctor fails when agents may submit reviews
    Given .claude/settings.json without a deny rule for submitting pull request reviews
    When factory doctor runs
    Then it reports the missing rule
