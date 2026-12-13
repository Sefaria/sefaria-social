Feature: Invite people to a session, a chavruta or a shiur, and see who accepted or declined

  @AC-001
  Scenario: AC-001 a room has a kind
    When Rachel starts a room "Bava Metzia 21" as a chavruta
    Then its lobby says "Chavruta", and an older room says "Session"
    And she can change it to a shiur in the room's settings

  @AC-002
  Scenario: AC-002 an invitation is kept with its status
    When Rachel invites "@ben" to the room
    Then Ben has a pending invitation to it, and after he declines, inviting him again makes it pending again

  @AC-003
  Scenario: AC-003 the invitee answers in Activity
    Given Ben has a pending invitation to the chavruta "Bava Metzia 21"
    When he opens Activity
    Then he sees "Rachel invited you to the chavruta Bava Metzia 21" with Join and Decline
    When he presses Decline
    Then the row says "Declined" and he is not in the room

  @AC-003
  Scenario: AC-003 Join accepts and enters
    When Ben presses Join on the invitation
    Then he is a member of the room, in it, and the invitation is accepted

  @AC-004
  Scenario: AC-004 joining by the link accepts
    Given Ben has a pending invitation
    When he joins the room from its link
    Then his invitation is accepted

  @AC-005
  Scenario: AC-005 the inviter sees the answers
    Given Rachel invited Ben and Dina, and Ben accepted
    When Rachel opens Invite people
    Then she sees Ben "Accepted" and Dina "Waiting"
    And another member who invited nobody sees no list

  @AC-006
  Scenario: AC-006 only the invitee answers
    When Dina tries to accept Ben's invitation
    Then she is answered 404, and Ben's invitation is unchanged
    And deleting the room or Ben's account removes the invitation

  @AC-007
  Scenario: AC-007 keyboard and languages
    When Ben tabs to the invitation in Hebrew
    Then the buttons are named with the room's title in Hebrew, and the answer is announced
