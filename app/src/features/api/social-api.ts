// What the social pages need from the API (specs 023–026), behind one interface like rooms-api.ts and feed-api.ts: the
// surface builds it from the host (host.config.apiOrigin, host.viewer.identityToken()); component tests give a fake.
import { createContext, useContext } from "react";
import { z } from "zod";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import {
  createApiClient,
  type MyProfile,
  type NotificationList,
  type Post,
  type PostWithReplies,
  type Profile,
  type ProfileWithPosts,
  type Reply,
  type Timeline,
  type paths,
} from "@sefaria-social/api-client";
import { useHost } from "~/features/host/host-context";

export type {
  MyProfile,
  Notification,
  NotificationList,
  Post,
  PostWithReplies,
  Profile,
  ProfileWithPosts,
  Reply,
  Timeline,
} from "@sefaria-social/api-client";

export type TimelineTab = "following" | "everyone";

/** An API error the interface can name: the server's stable code and the HTTP status. */
export class SocialApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`social API answered ${status} ${code}`);
    this.name = "SocialApiError";
  }
}

export interface SocialApi {
  timeline(tab: TimelineTab, before?: string): Promise<Timeline>;
  createPost(input: {
    body: string;
    ref?: string;
    asProfileId?: string;
    quotedPostId?: string;
    /** A room, broadcast or recording shown as a card (spec 055). */
    embed?: { kind: "room" | "broadcast" | "recording"; id: string };
  }): Promise<Post>;
  getPost(postId: string): Promise<PostWithReplies>;
  deletePost(postId: string): Promise<void>;
  reply(postId: string, body: string): Promise<Reply>;
  deleteReply(replyId: string): Promise<void>;
  react(postId: string, on: boolean): Promise<{ reacted: boolean; reactionCount: number }>;
  repost(postId: string, on: boolean): Promise<{ reposted: boolean; repostCount: number }>;
  me(): Promise<MyProfile>;
  updateMe(input: { name?: string; bio?: string; handle?: string }): Promise<MyProfile>;
  profile(profileId: string): Promise<ProfileWithPosts>;
  suggested(): Promise<Profile[]>;
  follow(profileId: string, on: boolean): Promise<{ following: boolean; followers: number }>;
  notifications(): Promise<NotificationList>;
  readNotifications(): Promise<void>;
  /** Accept an invitation to a room (spec 100): joins it and answers the room as joining does. */
  acceptInvitation(invitationId: string): Promise<InvitedRoom>;
  /** Decline an invitation to a room (spec 100). */
  declineInvitation(invitationId: string): Promise<void>;
  /** The live state of posted rooms, broadcasts and recordings (spec 056); public, sent without a token. */
  liveStatus(ids: string[]): Promise<LiveStatus[]>;
  /** A person's published Claude assets (spec 063), or where they are while Sefaria stores the assets (spec 114); public. */
  profileAssets(profileId: string): Promise<PublicClaudeAsset[] | AssetsOnVoices>;
  /** The viewer's own Claude assets, hidden ones marked (spec 060). */
  myAssets(): Promise<MyClaudeAsset[]>;
  /** Save an HTML file (spec 060): the saved asset, or the problems that kept it from being saved. */
  saveAsset(html: string): Promise<{ ok: true; asset: MyClaudeAsset } | { ok: false; problems: ClaudeAssetProblem[] }>;
  /** Publish (the current version) or unpublish one of the viewer's assets (spec 062). */
  publishAsset(assetId: string, on: boolean): Promise<void>;
  /** An unlisted or public shiur with its recordings and pinned assets (spec 063); public. */
  shiur(shiurId: string): Promise<Shiur>;
  /** A person's public shiurim, newest first (spec 079); public. */
  profileShiurim(profileId: string): Promise<ProfileShiur[]>;
  /** The viewer's own shiurim, private ones included (spec 079). */
  myShiurim(): Promise<MyShiur[]>;
  /** The owner changes a shiur's title and/or visibility (spec 079). */
  updateShiur(shiurId: string, patch: { title?: string; visibility?: ShiurVisibility }): Promise<void>;
}

/** Claude assets and shiurim (specs 060–063). */
export type MyClaudeAsset =
  paths["/api/v1/claude-assets"]["get"]["responses"][200]["content"]["application/json"]["assets"][number];
export type PublicClaudeAsset =
  paths["/api/v1/profiles/{profileId}/claude-assets"]["get"]["responses"][200]["content"]["application/json"]["assets"][number];

/** An address on Voices to link to; anything that is not a web address is none. */
const voicesLink = z
  .url({ protocol: /^https?$/ })
  .nullable()
  .catch(null);
