import { z } from "zod";

const DateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD");

/** Unit group of a product, from its UoM (Pack 5 KG → Kg, Pack 1 L → L) */
export const AnalyticsUnitEnum = z.enum(["Kg", "L", "OTHER"]);
export type AnalyticsUnit = z.infer<typeof AnalyticsUnitEnum>;

export const AnalyticsAccountEnum = z.enum(["PSO", "Komersil"]);
export type AnalyticsAccount = z.infer<typeof AnalyticsAccountEnum>;

export const FlowGranularityEnum = z.enum(["day", "week", "month"]);
export type FlowGranularity = z.infer<typeof FlowGranularityEnum>;

export const StockOriginCategoryEnum = z.enum([
  "Pengadaan",
  "Pengolahan",
  "Antar gudang",
  "Lainnya",
  "Tidak tercatat",
]);
export type StockOriginCategory = z.infer<typeof StockOriginCategoryEnum>;

/**
 * A unit group found in the data. Kg products are shown in Ton (Kg in the stock inbound tree), L products in KL;
 * anything else (Lembar, Unit) keeps its own UoM.
 */
export interface AnalyticsUnitGroup {
  /** Stable key: "Kg", "L" or the UoM itself (e.g. "Lembar") */
  key: string;
  /** "Berat", "Volume" or the UoM */
  label: string;
  /** Base unit of the data: Kg, L or the UoM */
  baseUnit: string;
  /** Unit the values are expressed in: Ton, Kg, KL or the UoM */
  displayUnit: string;
}

// ----- Flow trend (incoming vs outgoing, grouped per unit) -----

export const FlowTrendQuerySchema = z
  .object({
    startDate: DateString,
    endDate: DateString,
    granularity: FlowGranularityEnum.default("month"),
    category: z.string().trim().min(1).optional(),
    account: AnalyticsAccountEnum.optional(),
    /** Inventory uuid to show a single SKU */
    productUuid: z.string().uuid().optional(),
  })
  .refine((q) => q.startDate <= q.endDate, {
    message: "Tanggal mulai tidak boleh setelah tanggal akhir",
    path: ["startDate"],
  });
export type FlowTrendQueryInput = z.infer<typeof FlowTrendQuerySchema>;

export interface FlowInOut {
  in: number;
  out: number;
}

export interface FlowTrendPoint extends FlowInOut {
  /** Start of the period, YYYY-MM-DD in the warehouse timezone */
  period: string;
}

export interface FlowSkuPoint extends FlowInOut {
  period: string;
  productUuid: string;
}

export interface FlowTrendSku {
  productUuid: string;
  sku: string;
  name: string;
}

export interface FlowTrendGroup extends AnalyticsUnitGroup {
  points: FlowTrendPoint[];
  totals: FlowInOut;
  /** Calendar month to date vs the full previous month, same filters */
  thisMonth: FlowInOut;
  lastMonth: FlowInOut;
  skus: FlowTrendSku[];
  /** Per SKU per period, only non-zero rows */
  skuPoints: FlowSkuPoint[];
}

export interface FlowTrendResponse {
  granularity: FlowGranularity;
  groups: FlowTrendGroup[];
  /** Commodity categories available for the category filter */
  categories: string[];
  /** Programs (SPHP, BANTUAN PANGAN) found in product names, also usable as category filter */
  programs: string[];
  /** SKUs with movement in the range (ignores the SKU filter) */
  skuOptions: (FlowTrendSku & { category: string; programs: string[] })[];
}

// ----- Stock inbound grouping: product → folder → sender → stack → lot -----

export interface InboundDocument {
  documentUuid: string;
  documentNumber: string;
  dateDone: string | null;
}

/**
 * Gate line not yet administered: its ERP document is missing or not done, so the goods
 * moved physically but are not in the ERP stock yet
 */
export interface InboundPendingGate {
  gateOperationUuid: string;
  opNumber: string;
  cardType: "IN" | "OUT";
  /** When the gate operation was recorded */
  date: string;
}

