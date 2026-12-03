import { z } from "zod";

// ---------------------------------------------------------------------------
// Laporan Mutasi: internal transfers (Odoo pickingTypeCode "internal").
// INT documents whose origin is a CT/CR document move stock to/from a
// consignment (titipan) location; every other INT document moves stock
// between stacks.
// ---------------------------------------------------------------------------

const DateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD");

export const InternalTransferQuerySchema = z.object({
  startDate: DateString,
  endDate: DateString,
  /** Inventory uuid, same as the stock movement report filter */
  productId: z.string().trim().optional(),
});
export type InternalTransferQueryInput = z.infer<typeof InternalTransferQuerySchema>;

/** STACK = between stacks; OTHER = CT/CR documents ("Internal Lain") */
export type InternalTransferKind = "STACK" | "OTHER";

/** One effective Odoo move line of an internal transfer */
export interface InternalTransferRow {
  documentUuid: string;
  documentNumber: string;
  /** Source document, e.g. "CT/47029/11/2026" */
  origin: string | null;
  /** When the transfer was done (ISO) */
  date: string;
  /** Locations on the document header */
  documentSource: string | null;
  documentDestination: string | null;
  product: { uuid: string | null; sku: string; name: string; uom: string };
  /** WMS operation of the move line (PICK/PUT/INT...), null without move lines */
  pickingName: string | null;
  lotName: string | null;
  /** Locations of the move line (the real stack); header locations without move lines */
  sourceLocation: string | null;
  destinationLocation: string | null;
  quantity: number;
  kind: InternalTransferKind;
}

/** CT/CR origin = Internal Lain; anything else moves stock between stacks */
export function internalTransferKind(origin?: string | null): InternalTransferKind {
  return origin && /^\s*(CT|CR)\//i.test(origin) ? "OTHER" : "STACK";
}
