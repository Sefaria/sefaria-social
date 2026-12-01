Feature: Open a Claude asset beside the text it covers, from the profile and shiur pages

  Background:
    Given asset A "The Seven Days" whose first ref is "Genesis 1:1-5"

  @AC-001
  Scenario: AC-001 a profile's public assets
    When a profile page lists A, published as version P
    Then beside Open is "Open beside the text" linking to "/Genesis.1.1-5?a2=A@P&link=2-1" in the same tab

  @AC-002
  Scenario: AC-002 the viewer's own assets
    When the viewer's own profile lists A with current version C
    Then its "Open beside the text" links to "/Genesis.1.1-5?a2=A@C&link=2-1"
    And an asset with no ref in its manifest shows no such link

  @AC-003
  Scenario: AC-003 a shiur's pinned assets
    When a shiur page lists A pinned at version V
    Then its "Open beside the text" links to "/Genesis.1.1-5?a2=A@V&link=2-1"

  @AC-004
  Scenario: AC-004 the link's accessible name
    When the link is shown in English and in Hebrew
    Then its accessible name is "Open The Seven Days beside the text", and the Hebrew string in Hebrew
