import type { ApiClient } from "@toumun/api-client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createClient } from "./api-client-factory";
import { useAuth } from "./auth-context";

const ApiContext = createContext<ApiClient | null>(null);

export function ApiProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const client = useMemo(() => createClient(token), [token]);
  return <ApiContext value={client}>{children}</ApiContext>;
}

export function useApi(): ApiClient {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error("useApi outside ApiProvider");
  return ctx;
}
