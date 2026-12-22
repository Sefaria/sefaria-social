Feature: A build lands on its own after dev moved under it, and after the owner merged a task past the review limit

  @AC-001
  Scenario: Files that came from the landing branch are not differences
    Given a build branch whose approved commit is older than "dev"
    And "dev" was merged into the build branch, bringing a file "other/feature.ts" that no task names
    And "other/feature.ts" is the same on the build branch's tip as on that commit of "dev"
    When factory report runs for the spec
    Then "other/feature.ts" is not listed as a difference

  @AC-001
  Scenario: A file the landing branch deleted is not a difference
    Given "dev" deleted "old/file.ts" and was merged into the build branch
    And "old/file.ts" is absent on the build branch's tip
    When factory report runs for the spec
    Then "old/file.ts" is not listed as a difference

  @AC-002
  Scenario: A file changed after the merge is still a difference
    Given "dev" was merged into the build branch, bringing "other/feature.ts" that no task names
    And a later commit on the build branch changed "other/feature.ts"
    When factory report runs for the spec
    Then "other/feature.ts" is listed as "file outside every task"

  @AC-002
  Scenario: Without a merge of the landing branch nothing is left out
    Given the build branch contains no commit of "dev" newer than the approved commit
    And a commit on the build branch changed "stray/file.ts" that no task names
    When factory report runs for the spec
    Then "stray/file.ts" is listed as "file outside every task"

  @AC-003
  Scenario: The report says what it left out
    Given 33 files came from "dev" at commit "775c2d5" and no task names them
    When factory report runs for the spec, as text and as JSON
    Then both say 33 files from "dev" at "775c2d5" were left out
    And the result page says the same

  @AC-004
  Scenario: The build skill says what to do on a conflict
    When I read the build-spec skill
    Then it tells the session to merge the landing branch into the build branch when the build's pull request conflicts
    And to resolve only files a task names, and to stop with "file-outside-task" otherwise

  @AC-004
  Scenario: Doctor fails when the skill lacks the conflict step
    Given the build-spec skill does not mention merging the landing branch into the build branch
    When factory doctor runs
    Then it fails and names the skill

  @AC-005
  Scenario: The owner's merge after a review-limit stop accepts the findings
    Given task "T-003" is merged and its latest review is blocking with one HIGH finding
    And a "review-limit" stop naming "T-003" was recorded on the build branch
    And the task's pull request was merged after that stop by "owner-login", who is in factory/owners.json
    When factory report runs for the spec
    Then the finding is listed as accepted by "owner-login" with the pull request's number
    And factory landable does not refuse the build for it

  @AC-005
  Scenario: A stale review is accepted the same way
    Given task "T-003" is merged and its latest review read a commit that is not the merged one
    And a "review-limit" stop naming "T-003" was recorded and the owner merged the task's pull request after it
    When factory report runs for the spec
    Then the task's review is listed as accepted by the owner, not as open

  @AC-006
  Scenario Outline: Anything less leaves the finding open
    Given task "T-003" is merged and its latest review is blocking
    And <what is missing>
    When factory landable runs for the build's pull request
    Then it says no and names the open finding

    Examples:
      | what is missing                                                        |
      | no "review-limit" stop was ever recorded for "T-003"                   |
      | the task's pull request was merged before the stop was recorded        |
      | the task's pull request was merged by a login not in the owners file   |
      | the "review-limit" stop on record names another task                   |

  @AC-007
  Scenario: A fact that cannot be read is not a pass
    Given task "T-003" is merged, its latest review is blocking and a "review-limit" stop was recorded for it
    And who merged the task's pull request cannot be read from GitHub
    When factory report runs for the spec
    Then the finding is listed as open and the report names the missing fact

  @AC-008
  Scenario: The result page shows accepted findings apart
    Given a report with one accepted finding and no blocking difference
    When factory present renders the result page
    Then the page shows the finding's text, who accepted it and the pull request
    And it does not show it among the differences that block

  @AC-009
  Scenario: The stop message tells the owner what their merge means
    When I read the build-spec skill's instructions for a "review-limit" stop
    Then they tell the owner that merging the task's pull request accepts its open findings
    And that deleting the stop lets the build continue

  @AC-009
  Scenario: Doctor fails when the skill lacks that message
    Given the build-spec skill does not say what the owner's merge means after a "review-limit" stop
    When factory doctor runs
    Then it fails and names the skill
