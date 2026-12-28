import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { KYC_DOC_TYPES, REQUIRED_KYC_DOCS, type KycDocType } from "@toumun/contracts";
import { Badge, Button, Card, Notice, Text, gutter, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";
import { UploadError, pickImages, uploadKycDoc } from "../../src/lib/upload";

const LABEL: Record<KycDocType, string> = {
  pan: ts("seller.onboarding.doc.pan"),
  gst_certificate: ts("seller.onboarding.doc.gstCertificate"),
  shop_photo: ts("seller.onboarding.doc.shopPhoto"),
  owner_photo: ts("seller.onboarding.doc.ownerPhoto"),
  address_proof: ts("seller.onboarding.doc.addressProof"),
  fssai: ts("seller.onboarding.doc.fssai"),
};

export default function Documents() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const onboarding = useOnboardingState();
  const [busy, setBusy] = useState<KycDocType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const docs = onboarding.data?.docs ?? [];

  async function upload(docType: KycDocType) {
    if (!token) return;
    setError(null);
    setBusy(docType);
    try {
      const picked = await pickImages(1);
      if (!picked || picked.length === 0) return;
      const asset = picked[0];
      if (!asset) return;
      await uploadKycDoc(docType, asset, token);
      await queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] });
    } catch (e) {
      setError(e instanceof UploadError ? e.message : ts("seller.onboarding.uploadFailed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Notice tone="info">{ts("seller.onboarding.docsIntroApp")}</Notice>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {KYC_DOC_TYPES.map((docType) => {
        const existing = docs.find((d) => d.docType === docType);
        const required = (REQUIRED_KYC_DOCS as readonly string[]).includes(docType);
        return (
          <Card key={docType} style={styles.card}>
            <View style={styles.row}>
              <Text variant="label" style={styles.flex}>
                {LABEL[docType]}
              </Text>
              {required ? <Badge tone="neutral">{ts("seller.onboarding.required")}</Badge> : null}
              {existing ? <Badge tone={existing.status === "approved" ? "success" : existing.status === "rejected" ? "danger" : "info"}>{existing.status}</Badge> : null}
            </View>
            {existing?.rejectReason ? (
              <Text variant="bodySm" tone="danger">
                {existing.rejectReason}
              </Text>
            ) : null}
            <Button
              title={existing ? ts("seller.onboarding.replacePhoto") : ts("seller.onboarding.uploadPhoto")}
              variant="secondary"
              size="sm"
              loading={busy === docType}
              disabled={busy !== null}
              onPress={() => void upload(docType)}
            />
          </Card>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(4) },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
});
