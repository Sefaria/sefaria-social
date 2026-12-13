CREATE TABLE "room_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"invitee_user_id" bigint NOT NULL,
	"inviter_user_id" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "room_invitations_status_check" CHECK ("room_invitations"."status" in ('pending', 'accepted', 'declined'))
);
--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "kind" text DEFAULT 'session' NOT NULL;--> statement-breakpoint
ALTER TABLE "room_invitations" ADD CONSTRAINT "room_invitations_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "room_invitations_room_invitee_idx" ON "room_invitations" USING btree ("room_id","invitee_user_id");--> statement-breakpoint
CREATE INDEX "room_invitations_invitee_idx" ON "room_invitations" USING btree ("invitee_user_id");--> statement-breakpoint
CREATE INDEX "room_invitations_inviter_idx" ON "room_invitations" USING btree ("inviter_user_id");--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_kind_check" CHECK ("rooms"."kind" in ('session', 'chavruta', 'shiur'));