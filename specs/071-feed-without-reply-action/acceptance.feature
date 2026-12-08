Feature: Post cards in the feed no longer show the reply action

  @AC-001
  Scenario: AC-001 a card in the feed has no reply action
    Given a post with two replies in the feed's timeline
    When the learner looks at its card in the Following tab and in the For you tab
    Then the card shows no reply icon, count or link, and still shows repost, quote, Yasher koach and share in that order

  @AC-001
  Scenario: AC-001 a card on a profile has no reply action
    Given a profile with a post that has a reply
    When a viewer opens the profile
    Then the post's card shows no reply icon, count or link

  @AC-002
  Scenario: AC-002 the post page keeps its replies
    Given a post with one reply
    When the learner opens its page and sends a reply
    Then the page shows the reply count, both replies oldest first and the reply box, and the count goes up at once

  @AC-003
  Scenario: AC-003 the time on a card still leads to the post
    Given a post with a reply in the feed's timeline
    When the learner presses the time on its card
    Then the post's page opens with its replies
