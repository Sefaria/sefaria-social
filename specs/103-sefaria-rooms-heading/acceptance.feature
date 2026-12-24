Feature: The Social page is headed Sefaria Rooms, with no developer line under it

  @AC-001
  Scenario: AC-001 the page is headed Sefaria Rooms in English
    Given the interface language is English
    When a learner opens "/social"
    Then the page's only level-one heading reads "Sefaria Rooms"

  @AC-001
  Scenario: AC-001 the page is headed in Hebrew in the Hebrew interface
    Given the interface language is Hebrew
    When a learner opens "/social"
    Then the page's only level-one heading reads "ספריא חדרים"

  @AC-002
  Scenario: AC-002 no surface or contract line is shown
    When a learner opens "/social"
    Then the page shows no text containing "Surface:" or "SurfaceHost contract"

  @AC-003
  Scenario: AC-003 the contract version is still there for developers
    When a developer inspects the "/social" page
    Then its main element has the attribute data-contract-version="1.0"
