Feature: Replies come back to feed post cards, behind an on/off switch

  @AC-001
  Scenario: AC-001 a card in the feed shows its reply action again
    Given a post with two replies in the feed's timeline and the feed-replies switch on
    When the learner looks at its card in the Following tab and in the For you tab
    Then the card shows the reply icon and "2 replies" as a link to the post's page, before repost, quote, Yasher koach and share

  @AC-001
  Scenario: AC-001 a card on a profile shows its reply action again
    Given a profile with a post that has a reply and the feed-replies switch on
    When a viewer opens the profile and presses the post's reply action
    Then the post's page opens with its replies and reply box

  @AC-002
  Scenario: AC-002 with nothing configured every switch is on
    Given the server has no SOCIAL_FEATURES_OFF variable
    When the surface asks for the switches
    Then the feed-replies switch is on

  @AC-003
  Scenario: AC-003 the switch hides the reply action without a code change
    Given the server is started with SOCIAL_FEATURES_OFF set to " Feed-Replies "
    When the learner looks at a post card in the feed
    Then the card shows no reply icon, count or link, and its time still opens the post's page

  @AC-004
  Scenario: AC-004 anyone can read the switches, and an unknown name is ignored
    Given the server is started with SOCIAL_FEATURES_OFF set to "no-such-switch,feed-replies"
    When a signed-out client asks GET /api/v1/features
    Then the answer is 200 with feedReplies false, carries no user data and may be cached briefly

  @AC-005
  Scenario: AC-005 the action never flashes before the switches are known
    Given the switches have not been read yet
    When a post card is drawn in a list
    Then it has no reply action until the answer says the switch is on, and if the request fails the action appears

  @AC-006
  Scenario: AC-006 the post page keeps its replies whatever the switch says
    Given the feed-replies switch is off and a post has one reply
    When the learner opens its page and sends a reply
    Then the page shows the reply count, both replies and the reply box, and the count goes up at once
