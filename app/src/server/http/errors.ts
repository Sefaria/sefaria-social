// API errors: a status and a stable code the client can switch on. The message is static and never echoes input.
export type ErrorCode =
  | "auth.missing_token"
  | "auth.invalid_token"
  | "auth.user_deleted"
  | "auth.unavailable"
  | "webhook.bad_signature"
  | "webhook.unavailable"
  | "request.invalid"
  | "request.too_large"
  | "request.range_not_satisfiable"
  | "recording.not_processed"
  | "recording.no_transcript"
  | "request.rate_limited"
  | "method.not_allowed"
  | "room.not_found"
  | "room.forbidden"
  | "room.owner_cannot_leave"
  | "invitation.not_found"
  | "invitation.already_accepted"
  | "schedule.not_found"
  | "calendar.feed_not_found"
  | "calendar.unavailable"
  | "calendar.not_connected"
  | "call.unavailable"
  | "call.removed"
  | "call.participant_not_found"
  | "recording.not_found"
  | "recording.forbidden"
  | "recording.unavailable"
  | "recording.already_running"
  | "recording.not_recording"
  | "recording.out_of_order"
  | "recording.too_large"
  | "broadcast.not_found"
  | "broadcast.forbidden"
  | "broadcast.already_live"
  | "broadcast.unavailable"
  | "room.relay_unavailable"
  | "post.not_found"
  | "post.forbidden"
  | "embed.not_found"
  | "reply.not_found"
  | "reply.forbidden"
  | "profile.not_found"
  | "profile.handle_invalid"
  | "profile.handle_taken"
  | "invite.rate_limited"
  | "follow.self"
  | "asset.not_found"
  | "asset.daily_limit"
  | "asset.refs_unavailable"
  | "asset.not_verified"
  | "shiur.not_found"
  | "auth.mcp_not_allowed"
  | "internal";

const MESSAGES: Record<ErrorCode, string> = {
  "auth.missing_token": "Sign in to continue.",
  "auth.invalid_token": "The identity token is not valid.",
  "auth.user_deleted": "This account was deleted.",
  "auth.unavailable": "Identity cannot be checked right now.",
  "webhook.bad_signature": "The webhook signature is not valid.",
  "webhook.unavailable": "The webhook receiver is not configured.",
  "request.invalid": "The request does not match the API schema.",
  "request.too_large": "The request body is too large.",
  "request.range_not_satisfiable": "The requested range is outside the file.",
  "recording.not_processed": "The recording is still being processed.",
  "recording.no_transcript": "The recording has no transcript yet.",
  "request.rate_limited": "Too many requests; try again shortly.",
  "method.not_allowed": "This method is not allowed on this route.",
  "room.not_found": "Room not found.",
  "room.forbidden": "Only the room's owner can do that.",
  "room.owner_cannot_leave": "The owner cannot leave their own room; delete it instead.",
  "invitation.not_found": "Invitation not found.",
  "invitation.already_accepted": "This invitation was accepted; leave the room instead.",
  "schedule.not_found": "This room has no time set.",
  "calendar.feed_not_found": "Calendar feed not found.",
  "calendar.unavailable": "Google Calendar is not available on this server.",
  "calendar.not_connected": "Google Calendar is not connected.",
  "call.unavailable": "Calls are not available right now.",
  "call.removed": "The room's owner removed you from this call. You can join again later.",
  "call.participant_not_found": "That person is not in this call.",
  "recording.not_found": "Recording not found.",
  "recording.forbidden": "Only the recording's owner or the room's owner can do that.",
  "recording.unavailable": "Recording is not available right now.",
  "recording.already_running": "This room is already being recorded.",
  "recording.not_recording": "This recording has finished.",
  "recording.out_of_order": "This upload does not continue the recording.",
  "recording.too_large": "The recording has reached its size limit.",
  "broadcast.not_found": "Broadcast not found.",
  "broadcast.forbidden": "Only the broadcast's host can do that.",
  "broadcast.already_live": "This room is already broadcasting.",
  "broadcast.unavailable": "Broadcasts are not available right now.",
  "room.relay_unavailable": "Following in rooms is not available right now.",
  "post.not_found": "Post not found.",
  "post.forbidden": "Only the post's author can do that.",
  "embed.not_found": "That room, broadcast or recording does not exist.",
  "reply.not_found": "Reply not found.",
  "reply.forbidden": "Only the reply's author can do that.",
  "profile.not_found": "Profile not found.",
  "profile.handle_invalid": "A handle is 3 to 30 letters a–z, digits or _, starting with a letter.",
  "profile.handle_taken": "That handle is taken.",
  "invite.rate_limited": "Too many invitations in the last hour. Try again later.",
  "follow.self": "You cannot follow yourself.",
  "asset.not_found": "Asset not found.",
  "asset.daily_limit": "You have saved the most assets allowed in 24 hours. Try again tomorrow.",
  "asset.refs_unavailable": "Sefaria cannot check the asset's refs right now. Nothing was saved; try again shortly.",
  "asset.not_verified": "Publishing an asset needs a verified profile.",
  "shiur.not_found": "Shiur not found.",
  "auth.mcp_not_allowed": "A token issued through the Sefaria connector can only save assets.",
  internal: "Something went wrong.",
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    /** Response headers for this error, for example `retry-after` on a 429. Never secrets. */
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(MESSAGES[code]);
    this.name = "ApiError";
  }
}

export const errorBody = (code: ErrorCode) => ({ error: { code, message: MESSAGES[code] } });
