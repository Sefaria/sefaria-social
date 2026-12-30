ALTER TABLE "shiur_assets" DROP CONSTRAINT "shiur_assets_asset_id_assets_id_fk";
--> statement-breakpoint
ALTER TABLE "shiur_assets" DROP CONSTRAINT "shiur_assets_version_id_asset_versions_id_fk";
--> statement-breakpoint
ALTER TABLE "shiur_assets" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "shiur_assets" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "shiur_assets" ADD COLUMN "refs" text[];