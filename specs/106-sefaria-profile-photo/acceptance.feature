Feature: A learner's Sefaria profile photo shows wherever Rooms shows them

  Background:
    Given Dana has a profile photo on Sefaria
    And Avi has no profile photo on Sefaria
    And both have signed in to Rooms at least once

  @AC-001
  Scenario: AC-001 the profile API carries the photo
    When a signed-in viewer fetches Dana's profile
    Then the profile's picture is the https URL of Dana's Sefaria photo

  @AC-001
  Scenario: AC-001 no photo is null
    When a signed-in viewer fetches Avi's profile
    Then the profile's picture is null

  @AC-001
  Scenario: AC-001 institutions have no photo
    When a signed-in viewer fetches an institution's profile
    Then the profile's picture is null

  @AC-002
  Scenario: AC-002 a post carries its author's photo
    Given Dana has posted
    When a signed-in viewer loads the feed
    Then Dana's post's author picture is her photo's URL

  @AC-003
  Scenario: AC-003 the photo shows on the profile page and post cards
    When a viewer opens Dana's profile page
    Then her avatar is her photo, in a circle
    And the avatar on each of her post cards is her photo

  @AC-004
  Scenario: AC-004 no photo keeps the initials
    When a viewer opens Avi's profile page
    Then his avatar shows his initials in his colour

  @AC-004
  Scenario: AC-004 a photo that fails to load falls back to initials
    Given Dana's photo URL answers 404
    When a viewer opens Dana's profile page
    Then her avatar shows her initials
    And the page shows no broken-image mark

  @AC-005
  Scenario: AC-005 a call tile with the camera off shows the photo
    Given Dana and Avi are in a room's call with cameras off
    When Avi looks at the call window
    Then Dana's tile shows her photo
    And Avi's own tile shows his initials

  @AC-006
  Scenario: AC-006 a new Sefaria photo arrives with the next token
    When Dana changes her photo on Sefaria
    And her next identity token reaches the Social server
    Then her profile's picture is the new photo's URL

  @AC-007
  Scenario: AC-007 photos load lazily and without credentials
    When a viewer opens the feed
    Then every avatar photo has empty alt text and loads lazily
    And no avatar photo request carries a cookie or an Authorization header
