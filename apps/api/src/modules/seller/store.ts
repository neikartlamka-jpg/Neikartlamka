import { sql } from "drizzle-orm";
import type { ShopStore } from "@toumun/contracts";
import type { Db } from "../../db";
import { badRequest, os, sellerCan } from "../../orpc";

type StoreDb = {
  name: string; tagline: string | null; story: string | null; whatsapp_phone: string | null; cover_photo_key: string | null;
  logo_key: string | null; owner_photo_key: string | null;
};
const COLS = sql`name, tagline, story, whatsapp_phone, cover_photo_key, logo_key, owner_photo_key`;
const toShop = (r: StoreDb): ShopStore => ({
  name: r.name,
  tagline: r.tagline,
  story: r.story,
  whatsappPhone: r.whatsapp_phone,
  coverImageKey: r.cover_photo_key,
  logoKey: r.logo_key,
  ownerPhotoKey: r.owner_photo_key,
});

/** A photo key is accepted only if this person uploaded it through the media pipeline. */
async function assertOwnUpload(db: Db, key: string, userId: string) {
  const owned = await db.execute<{ n: number }>(sql`select count(*)::int as n from media where storage_key = ${key} and uploaded_by = ${userId}`);
  if (!owned.rows[0]!.n) throw badRequest("That photo didn't upload properly. Please add it again.");
}

const get = os.store.get.use(sellerCan("settings")).handler(async ({ context }) => {
  const r = await context.db.execute<StoreDb>(sql`select ${COLS} from stores where id = ${context.storeId}`);
  return toShop(r.rows[0]!);
});

const update = os.store.update.use(sellerCan("settings")).handler(async ({ input, context }) => {
  const { db, storeId, user } = context;
  if (input.coverImageKey) await assertOwnUpload(db, input.coverImageKey, user.id);
  if (input.logoKey) await assertOwnUpload(db, input.logoKey, user.id);
  // logoKey: undefined keeps the logo, null removes it, a key replaces it.
  const keepLogo = input.logoKey === undefined;
  await db.execute(sql`
    update stores set tagline = ${input.tagline}, story = ${input.story}, whatsapp_phone = ${input.whatsappPhone},
      cover_photo_key = coalesce(${input.coverImageKey}, cover_photo_key),
      logo_key = case when ${keepLogo} then logo_key else ${input.logoKey ?? null} end, updated_at = now()
    where id = ${storeId}`);
  const keys = [input.coverImageKey, input.logoKey].filter((k): k is string => Boolean(k));
  for (const key of keys) await db.execute(sql`update media set owner_type = 'store', owner_id = ${storeId} where storage_key = ${key}`);
  const r = await db.execute<StoreDb>(sql`select ${COLS} from stores where id = ${storeId}`);
  return toShop(r.rows[0]!);
});

export const storeRouter = { get, update };