export interface InboundLot {
  lotName: string | null;
  /**
   * Share of the stack quantity attributed to this sender, in the product UoM; negative
   * for a pending outgoing gate line
   */
  qty: number;
  /** Same share in the product's display unit */
  displayQty: number;
  documents: InboundDocument[];
  /** Set when the row is a gate line not yet administered instead of ERP stock */
  pendingGate: InboundPendingGate | null;
}

export interface InboundStack {
  locationUuid: string;
  locationName: string;
  displayQty: number;
  lots: InboundLot[];
}

/** Manual folder inside a product, made by dragging senders or lots into it */
export interface InboundFolder {
  uuid: string;
  name: string;
}

export interface InboundGroupSummary {
  /** Stock in the product's display unit */
  displayQty: number;
  /** Share of the product stock, 0–100 */
  sharePct: number;
  senderCount: number;
  stackCount: number;
  lotCount: number;
  /** Latest done date of the incoming documents of its lots */
  lastReceivedAt: string | null;
  /** Part of displayQty from gate lines not yet administered, and how many gates */
  pendingDisplayQty: number;
  pendingGateCount: number;
}

export interface InboundGroup {
  /** null for the senders and lots not in any folder */
  folder: InboundFolder | null;
  summary: InboundGroupSummary;
  senders: InboundSender[];
}

const FolderName = z
  .string()
  .trim()
  .min(1, "Nama folder wajib diisi")
  .max(60, "Nama folder maksimal 60 karakter");

export const CreateStockFolderSchema = z.object({
  productUuid: z.string().uuid("Produk tidak valid"),
  name: FolderName,
});
export type CreateStockFolderInput = z.infer<typeof CreateStockFolderSchema>;

export const RenameStockFolderSchema = z.object({ name: FolderName });
export type RenameStockFolderInput = z.infer<typeof RenameStockFolderSchema>;

/** Moves a whole sender (lotName null) or one of its lots into a folder, or out (folderUuid null) */
export const MoveStockFolderItemSchema = z.object({
  productUuid: z.string().uuid("Produk tidak valid"),
  senderName: z.string().trim().min(1, "Pengirim wajib diisi").max(200),
  lotName: z.string().trim().min(1).max(200).nullable().default(null),
  folderUuid: z.string().uuid("Folder tidak valid").nullable(),
});
export type MoveStockFolderItemInput = z.infer<typeof MoveStockFolderItemSchema>;

export interface InboundSender {
  /** Partner name without its numeric code; "Tidak tercatat" when no document matched */
  name: string;
  originCategory: StockOriginCategory;
  displayQty: number;
  /** Part of displayQty from gate lines not yet administered, and how many gates */
  pendingDisplayQty: number;
  pendingGateCount: number;
  stacks: InboundStack[];
}

export interface InboundProduct {
  productUuid: string;
  sku: string;
  name: string;
  /** Commodity category, e.g. BERAS */
  category: string;
  uom: string;
  unit: AnalyticsUnitGroup;
  /** Physical stock in the product UoM */
  qty: number;
  /** Physical stock (ERP + not yet administered) in the unit group's display unit */
  displayQty: number;
  /** Part of qty / displayQty from gate lines not yet administered (IN − OUT) */
  pendingQty: number;
  pendingDisplayQty: number;
  stackCount: number;
  senderCount: number;
  /** Manual folders in their order, then the senders not in any folder (folder null) */
  groups: InboundGroup[];
}

export interface StockInboundResponse {
  /** Current physical stock per unit group, with the part not yet administered */
  totals: (AnalyticsUnitGroup & { displayQty: number; pendingDisplayQty: number })[];
  stackCount: number;
  productCount: number;
  products: InboundProduct[];
}

export const StockInboundExportQuerySchema = z.object({
  /** Same search as the grouping tree: product, folder, sender, stack, lot, document or gate */
  search: z.string().trim().max(100).optional(),
});
export type StockInboundExportQueryInput = z.infer<
  typeof StockInboundExportQuerySchema
>;

// indexOf instead of includes: this package compiles against the ES5 lib
const containsText = (value: string, q: string) =>
  value.toLowerCase().indexOf(q) !== -1;

