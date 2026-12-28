import { sql } from "drizzle-orm";
import { parsePointEwkb } from "@toumun/db";
import { os } from "../../orpc";

const localities = os.location.localities.handler(async ({ context: { db } }) => {
  const rows = await db.execute<{ id: string; name: string; pincode: string; point: string; serviceable: boolean }>(sql`
    select l.id, l.name, l.pincode, l.point, p.is_serviceable as serviceable
    from localities l join pincodes p on p.pincode = l.pincode order by l.name`);
  return rows.rows.map((r) => ({ id: r.id, name: r.name, pincode: r.pincode, point: parsePointEwkb(r.point), serviceable: r.serviceable }));
});

const resolvePincode = os.location.resolvePincode.handler(async ({ input, context: { db } }) => {
  const rows = await db.execute<{ pincode: string; locality: string; district: string; state_name: string; centroid: string; is_serviceable: boolean }>(sql`
    select pincode, locality, district, state_name, centroid, is_serviceable from pincodes where pincode = ${input.pincode}`);
  const r = rows.rows[0];
  if (!r) return null;
  return { pincode: r.pincode, locality: r.locality, district: r.district, state: r.state_name, point: parsePointEwkb(r.centroid), serviceable: r.is_serviceable };
});

export const locationRouter = { localities, resolvePincode };