const voicesSchema = z.object({ profileUrl: voicesLink, ownProfileUrl: voicesLink });
/** Sefaria stores the assets (spec 114): the person's on Voices, if the address is known, and the signed-in person's own. */
export interface AssetsOnVoices {
  voices: z.infer<typeof voicesSchema>;
}
export type ClaudeAssetProblem =
  paths["/api/v1/claude-assets"]["post"]["responses"][422]["content"]["application/json"]["problems"][number];
export type Shiur = paths["/api/v1/shiurim/{shiurId}"]["get"]["responses"][200]["content"]["application/json"];

/**
 * What Activity uses of the room an accepted invitation answers (spec 100): which room, the caller's role and whether it offers
 * calls; parsed before use, since it decides where the person is taken and whether a call is joined.
 */
const invitedRoomSchema = z.object({
  id: z.uuid(),
  role: z.enum(["owner", "member"]),
  calls: z.object({ available: z.boolean() }),
});
export type InvitedRoom = z.infer<typeof invitedRoomSchema>;

/**
 * A room_invite's invitation (spec 100), parsed before Activity answers it by id; one that does not parse is shown as an
 * invitation from before spec 100 (a Join to the lobby), not as an answer.
 */
const notificationInvitationSchema = z.object({ id: z.uuid(), status: z.enum(["pending", "accepted", "declined"]) });

export type ProfileShiur =
  paths["/api/v1/profiles/{profileId}/shiurim"]["get"]["responses"][200]["content"]["application/json"]["shiurim"][number];
export type MyShiur = paths["/api/v1/shiurim"]["get"]["responses"][200]["content"]["application/json"]["shiurim"][number];
export type ShiurVisibility = MyShiur["visibility"];

const recordingsSchema = z.array(
  z.looseObject({ id: z.string(), startedAt: z.string(), durationMs: z.number().nullable(), title: z.string().nullable() }),
);
const shiurListSchema = z.looseObject({
  shiurim: z.array(z.looseObject({ id: z.string(), title: z.string(), createdAt: z.string(), recordings: recordingsSchema })),
});
const myShiurListSchema = z.looseObject({
  shiurim: z.array(
    z.looseObject({
      id: z.string(),
      title: z.string(),
      createdAt: z.string(),
      recordings: recordingsSchema,
      visibility: z.enum(["private", "unlisted", "public"]),
    }),
  ),
});

/** One posted session's live state (spec 056). */
export type LiveStatus = paths["/api/v1/live"]["get"]["responses"][200]["content"]["application/json"][number];

type Answer<T> = { data?: T; error?: unknown; response: Response };

function unwrap<T>(r: Answer<T>): T {
  if (r.data !== undefined && r.response.ok) return r.data;
  const code = (r.error as { error?: { code?: string } } | undefined)?.error?.code ?? "unknown";
  throw new SocialApiError(r.response.status, code);
}

function ok(r: { error?: unknown; response: Response }): void {
  if (r.response.ok) return;
  const code = (r.error as { error?: { code?: string } } | undefined)?.error?.code ?? "unknown";
  throw new SocialApiError(r.response.status, code);
}