const inboundLotMatches = (lot: InboundLot, q: string) =>
  [
    lot.lotName || "",
    lot.pendingGate ? lot.pendingGate.opNumber : "",
    ...lot.documents.map((d) => d.documentNumber),
  ].some((v) => containsText(v, q));

/** Keeps the senders of a group that match the search; a matching parent keeps all its children */
function filterInboundGroup(group: InboundGroup, q: string): InboundGroup {
  if (group.folder && containsText(group.folder.name, q)) return group;
  const senders = group.senders
    .map((s) => {
      if (containsText(s.name, q)) return s;
      const stacks = s.stacks
        .map((st) =>
          containsText(st.locationName, q)
            ? st
            : { ...st, lots: st.lots.filter((l) => inboundLotMatches(l, q)) },
        )
        .filter((st) => st.lots.length > 0);
      return { ...s, stacks };
    })
    .filter((s) => s.stacks.length > 0);
  return { ...group, senders };
}

/**
 * Keeps only the branches of the inbound grouping that match the search; a matching
 * parent keeps all its children. Shared by the grouping tree and its exports.
 */
export function filterInboundProducts(
  products: InboundProduct[],
  search: string | undefined,
): InboundProduct[] {
  const q = (search || "").trim().toLowerCase();
  if (!q) return products;
  return products
    .map((p) => {
      if ([p.name, p.sku, p.category].some((v) => containsText(v, q))) return p;
      const groups = p.groups
        .map((g) => filterInboundGroup(g, q))
        .filter(
          (g) =>
            g.senders.length > 0 || (g.folder && containsText(g.folder.name, q)),
        );
      return { ...p, groups };
    })
    .filter((p) => p.groups.length > 0);
}

// ----- Banpang realization: outgoing documents of Badan Pangan Nasional (not cancel or draft) -----

const BanpangRealizationRange = z.object({
  /**
   * Range on the document date, in the warehouse timezone: the done date, or the
   * scheduled date for documents not done yet
   */
  startDate: DateString,
  endDate: DateString,
});
const validBanpangRange = (q: { startDate: string; endDate: string }) =>
  q.startDate <= q.endDate;
const invalidBanpangRange = {
  message: "Tanggal mulai tidak boleh setelah tanggal akhir",
  path: ["startDate"],
};

export const BanpangRealizationQuerySchema = BanpangRealizationRange.refine(
  validBanpangRange,
  invalidBanpangRange,
);
export type BanpangRealizationQueryInput = z.infer<
  typeof BanpangRealizationQuerySchema
>;

/** Same range plus the search of the page (folder, kecamatan, SO or document number) */
export const BanpangRealizationExportQuerySchema = BanpangRealizationRange.extend(
  { search: z.string().trim().max(200).optional() },
).refine(validBanpangRange, invalidBanpangRange);
export type BanpangRealizationExportQueryInput = z.infer<
  typeof BanpangRealizationExportQuerySchema
>;

/**
 * Quantity of one product (done quantity, or the demand for documents not done yet),
 * in its UoM and in Kg when the UoM is a weight
 */
export interface BanpangProductQty {
  productUuid: string;
  sku: string;
  name: string;
  uom: string;
  qty: number;
  /** null when the UoM is not a weight (e.g. Lembar) */
  kg: number | null;
}

export interface BanpangSummary {
  documentCount: number;
  /** Sum of the Kg of all products */
  kg: number;
  /** Documents not done yet (e.g. waiting, assigned) and their part of kg */
  pendingDocumentCount: number;
  pendingKg: number;
  products: BanpangProductQty[];
  /** Earliest and latest document date (done date, else scheduled date) */
  firstDate: string | null;
  lastDate: string | null;
}

export interface BanpangDocument {
  documentUuid: string;
  documentNumber: string;
  /** ERP state; anything but "done" is not delivered yet */
  state: string;
  /** Done date, or the scheduled date when not done yet */
  date: string | null;
  kg: number;
  products: BanpangProductQty[];
}

/**
 * Deliveries of one sales order to one destination: the kecamatan (ERP picking_ref)
 * and the sales order (origin) together
 */
