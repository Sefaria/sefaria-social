Feature: A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays

  Background:
    Given Rachel owns the room "Bava Metzia 21" and Ben was never a member of it

  @AC-001
  Scenario: AC-001 finishing a recording makes its shiur
    When Rachel records a session in "Bava Metzia 21" and stops, and the recording becomes ready
    Then her own shiurim list has exactly one shiur titled "Bava Metzia 21"
    And that shiur is unlisted, is owned by Rachel and holds that recording

  @AC-002
  Scenario: AC-002 finishing twice makes no second shiur
    Given Rachel's recording is ready and has its shiur
    When the finish request is sent again, and the stale finaliser runs for the same recording at the same moment
    Then Rachel still has exactly one shiur and the recording is still in it

  @AC-002
  Scenario: AC-002 a recording already in a shiur stays there
    Given Rachel made the shiur "Hashavat Aveida" and is recording into it
    When that recording is finished
    Then the recording is in "Hashavat Aveida" and no other shiur was created

  @AC-003
  Scenario: AC-003 the owner renames a shiur and changes who sees it
    When Rachel sends PATCH for her shiur with the title "Elu Metziot, part 1" and the visibility "public"
    Then the answer is the shiur with that title and visibility "public"

  @AC-003
  Scenario Outline: AC-003 a bad change is refused
    When Rachel sends PATCH for her shiur with <body>
    Then the answer is 400 and the shiur is unchanged

    Examples:
      | body                          |
      | no fields                     |
      | an empty title                |
      | a title of 201 characters     |
      | the visibility "everyone"     |

  @AC-004
  Scenario: AC-004 nobody but the owner can change a shiur, and the answer gives nothing away
    Given Rachel's shiur is private
    When Ben sends PATCH for it, someone signed out sends PATCH for it, and Ben sends PATCH for an id that does not exist
    Then all three answers are 404 with the same body
    And Rachel's shiur is unchanged

  @AC-005
  Scenario: AC-005 a profile's public shiurim
    Given Rachel has one public, one unlisted and one private shiur
    When someone signed out asks for Rachel's profile shiurim, and Rachel asks for them herself
    Then both get only the public one, with its id, title, created time and its ready recording's id, title, start and length

  @AC-005
  Scenario: AC-005 an unknown profile
    When anyone asks for the shiurim of a profile that does not exist
    Then the answer is 404

  @AC-006
  Scenario: AC-006 a profile page lists the person's public shiurim
    Given Rachel has one public and one unlisted shiur
    When Ben opens Rachel's profile
    Then under "Shiurim" he sees the public one as a link to its shiur page, with its date and length
    And he does not see the unlisted one

  @AC-006
  Scenario: AC-006 no heading when there is nothing to list
    Given Rachel has no public shiur
    When Ben opens Rachel's profile
    Then there is no "Shiurim" heading

  @AC-007
  Scenario: AC-007 the owner sees all their shiurim on their own profile
    Given Rachel has one public, one unlisted and one private shiur
    When Rachel opens her own profile
    Then "Your shiurim" lists all three, newest first, each with a link, its date and a visibility choice showing its current value
    And Ben, on the same profile, sees no "Your shiurim"

  @AC-008
  Scenario: AC-008 changing who sees a shiur saves at once
    Given Rachel is on her own profile and her shiur "Bava Metzia 21" is unlisted
    When she chooses "Public on my profile" for it
    Then it appears under "Shiurim" without a reload
    And after a reload the choice still shows "Public on my profile"

  @AC-008
  Scenario: AC-008 a change that fails is put back and said
    Given the server answers 500 to the change
    When Rachel chooses "Only me" for an unlisted shiur
    Then the choice shows "Anyone with the link" again
    And the page says the change was not saved

  @AC-009
  Scenario: AC-009 share a shiur or a recording
    When Rachel opens her shiur's page and then its recording's page
    Then each has Share, and "Copy link" puts that page's own address on the clipboard

  @AC-010
  Scenario Outline: AC-010 anyone with the link replays it in step
    Given Rachel recorded a session that moves from Genesis 1 to Genesis 2 after ten seconds
    When <who> opens the shared link to the <page> and plays it
    Then the video plays and has an audio track
    And the reader shows Genesis 2 within one second of the tenth second

    Examples:
      | who                               | page          |
      | Ben, signed in                    | shiur page    |
      | someone signed out                | shiur page    |
      | someone signed out                | recording page |

  @AC-011
  Scenario: AC-011 a private shiur looks like one that does not exist
    Given Rachel made her shiur private
    When Ben opens its link
    Then he sees the same not-found page as for an unknown shiur

  @AC-012
  Scenario: AC-012 by keyboard
    When Rachel reaches a visibility choice on "Your shiurim" with Tab, changes it with the arrow keys, and opens Share with Enter
    Then each control shows a visible focus and the saved change is announced politely

  @AC-012
  Scenario: AC-012 in Hebrew
    Given Rachel's interface is in Hebrew
    When she opens her own profile and a shiur page
    Then the headings, the three visibility options, Share and the saved and failed messages are in Hebrew, laid out right to left
