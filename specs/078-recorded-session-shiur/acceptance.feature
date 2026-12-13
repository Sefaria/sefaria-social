Feature: A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays

  @AC-001
  Scenario: AC-001 finishing a recording makes its shiur
    When Rachel records a session in "Bava Metzia 21" and stops
    Then her shiurim list has one unlisted shiur "Bava Metzia 21" holding that recording
    And finishing again, or recording into an existing shiur, makes no second shiur

  @AC-002
  Scenario: AC-002 the owner renames it or changes who sees it
    When Rachel makes the shiur public
    Then it is public; when Ben tries the same he gets 404 and nothing changes

  @AC-003
  Scenario: AC-003 a profile's public shiurim
    Then anyone asking for Rachel's shiurim gets the public one with its recording, and never an unlisted or private one

  @AC-004
  Scenario: AC-004 the profile page lists them
    Then Rachel's own profile lists "Your shiurim" with a visibility choice
    And Ben, on Rachel's profile, sees "Shiurim" with the public one only

  @AC-005
  Scenario: AC-005 share a shiur or a recording
    Then the shiur page and the recording page each have Share with their own address

  @AC-006
  Scenario: AC-006 anyone with the link replays it in step
    When Ben, who was never in the room, opens the shared link and plays it, and when someone signed out does the same
    Then the reader moves to Genesis 2 within a second of the recorded move, the video plays and there is an audio track

  @AC-007
  Scenario: AC-007 keyboard and Hebrew
    Then the visibility choice and Share work by keyboard, with Hebrew labels in a Hebrew interface
