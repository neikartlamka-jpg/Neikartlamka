import { ta } from "@toumun/i18n/admin";

/** Names of the seller papers (KYC), for the paper viewer and the history ("opened a paper (PAN card)"). */
export const DOC_LABEL: Record<string, string> = {
  pan: ta("admin.kyc.doc.pan"),
  gst_certificate: ta("admin.kyc.doc.gstCertificate"),
  shop_photo: ta("admin.kyc.doc.shopPhoto"),
  owner_photo: ta("admin.kyc.doc.ownerPhoto"),
  address_proof: ta("admin.kyc.doc.addressProof"),
  fssai: ta("admin.kyc.doc.fssai"),
};
