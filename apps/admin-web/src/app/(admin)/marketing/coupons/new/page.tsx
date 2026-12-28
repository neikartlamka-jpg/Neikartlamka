import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { CouponForm } from "@/components/marketing/coupon-form";
import { PageHeader } from "@/components/ui";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.coupons.create") };

/** The create-coupon page (the shell's "Create coupon" quick action opens it). */
export default async function NewCouponPage() {
  await requirePermission("marketing.manage");
  const lookups = await (await userApi()).admin.marketingLookups({});
  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={ta("admin.coupons.create")}
        description={ta("admin.coupons.form.newDesc")}
        crumbs={[{ label: routeTitle("coupons"), href: "/marketing/coupons" }]}
        meta={<HelpLink article="coupons" topic={routeTitle("coupons")} />}
      />
      <CouponForm lookups={lookups} />
    </div>
  );
}
