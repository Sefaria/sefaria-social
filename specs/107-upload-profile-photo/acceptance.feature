Feature: A learner uploads a profile photo in Rooms and it becomes their Sefaria photo too

  Background:
    Given Avi is signed in and has no profile photo on Sefaria

  @AC-001
  Scenario: AC-001 the profile tab offers an upload
    When Avi opens "/social/settings?tab=profile"
    Then he sees his initials avatar and an "Upload photo" button

  @AC-001
  Scenario: AC-001 someone with a photo is offered a change
    Given Dana is signed in and has a profile photo on Sefaria
    When Dana opens "/social/settings?tab=profile"
    Then she sees her photo and a "Change photo" button

  @AC-002
  Scenario: AC-002 picking an image shows a preview
    When Avi picks a 1 MB JPEG
    Then he sees it cropped to a circle with "Save" and "Cancel"

  @AC-003
  Scenario: AC-003 a file too large is refused before sending
    When Avi picks a 6 MB PNG
    Then the form says the image must be at most 5 MB
    And nothing is sent

  @AC-003
  Scenario: AC-003 a file of the wrong type is refused before sending
    When Avi picks a PDF
    Then the form says the image must be a JPEG, PNG or WebP
    And nothing is sent

  @AC-004
  Scenario: AC-004 saving uploads to Sefaria and shows the photo at once
    Given Avi has picked a 1 MB JPEG
    When Avi presses Save
    Then the image is sent to Sefaria's profile-photo upload as Avi
    And his avatar in Rooms shows the new photo without a reload

  @AC-005
  Scenario: AC-005 the same photo shows on Sefaria
    Given Avi has saved a photo in Rooms
    When anyone opens Avi's Sefaria profile
    Then it shows the photo he saved

  @AC-006
  Scenario: AC-006 a failed upload keeps the old avatar and lets him retry
    Given Sefaria answers the upload with an error
    When Avi presses Save
    Then his avatar still shows his initials
    And the form says "Your photo couldn't be saved. Try again."
    And the picked image is still there to save again

  @AC-007
  Scenario: AC-007 Social keeps nothing of the image
    When Avi saves a photo
    Then Social's database and object store hold no copy of it
    And Social's logs contain neither the image nor any credential

  @AC-008
  Scenario: AC-008 a signed-out visitor is asked to sign in
    Given a visitor who is not signed in
    When they open "/social/settings?tab=profile"
    Then Rooms asks the host to sign them in
    And no upload is offered
