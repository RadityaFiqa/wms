import { z } from "zod";

/** Secondary unit of a product: weight in Kg or volume in L */
export type SecondaryUnit = "Kg" | "L";

export interface InventoryListItem {
  uuid: string;
  sku: string;
  name: string;
  uom: string;
  totalQuantity: number;
  totalAvailable: number;
  locationCount: number;
  /** Commodity category (first word of the name), e.g. BERAS */
  category: string;
  /** Total in Kg or L; null when the UoM is neither weight nor volume (Lembar, Unit) */
  secondaryQuantity: number | null;
  secondaryUnit: SecondaryUnit | null;
}

export interface InventorySecondaryTotal {
  unit: SecondaryUnit;
  /** Total in Kg or L */
  quantity: number;
}

/** Stock of one commodity in the whole warehouse, for the group header rows */
export interface InventoryCommoditySummary {
  category: string;
  productCount: number;
  locationCount: number;
  /** Kg or L when every product of the commodity has one; otherwise the shared UoM, or null when mixed */
  unit: string | null;
  /** Total in `unit` (Kg, L or the UoM); null when the units are mixed */
  quantity: number | null;
  /** Available stock in the same unit; null when the units are mixed */
  available: number | null;
}

export interface InventoryListSummary {
  totalProducts: number;
  totalLocations: number;
  totalQuantity: number;
  totalReserved: number;
  totalAvailable: number;
  /** Stock per secondary unit (Kg first, then L) for the whole warehouse */
  secondaryTotals: InventorySecondaryTotal[];
  /** Per commodity for the whole warehouse, ignoring search and category filters */
  commodities: InventoryCommoditySummary[];
  /** Programs (SPHP, BANTUAN PANGAN) found in the stocked products, for the category filter */
  programs: string[];
  /** Gudang (building) with stock in the whole warehouse, e.g. GBB 01, GKP — for the gudang filter */
  gudangs: string[];
}

export interface InventoryListResponse {
  data: InventoryListItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
  summary: InventoryListSummary;
}

/** Regional office printed on the Kartu Tumpukan sheet (print and Excel) */
export const KARTU_TUMPUKAN_KANWIL = "KALIMANTAN SELATAN";
/** City written before the date in the Kartu Tumpukan signature block */
export const KARTU_TUMPUKAN_SIGN_CITY = "Banjarbaru";

// ---------------------------------------------------------------------------
// Gudang (building) filter and stock report exports
// ---------------------------------------------------------------------------

/** Gudang of a location: the part before the first "/", e.g. "GBB 01/A01.1.1" -> "GBB 01" */
export function getGudangName(locationName?: string | null): string {
  return (locationName || "").split("/")[0].trim() || "-";
}

/** Tumpukan of a location: the part after the first "/", e.g. "GBB 01/A01.1.1" -> "A01.1.1" */
export function getTumpukanName(locationName?: string | null): string {
  const name = (locationName || "").trim();
  return name.slice(name.indexOf("/") + 1).trim() || "-";
}

/** "[2029-04-09] LT9684670/04/2026/13040" -> { expDate: "2029-04-09", lot: "LT9684670/04/2026/13040" } */
export function splitLotName(lotName?: string | null): { expDate: string | null; lot: string } {
  const value = (lotName || "").trim();
  const match = value.match(/^\[(\d{4}-\d{2}-\d{2})\]\s*(.*)$/);
  if (match) return { expDate: match[1], lot: match[2] || "-" };
  return { expDate: null, lot: value || "-" };
}

/** Filters shared by the inventory list and its PDF / Excel exports */
export const InventoryExportQuerySchema = z.object({
  search: z.string().trim().optional(),
  /** Commodity (BERAS) or program (SPHP) */
  category: z.string().trim().optional(),
  /** Gudang such as "GBB 01"; empty = all */
  gudang: z.string().trim().optional(),
});
export type InventoryExportQueryInput = z.infer<typeof InventoryExportQuerySchema>;
