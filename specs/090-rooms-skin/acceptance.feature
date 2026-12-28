Feature: Rooms visual identity across Social

  @AC-001
  Scenario: AC-001 Social renders in light or dark mode
    Given a Social profile
    When Social renders in light or dark mode
    Then map the reader tokens within Social to Parchment or Night and use the interface sans for controls

  @AC-002
  Scenario: AC-002 the navigation renders
    Given a Social profile
    When the navigation renders
    Then show only Sefaria Rooms branding, default to Night and remember a local Parchment selection
