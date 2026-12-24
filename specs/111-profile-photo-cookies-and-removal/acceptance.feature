Feature: A profile photo is fetched without cookies, and a removed photo stops showing

  Background:
    Given Dana has a profile photo on Sefaria
    And Dana has signed in to Rooms at least once

  @AC-001
  Scenario: AC-001 an avatar's photo request carries no cookies
    Given the viewer's browser holds a cookie for the photo's host
    When the viewer opens Dana's profile
    Then the request for Dana's photo carries no cookie, no Sefaria token and no referrer

  @AC-001
  Scenario: AC-001 a call tile's photo request carries no cookies
    Given the viewer's browser holds a cookie for the photo's host
    And Dana is in a call with her camera off
    When the viewer joins the call
    Then the requests for Dana's photo on her tile and in the pill carry no cookie

  @AC-002
  Scenario: AC-002 a host that refuses falls back to initials
    Given Dana's photo is on a host that does not allow requests without credentials
    When the viewer opens Dana's profile
    Then Dana's avatar shows her initials
    And no broken-image mark is shown

  @AC-003
  Scenario: AC-003 photos from Sefaria's photo host still show
    Given Dana's photo is served from Sefaria's own photo host
    When the viewer opens Dana's profile
    Then Dana's avatar shows her photo

  @AC-004
  Scenario: AC-004 a removed photo is cleared on the learner's next feed read
    Given Dana removes her profile photo on Sefaria
    When Dana opens the Rooms feed
    And another viewer fetches Dana's profile
    Then the profile's picture is null

  @AC-005
  Scenario: AC-005 publishing a recording does not wipe its owner's photo
    Given Dana owns a recording
    When the recording becomes a shiur without Dana making a request
    And a viewer fetches Dana's profile
    Then the profile's picture is still Dana's photo
