Feature: A Labs story in Ready is an approved spec, and the factory builds it without asking again

  @AC-001
  Scenario: The owner is questioned on the stories in Planning
    Given the grill-architecture skill
    When its steps are read
    Then it reads the Planning stories, questions the owner and writes the answers into each story
    And it leaves the move to Ready to the owner, and builds after it

  @AC-002
  Scenario: Ready is the approval
    Given the skills, the rules and the documents
    When they are searched for what agrees to a spec
    Then it is a Labs story in Ready
    And none says that a merged pull request, or a spec on the landing branch, is the agreement

  @AC-003
  Scenario: The state is read from Shortcut, never assumed
    Given the build-spec skill
    When its critical rules are read
    Then it starts a story only when Shortcut says at that moment that it is in Ready
    And it goes on with a stopped build of a named story in Building with no second approval
    And when Shortcut cannot be read it builds nothing

  @AC-004
  Scenario: A build starts by moving the story to Building
    Given the build-spec skill
    When its steps are read
    Then moving the story to Building comes before the spec, the plan and the first task
    And the spec and the plan are commits on the build branch with no pull request of their own

  @AC-005
  Scenario: The agent makes one move
    Given the skills that work with the board
    When their rules are read
    Then the only move is from Ready to Building
    And none moves a story to Ready or to Done

  @AC-006
  Scenario: Only the landing pull request names the story
    Given the build-spec skill
    When its steps are read
    Then the landing pull request's title carries the story's number
    And no task's branch or pull request does

  @AC-007
  Scenario: Every Ready story of this repository is built in turn
    Given the build-spec skill run with no story named
    When its steps are read
    Then it takes the next Ready story that names this repository after each landing, until none is left
    And it leaves a story that names another repository, or none, alone

  @AC-008
  Scenario: A spec names its story
    Given a spec whose frontmatter has a story number
    When npm run factory -- check is run on it
    Then it passes
    And it fails for a story that is not a number