export interface BanpangRow {
  /** picking_ref, or "Tanpa kecamatan" when the ERP has none */
  destination: string;
  /** Origin of the outgoing documents, or "Tanpa SO" when the ERP has none */
  soNumber: string;
  summary: BanpangSummary;
  documents: BanpangDocument[];
}

/** Manual folder grouping kecamatan + sales order rows, made by dragging rows into it */
export interface BanpangFolder {
  uuid: string;
  name: string;
}

export interface BanpangGroup {
  /** null for the rows not in any folder */
  folder: BanpangFolder | null;
  summary: BanpangSummary & {
    rowCount: number;
    salesOrderCount: number;
    destinationCount: number;
    /** Share of the realized Kg in the range, 0–100 */
    sharePct: number;
  };
  rows: BanpangRow[];
}

export interface BanpangRealizationResponse {
  totals: BanpangSummary & {
    salesOrderCount: number;
    destinationCount: number;
  };
  /** Folders in their order (also when empty in the range), then the ungrouped rows */
  groups: BanpangGroup[];
}

const banpangRowMatches = (row: BanpangRow, q: string) =>
  containsText(row.destination, q) ||
  containsText(row.soNumber, q) ||
  row.documents.some((doc) => containsText(doc.documentNumber, q));

/**
 * Keeps the rows that match the search (kecamatan, SO or document number); a matching
 * folder name keeps the whole folder. Without a search, empty folders stay so they
 * remain drop targets. Shared by the realization list and its export.
 */
export function filterBanpangGroups(
  groups: BanpangGroup[],
  search: string | undefined,
): BanpangGroup[] {
  const q = (search ?? "").trim().toLowerCase();
  if (!q) return groups;
  return groups
    .map((g) => {
      if (g.folder && containsText(g.folder.name, q)) return g;
      return { ...g, rows: g.rows.filter((r) => banpangRowMatches(r, q)) };
    })
    .filter(
      (g) =>
        g.rows.length > 0 ||
        (g.folder && containsText(g.folder.name, q)),
    );
}

export const BanpangFolderNameSchema = z.object({ name: FolderName });
export type BanpangFolderNameInput = z.infer<typeof BanpangFolderNameSchema>;

/** Moves a kecamatan + sales order row into a folder, or out of any folder (folderUuid null) */
export const MoveBanpangSalesOrderSchema = z.object({
  soNumber: z.string().trim().min(1, "Nomor SO wajib diisi").max(200),
  destination: z.string().trim().min(1, "Kecamatan wajib diisi").max(200),
  folderUuid: z.string().uuid("Folder tidak valid").nullable(),
});
export type MoveBanpangSalesOrderInput = z.infer<
  typeof MoveBanpangSalesOrderSchema
>;

// ---------------------------------------------------------------------------
// Peta tumpukan: title and note per stack, row order per area (e.g. "GBB 01")
// ---------------------------------------------------------------------------

/** Title and free note of one stack (location), shown on the stack map */
export interface StackMapLabel {
  locationUuid: string;
  title: string;
  note: string;
  /** Hidden from the map for everyone in the warehouse */
  hidden: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

/** Row order of an area: descending puts row C first (C-B-A), else A-B-C */
export interface StackMapArea {
  area: string;
  descending: boolean;
}

export interface StackMapSettingsResponse {
  areas: StackMapArea[];
  labels: StackMapLabel[];
}

/** Empty title and note on a shown stack remove the label */
export const SaveStackMapLabelSchema = z.object({
  locationUuid: z.string().uuid("Tumpukan tidak valid"),
  title: z.string().trim().max(80, "Judul maksimal 80 karakter"),
  note: z.string().trim().max(500, "Catatan maksimal 500 karakter"),
  hidden: z.boolean().default(false),
});
export type SaveStackMapLabelInput = z.infer<typeof SaveStackMapLabelSchema>;

export const SaveStackMapAreaSchema = z.object({
  area: z.string().trim().min(1, "Area wajib diisi").max(100),
  descending: z.boolean(),
});
export type SaveStackMapAreaInput = z.infer<typeof SaveStackMapAreaSchema>;
