import type { ApiClient } from "@toumun/api-client";
import type {
  AdminGlobalSearch,
  AdminNote as ContractNote,
  ExportFormat as ContractExportFormat,
  ExportRow,
  NOTE_ENTITY_TYPES,
  REVEAL_ENTITY_TYPES,
  REVEAL_FIELDS,
  SavedView as ContractSavedView,
} from "@toumun/contracts";

/**
 * The Phase 2 core admin procedures (packages/contracts/src/admin-core.ts): who am I, global search, logged PII
 * reveal, saved table views, internal notes, approvals, audit and exports. Works with the server client
 * (`core(await userApi())`) and the browser client (`core(clientApi)`).
 */
export const core = (api: ApiClient) => api.admin;

export type GlobalSearchResult = AdminGlobalSearch;
export type RevealEntity = (typeof REVEAL_ENTITY_TYPES)[number];
export type RevealField = (typeof REVEAL_FIELDS)[number];
export type NoteEntity = (typeof NOTE_ENTITY_TYPES)[number];
export type SavedView = ContractSavedView;
export type AdminNote = ContractNote;
export type ExportFormat = ContractExportFormat;
export type ExportJob = ExportRow;

/** Lists come back either bare or as `{ items }`; take either. */
export const itemsOf = <T>(r: T[] | { items: T[] } | null | undefined): T[] =>
  Array.isArray(r) ? r : (r?.items ?? []);

/** Where each kind of search hit opens. */
export const searchHref = {
  order: (id: string) => `/orders/${id}`,
  product: (id: string) => `/products/${id}`,
  seller: (id: string) => `/sellers/${id}`,
  customer: (id: string) => `/customers/${id}`,
};

export const emptySearch = (): GlobalSearchResult => ({
  orders: [],
  products: [],
  sellers: [],
  customers: [],
});
