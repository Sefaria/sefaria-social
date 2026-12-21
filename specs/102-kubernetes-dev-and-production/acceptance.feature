Feature: Social runs on Kubernetes in the dev cluster and the production cluster, deployed by branch

  @AC-001
  Scenario Outline: AC-001 an environment's manifests hold everything compose runs
    Given the Kubernetes manifests for <environment>
    When they are rendered
    Then one namespace of Social's own holds a server, a surface, a relay and a Postgres workload
    And the database's data and the server's asset directory are persistent volume claims
    And the server and the relay each have one replica
    And the server, the surface and the relay each have a route, the relay's allowing WebSocket upgrade

    Examples:
      | environment |
      | dev         |
      | prod        |

  @AC-002
  Scenario: AC-002 the manifests match compose and the server's configuration
    Given docker-compose.yaml, the server's configuration and the manifests for dev and prod
    When release check-k8s runs
    Then it passes

  @AC-002
  Scenario: AC-002 a variable compose passes that the manifests lack is reported
    Given manifests where the relay lacks a variable compose passes to it
    When release check-k8s runs
    Then it fails naming the relay, the variable and the fix

  @AC-002
  Scenario: AC-002 a port or health path that differs from compose is reported
    Given manifests where the server's port and the surface's health path differ from compose
    When release check-k8s runs
    Then it fails naming each service, the field and the fix

  @AC-003
  Scenario: AC-003 unsafe manifests are refused
    Given manifests with a secret value written in, a container that may run as root, a workload without a readiness probe and an image from another registry
    When release check-k8s runs on each
    Then each is refused with the file and the fix

  @AC-004
  Scenario: AC-004 migrations run before the server starts
    Given the server's pod as the manifests describe it and a database without the latest migration
    When the pod's containers run in order
    Then the migrations are applied with the server's image before the server container starts

  @AC-004
  Scenario: AC-004 a failed migration keeps the server from starting
    Given a database the migrations cannot be applied to
    When the pod's containers run in order
    Then the migration step exits non-zero and the server container does not start

  @AC-005
  Scenario Outline: AC-005 a push builds, pushes and dispatches for its environment
    Given the registry, identity and dispatch configuration is present
    When a commit is pushed to <branch>
    Then the server, surface and relay images are built from that commit and pushed under one version
    And the infrastructure repository's Social deploy workflow is dispatched with that version and the environment <environment>

    Examples:
      | branch | environment |
      | dev    | dev         |
      | main   | prod        |

  @AC-006
  Scenario: AC-006 without configuration the release builds and skips
    Given no registry, identity or dispatch configuration
    When the release runs
    Then the three images are built
    And the push and the dispatch are skipped with a notice naming each missing variable or secret
    And the run ends green

  @AC-007
  Scenario: AC-007 the tag step moves one environment to a version
    Given the manifests for dev and prod
    When the deploy workflow's tag step runs with a version and the environment dev
    Then the server, surface and relay image tags in dev's manifests are that version
    And prod's manifests and every other field are unchanged

  @AC-007
  Scenario: AC-007 an unknown environment or an empty version is refused
    Given the manifests for dev and prod
    When the tag step runs with the environment beta, and again with an empty version
    Then each run is refused and no file changes

  @AC-008
  Scenario: AC-008 a deployed version passes the smoke test
    Given a deployment whose surface manifest reports the version, whose server and relay are healthy
    When release smoke runs for that environment and version
    Then it passes

  @AC-008
  Scenario: AC-008 a deployment still on the old version fails after the wait
    Given a deployment whose surface manifest keeps reporting an older version
    When release smoke runs for the new version
    Then it exits non-zero naming the surface version check

  @AC-008
  Scenario: AC-008 an unhealthy relay fails the smoke test
    Given a deployment whose relay health does not answer 200
    When release smoke runs
    Then it exits non-zero naming the relay check

  @AC-009
  Scenario: AC-009 the nightly backup writes a dated dump
    Given a Social database with rows and a backup bucket
    When the backup runs for the environment prod
    Then the bucket holds a dump named with prod and the UTC date

  @AC-009
  Scenario: AC-009 a failed upload fails the Job
    Given a backup bucket that refuses writes
    When the backup runs
    Then it exits non-zero

  @AC-009
  Scenario: AC-009 production has backups on
    Given the manifests for prod
    When they are rendered
    Then they hold a nightly backup job for the Social database

  @AC-010
  Scenario: AC-010 a dump restores into an empty database
    Given a dump of a Social database with rows and an empty database
    When the restore command runs
    Then the restored database has the same tables and rows

  @AC-010
  Scenario: AC-010 restore refuses a database that is not empty
    Given a dump and a database that already has Social tables
    When the restore command runs
    Then it is refused and the database is unchanged

  @AC-011
  Scenario: AC-011 every human step the deployment needs is on the checklist
    Given the manifests, the workflows and docs/runbooks/setup-checklist.md
    When release check-k8s runs
    Then it passes

  @AC-011
  Scenario: AC-011 a Secret key missing from the checklist is reported
    Given manifests that name a Secret key the checklist does not list
    When release check-k8s runs
    Then it fails naming the key
