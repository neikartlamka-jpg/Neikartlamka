import { useQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { useApi } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { usePlace } from "../lib/place";
import { ProductRail } from "./product-rail";

/** "Buy again": things this customer had delivered before. Signed-in customers with past orders only; hidden otherwise. */
export function BuyAgain() {
  const t = useT();
  const api = useApi();
  const { me, loading } = useAuth();
  const { point, ready } = usePlace();
  const query = useQuery({
    queryKey: ["engagement.buyAgain", point],
    queryFn: () => api.engagement.buyAgain({ limit: 12, point }),
    enabled: Boolean(me) && !loading && ready,
  });
  if (!me) return null;
  return <ProductRail title={t("app.buyAgain.title")} items={query.data ?? []} />;
}
