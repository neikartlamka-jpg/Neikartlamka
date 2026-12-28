import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { SellerReview } from "@toumun/contracts";
import { HelpLink } from "@/components/help-link";
import { SellerRegister } from "@/components/seller-register";
import { PageHeader } from "@/components/ui";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.sellerNew.title") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPLOADABLE = ["draft", "needs_changes", "kyc_pending"];

/**
 * "Register a seller": staff fill in an application for a shopkeeper (owner → business → shop → payout →
 * review & create), then upload the papers. `?id=<sellerId>` opens straight at "Upload papers" for an
 * application that is not approved yet (linked from the approval queue).
 */
export default async function RegisterSellerPage({ searchParams }: PageProps<"/sellers/new">) {
  await requirePermission("sellers.review");
  const sp = await searchParams;
  const id = typeof sp.id === "string" && UUID.test(sp.id) ? sp.id : undefined;
  const api = await userApi();

  if (id) {
    const r = await api.admin.sellerAdmin.review({ id }).catch((): SellerReview | null => null);
    if (!r) notFound();
    return (
      <>
        <PageHeader
          title={ta("admin.sel.reg.papersPageTitle", { shop: r.storeName })}
          description={ta("admin.sel.reg.papersPageDesc")}
          crumbs={[
            { label: ta("admin.route.sellers.title"), href: "/sellers" },
            { label: r.storeName, href: `/sellers/${r.id}` },
          ]}
        />
        <SellerRegister
          localities={[]}
          existing={{
            sellerId: r.id,
            shop: r.storeName,
            phone: r.ownerPhoneMasked,
            canUpload: UPLOADABLE.includes(r.status),
            docs: r.documents.map((d) => ({
              id: d.id,
              docType: d.docType,
              kind: d.kind,
              status: d.status,
            })),
          }}
        />
      </>
    );
  }

  const localities = (await api.location.localities({}).catch(() => []))
    .filter((l) => l.serviceable)
    .map((l) => ({ id: l.id, name: l.name, pincode: l.pincode }));

  return (
    <>
      <PageHeader
        {...routeHeader("sellerNew")}
        meta={<HelpLink article="register-seller" topic={ta("admin.route.sellerNew.title")} />}
      />
      <SellerRegister localities={localities} />
    </>
  );
}
