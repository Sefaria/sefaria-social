Feature: Claude assets live in Sefaria; Social's shiurim, posts and profiles refer to them by id

  Background:
    Given ASSETS_SOURCE is "sefaria"
    And Sefaria has an unlisted asset A with versions 1 and 2, current version 2, and a private asset P

  @AC-001
  Scenario: AC-001 pinning an asset that Sefaria stores
    Given user U's shiur S
    When U pins A without a version
    Then S answers A at version 2 with its title and content address
    When U pins A at version 1
    Then S answers A at version 1, once

  @AC-001
  Scenario: AC-001 pinning another person's unlisted asset
    Given A belongs to another person and is unlisted
    When U pins A in U's shiur S
    Then S answers A at version 2 with its title and content address

  @AC-001
  Scenario: AC-001 what may not be pinned
    Given user U's shiur S
    When U pins P, an unknown asset, a taken-down asset, or A at another asset's version
    Then each answers 404 and S has no assets

  @AC-002
  Scenario: AC-002 the pin survives a newer version
    Given A is pinned in S at version 2
    When version 3 of A is saved in Sefaria
    Then S still answers A at version 2

  @AC-003
  Scenario Outline: AC-003 an asset that Sefaria no longer gives
    Given A is pinned in S and shown in a post
    When A is <change> in Sefaria
    Then S and the post show A as no longer available, with no content address

    Examples:
      | change       |
      | deleted      |
      | taken down   |
      | made private |

  @AC-004
  Scenario Outline: AC-004 Sefaria does not give a usable answer
    Given A is pinned in S
    When Sefaria <fails>
    Then S answers 200 with A's kept title and no content address
    And pinning A in another shiur answers 503 "asset.source_unavailable" and pins nothing

    Examples:
      | fails                                     |
      | does not answer in time                   |
      | answers with an error status              |
      | answers with a body not matching the schema |

  @AC-005
  Scenario: AC-005 a post with an asset
    When U writes a post that embeds A
    Then the post answers with A's title, its author's name and its content address in assetEmbed
    When U writes a post that embeds P
    Then the answer is 404 and no post was created

  @AC-006
  Scenario: AC-006 Social's own asset routes are closed
    When U saves, imports, publishes, unpublishes or deletes an asset through Social
    Then each answers 410 "asset.moved" with a message naming the Voices profile, and nothing changed
    And U's Social profile page links to U's assets on Voices

  @AC-007
  Scenario: AC-007 nothing changes before the switch
    Given ASSETS_SOURCE is unset
    Then the scenarios of specs 060 to 064 still hold

  @AC-008
  Scenario: AC-008 exporting every asset with its file
    Given Social stores an asset with two versions, one published, and a hidden asset
    When an operator runs the export
    Then it holds both assets with their ids, owners' Sefaria user ids, versions, published version and hidden mark
    And each version's file matches its hash
    And no title, name or user id was printed

  @AC-008
  Scenario: AC-008 a missing or changed file fails the export
    Given a version whose file is missing or does not match its hash
    When an operator runs the export
    Then it fails and names the version's id

  @AC-009
  Scenario: AC-009 the export can be repeated
    When an operator runs the export twice with no change between
    Then both exports have the same content

  @AC-010
  Scenario: AC-010 an asset in a shiur keeps open network access
    Given A is pinned in S at version 2
    When anyone reads S
    Then A's content address carries a signed grant naming S and version 2 that expires after 30 minutes

  @AC-010
  Scenario: AC-010 the open policy stays inside the shiur
    Given A is pinned in S and shown in a post
    When anyone reads the post
    Then A's content address there carries no grant
    When the signing secret is not set and anyone reads S
    Then A's content address in S carries no grant

  @AC-011
  Scenario: AC-011 a notice for content from outside Sefaria
    Given A is pinned in S and Sefaria reports that its pinned version names outside addresses
    When a person opens S's page in English or in Hebrew
    Then A's card says in that language that the page loads content from outside Sefaria

  @AC-011
  Scenario Outline: AC-011 no notice without a report
    Given A is pinned in S
    When Sefaria <answers> about outside addresses
    Then A's card shows no notice

    Examples:
      | answers      |
      | reports none |
      | says nothing |
