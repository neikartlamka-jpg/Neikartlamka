-- Tracking links (phase3plan.md section 10): orders.track_token now holds the SHA-256 (hex) of the link token, never
-- the token itself (apps/api/src/lib/track-token.ts). Existing plain tokens are hashed in place, so links already
-- shared keep working until the customer next opens the order, when the derived token takes over.
-- Plain tokens were 24 characters of base64url; a hash is 64 hex characters, so this runs once.
UPDATE "orders"
SET "track_token" = encode(sha256(convert_to("track_token", 'UTF8')), 'hex')
WHERE "track_token" IS NOT NULL AND length("track_token") <> 64;
