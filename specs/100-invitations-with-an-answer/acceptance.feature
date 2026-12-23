Feature: An invited person accepts or declines an invitation to a room, and the inviter sees who answered

  Background:
    Given Rachel owns the room "Bava Metzia 21"
    And Dov is a member of it
    And Miriam and Noa have accounts and are not members

  @AC-001
  Scenario: Inviting by handle keeps a pending invitation
    When Rachel invites "@miriam" to the room
    Then Miriam has one invitation to the room with the status pending
    And it is still there three days later

  @AC-001
  Scenario: An email that belongs to an account keeps a pending invitation
    When Rachel invites the email address of Noa's account
    Then Noa has one invitation to the room with the status pending

  @AC-001
  Scenario: Inviting again after a decline makes it pending again
    Given Dov invited Miriam and she declined
    When Rachel invites "@miriam" to the room
    Then Miriam still has one invitation to the room
    And its status is pending and its inviter is Rachel

  @AC-001
  Scenario: A member gets no invitation
    When Rachel invites "@dov" to the room
    Then the answer for that entry is "member"
    And Dov has no invitation to the room

  @AC-002
  Scenario: Join from Activity accepts and enters the room
    Given Rachel invited Miriam
    When Miriam opens Activity and presses Join beside the invitation
    Then Miriam is a member of the room and is in it, without pressing Join in the lobby
    And the invitation in Activity says "Accepted" and has no buttons

  @AC-002
  Scenario: Decline from Activity answers without joining
    Given Rachel invited Miriam
    When Miriam opens Activity and presses Decline beside the invitation
    Then Miriam is not a member of the room
    And the invitation in Activity says "Declined" and has no buttons

  @AC-003
  Scenario: Joining by the room's link accepts a pending invitation
    Given Rachel invited Miriam
    When Miriam opens the room's link and joins from the lobby
    Then her invitation's status is accepted

  @AC-003
  Scenario: Joining by the room's link accepts a declined invitation
    Given Rachel invited Miriam and she declined
    When Miriam opens the room's link and joins from the lobby
    Then her invitation's status is accepted

  @AC-004
  Scenario: The owner sees every invitation to the room
    Given Rachel invited Miriam and Dov invited Noa by handle
    And Miriam declined
    When Rachel opens Invite people in the lobby
    Then she sees Miriam as Declined with the time of the answer
    And she sees Noa as Waiting

  @AC-004
  Scenario: Another member sees only the invitations they sent
    Given Rachel invited Miriam and Dov invited Noa by handle
    When Dov opens Invite people in the lobby
    Then he sees Noa as Waiting
    And he does not see Miriam

  @AC-004
  Scenario: The list is read again after a send
    Given Rachel has Invite people open
    When she sends an invitation to "@noa"
    Then Noa appears in the list as Waiting

  @AC-004
  Scenario: A member who sent none sees no list
    Given Rachel invited Miriam
    And Avi is a member who has invited nobody
    When Avi opens Invite people in the lobby
    Then no list of invited people is shown

  @AC-005
  Scenario: An invitation made from an email is not listed while unanswered or declined
    Given Rachel invited the email address of Noa's account
    When Rachel opens Invite people in the lobby
    Then Noa is not in the list
    When Noa declines the invitation
    Then Noa is still not in Rachel's list

  @AC-005
  Scenario: An invitation made from an email is listed once accepted
    Given Rachel invited the email address of Noa's account
    When Noa accepts the invitation
    Then Rachel sees Noa as Accepted in the list

  @AC-006
  Scenario: Only the invitee can answer
    Given Rachel invited Miriam
    When Dov sends the accept request for Miriam's invitation
    Then the answer is 404 "invitation.not_found"
    And an accept request for an id that does not exist is also 404 "invitation.not_found"

  @AC-006
  Scenario: Answers are idempotent, and a decline can be reversed but an accept cannot
    Given Rachel invited Miriam
    When Miriam declines twice
    Then both answers are 204 and the status is declined
    When Miriam accepts twice
    Then both answers are the room and the status is accepted
    When Miriam declines
    Then the answer is 409 "invitation.already_accepted" and the status is accepted

  @AC-007
  Scenario: The invitations endpoint answers what the caller may see
    Given Rachel invited Miriam and Dov invited Noa by handle
    When Dov requests the room's invitations
    Then the answer has one invitation with Noa's id, handle and name, the status pending and when it was sent
    When Rachel requests the room's invitations
    Then the answer has both

  @AC-007
  Scenario: A person who is not a member cannot read a room's invitations
    When Miriam requests the room's invitations
    Then the answer is 404 "room.not_found"
    And a request for a room that does not exist is also 404 "room.not_found"

  @AC-008
  Scenario: Deleting the room deletes its invitations
    Given Rachel invited Miriam
    When Rachel deletes the room
    Then no invitation to that room remains

  @AC-008
  Scenario: Deleting a user deletes the invitations they sent and received
    Given Rachel invited Miriam and Miriam, in a room of her own, invited Dov
    When the user-deleted webhook arrives for Miriam
    Then neither invitation remains

  @AC-009
  Scenario: Join and Decline by keyboard, named by the room
    Given Rachel invited Miriam
    When Miriam reaches the invitation in Activity with the Tab key
    Then the buttons are named "Join Bava Metzia 21" and "Decline Bava Metzia 21"
    When she presses Enter on Decline
    Then a polite live region announces that the invitation was declined

  @AC-009
  Scenario: Hebrew
    Given Miriam's interface language is Hebrew and Rachel invited her
    When Miriam opens Activity
    Then the buttons, the statuses and the announcement are in Hebrew and laid out right to left
    And Rachel, in Hebrew, sees the statuses in the lobby's list in Hebrew
