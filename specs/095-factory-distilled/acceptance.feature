Feature: A spec is built to completion by skills, two hooks and CI, with no approval step

  @AC-001
  Scenario: Two hooks inform the agent and none blocks an edit
    Given the repository after this spec
    When the registered hooks are listed
    Then they are post-edit-check after an edit and stop-verify on stop
    And guard-paths does not exist and an edit of product code with no active task is allowed

  @AC-002
  Scenario: The stop hook does not report database tests where there is no database
    Given a session with no TEST_DATABASE_URL and a change to a file that an integration test covers
    When the stop-verify hook runs
    Then it runs typecheck, lint and the related unit tests
    And it reports no integration or end-to-end test as failed

  @AC-003
  Scenario: CI is the tests and nothing else
    Given a pull request
    When CI runs
    Then result depends on static, unit, integration, build, container, contract and e2e-harness only
    And ci.yml has no spec-gate, prove-red or metrics job and nothing writes to the factory-data branch

  @AC-004
  Scenario: One factory workflow
    Given the repository after this spec
    When its workflows are listed
    Then they are ci.yml, and release.yml and e2e-reader.yml for the product

  @AC-005
  Scenario: The factory is seven commands
    Given the repository after this spec
    When npm run factory -- help is run
    Then it lists check, risk-files, prove-red, atlas, atlas:build, promotion and doctor and no other command
    And running approve, gate, landable or metrics answers unknown command

  @AC-006
  Scenario: check names a criterion with no scenario
    Given a spec with a criterion that no scenario is tagged with
    When npm run factory -- check is run for it
    Then it fails and names the criterion

  @AC-006
  Scenario: check --built names what a finished build still lacks
    Given a spec with a criterion that no test is tagged with, and a feature that is not built in the atlas
    When npm run factory -- check is run for it with --built
    Then it fails and names the criterion and the feature

  @AC-007
  Scenario: risk-files prints the files a reviewer must rule on
    Given a change to a migration, a change that removes a line from an existing test, a new test and a change to a route
    When npm run factory -- risk-files is run against the base
    Then it prints the migration and the existing test, one per line
    And it prints neither the new test nor the route

  @AC-008
  Scenario: An approved spec needs no other approval
    Given the repository after this spec
    When the factory, the skills, the hooks and the workflow are searched
    Then nothing reads specs/approvals.json or a workorder.json, and factory/owners.json does not exist
    And no skill, rule or document tells an agent to wait for another approval

  @AC-009
  Scenario: build-spec takes a spec to the landing branch
    Given the build-spec skill
    When its steps are read
    Then they are: build each task test-first, prove-red its new tests, review it, fix blocking findings, merge on a passed result and review
    And before landing: check --built and the security review, then merge the build into the landing branch
    And it never merges into or opens a pull request into the default branch

  @AC-010
  Scenario: The review is a fresh session with a verdict on every risk file
    Given the review skill
    When its steps are read
    Then it starts a fresh read-only session that did not write the change and reviews against REVIEW.md
    And it requires one verdict, sound or unsound with a reason, for every file risk-files prints
    And a missing or unsound verdict is a blocking finding

  @AC-011
  Scenario: The build stops for the owner only on a change of architecture or behaviour
    Given the build-spec skill
    When its stop rule is read
    Then it lists a new service, data store or outside system, a breaking change to the public API, a change to who can see what, and a change to what a person using the app sees happen
    And for any other change it says to go on, change the spec or plan in a commit of its own and record it

  @AC-012
  Scenario: The landing pull request tells the owner what happened
    Given the build-spec skill
    When its last step is read
    Then the pull request's body holds each spec change with its reason, each task not built, each risk file with its verdict, each open review finding and the security review's findings

  @AC-013
  Scenario: The nightly and the retro are scheduled tasks on the owner's computer
    Given the repository after this spec
    When docs/automations is read
    Then nightly.md runs the whole suite three times, the dependency audit and doctor, and opens one issue only on a failure or a mixed result
    And retro.md reads the week's merged pull requests and opens one pull request with docs/retros/YYYY-Www.md
    And neither names an API key or a repository secret

  @AC-014
  Scenario: The factory is whole after the cut
    Given the repository after this spec
    When npm run factory -- doctor is run
    Then it passes
    And no document, skill, rule, CLAUDE.md or REVIEW.md names a part that was removed