export function createSocialApi(host: SurfaceHost): SocialApi {
  const c = createApiClient({
    baseUrl: host.config.apiOrigin,
    getToken: async () => (host.viewer.get() ? host.viewer.identityToken().catch(() => null) : null),
    correlationId: () => crypto.randomUUID(),
  });
  // The live read is public (spec 056): no token, so the browser can keep and revalidate the answer by its ETag.
  const open = createApiClient({ baseUrl: host.config.apiOrigin, getToken: async () => null });
  return {
    async liveStatus(ids) {
      return unwrap(await open.GET("/api/v1/live", { params: { query: { ids: ids.join(",") } } }));
    },
    async timeline(tab, before) {
      return unwrap(await c.GET("/api/v1/timeline", { params: { query: { tab, ...(before ? { before } : {}) } } }));
    },
    async createPost(input) {
      return unwrap(await c.POST("/api/v1/posts", { body: input }));
    },
    async getPost(postId) {
      return unwrap(await c.GET("/api/v1/posts/{postId}", { params: { path: { postId } } }));
    },
    async deletePost(postId) {
      ok(await c.DELETE("/api/v1/posts/{postId}", { params: { path: { postId } } }));
    },
    async reply(postId, body) {
      return unwrap(await c.POST("/api/v1/posts/{postId}/replies", { params: { path: { postId } }, body: { body } }));
    },
    async deleteReply(replyId) {
      ok(await c.DELETE("/api/v1/replies/{replyId}", { params: { path: { replyId } } }));
    },
    async react(postId, on) {
      const init = { params: { path: { postId } } };
      return unwrap(
        on ? await c.PUT("/api/v1/posts/{postId}/reaction", init) : await c.DELETE("/api/v1/posts/{postId}/reaction", init),
      );
    },
    async repost(postId, on) {
      const init = { params: { path: { postId } } };
      return unwrap(
        on ? await c.PUT("/api/v1/posts/{postId}/repost", init) : await c.DELETE("/api/v1/posts/{postId}/repost", init),
      );
    },
    async me() {
      return unwrap(await c.GET("/api/v1/profiles/me"));
    },
    async updateMe(input) {
      return unwrap(await c.PATCH("/api/v1/profiles/me", { body: input }));
    },
    async profile(profileId) {
      return unwrap(await c.GET("/api/v1/profiles/{profileId}", { params: { path: { profileId } } }));
    },
    async suggested() {
      return unwrap(await c.GET("/api/v1/profiles", { params: { query: { suggested: "1" } } })).profiles;
    },
    async follow(profileId, on) {
      const init = { params: { path: { profileId } } };
      return unwrap(
        on
          ? await c.PUT("/api/v1/profiles/{profileId}/follow", init)
          : await c.DELETE("/api/v1/profiles/{profileId}/follow", init),
      );
    },
    async notifications() {
      const list = unwrap(await c.GET("/api/v1/notifications"));
      return {
        ...list,
        notifications: list.notifications.map((n) => {
          const invitation = notificationInvitationSchema.safeParse(n.invitation);
          return { ...n, invitation: invitation.success ? invitation.data : null };
        }),
      };
    },
    async readNotifications() {
      ok(await c.POST("/api/v1/notifications/read"));
    },
    async acceptInvitation(invitationId) {
      const r = await c.POST("/api/v1/invitations/{invitationId}/accept", { params: { path: { invitationId } } });
      const room = invitedRoomSchema.safeParse(unwrap(r));
      if (!room.success) throw new SocialApiError(r.response.status, "response.invalid");
      return room.data;
    },
    async declineInvitation(invitationId) {
      ok(await c.POST("/api/v1/invitations/{invitationId}/decline", { params: { path: { invitationId } } }));
    },
    async profileAssets(profileId) {
      const r = await open.GET("/api/v1/profiles/{profileId}/claude-assets", { params: { path: { profileId } } });
      const { assets, voices } = unwrap(r);
      return voices === undefined ? assets : { voices: voicesSchema.parse(voices) };
    },
    async myAssets() {
      return unwrap(await c.GET("/api/v1/claude-assets")).assets;
    },
    async saveAsset(html) {
      const r = await c.POST("/api/v1/claude-assets", { body: { html } });
      if (r.response.status === 422) {
        const refused = r.error as { problems?: ClaudeAssetProblem[] } | undefined;
        return { ok: false, problems: refused?.problems ?? [] };
      }
      const saved = unwrap(r);
      if (!("asset" in saved)) throw new SocialApiError(r.response.status, "unexpected");
      return { ok: true, asset: { ...saved.asset, hidden: false } };
    },
    async publishAsset(assetId, on) {
      const init = { params: { path: { assetId } } };
      ok(
        on
          ? await c.POST("/api/v1/claude-assets/{assetId}/publish", { ...init, body: {} })
          : await c.POST("/api/v1/claude-assets/{assetId}/unpublish", init),
      );
    },
    async shiur(shiurId) {
      return unwrap(await open.GET("/api/v1/shiurim/{shiurId}", { params: { path: { shiurId } } }));
    },
    async profileShiurim(profileId) {
      const body = unwrap(await open.GET("/api/v1/profiles/{profileId}/shiurim", { params: { path: { profileId } } }));
      return shiurListSchema.parse(body).shiurim as ProfileShiur[];
    },
    async myShiurim() {
      return myShiurListSchema.parse(unwrap(await c.GET("/api/v1/shiurim"))).shiurim as MyShiur[];
    },
    async updateShiur(shiurId, patch) {
      unwrap(await c.PATCH("/api/v1/shiurim/{shiurId}", { params: { path: { shiurId } }, body: patch }));
    },
  };
}

/** Lets tests provide the API; the surface leaves it empty and gets one built from the host. */
export const SocialApiContext = createContext<SocialApi | null>(null);

const built = new WeakMap<SurfaceHost, SocialApi>();

/** The social API for this host, or null in standalone mode with nothing provided. */
export function useSocialApi(): SocialApi | null {
  const provided = useContext(SocialApiContext);
  const host = useHost();
  if (provided) return provided;
  if (!host) return null;
  let api = built.get(host);
  if (!api) {
    api = createSocialApi(host);
    built.set(host, api);
  }
  return api;
}
