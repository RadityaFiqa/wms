import { z } from "zod";

/** Edit the header of a pending gate operation from a list (date and client) */
export const UpdateGateOperationDetailsSchema = z
  .object({
    createdAt: z
      .string()
      .refine((v) => !isNaN(Date.parse(v)), "Tanggal tidak valid")
      .optional(),
    clientPartner: z
      .string()
      .trim()
      .max(255, "Nama client maksimal 255 karakter")
      .nullable()
      .optional(),
  })
  .refine(
    (v) => v.createdAt !== undefined || v.clientPartner !== undefined,
    "Tidak ada perubahan yang dikirim",
  );
export type UpdateGateOperationDetailsInput = z.infer<
  typeof UpdateGateOperationDetailsSchema
>;

/** Assign one ERP document to several gate cargo lines at once */
export const AssignGateDocumentSchema = z.object({
  documentUuid: z.string().uuid("Dokumen ERP tidak valid"),
  cargoUuids: z
    .array(z.string().uuid("Barang muatan tidak valid"))
    .min(1, "Pilih minimal satu gate operation")
    .max(500, "Maksimal 500 baris sekali assign"),
});
export type AssignGateDocumentInput = z.infer<typeof AssignGateDocumentSchema>;

export type GateDocumentAssignmentStatus = "FULL" | "PARTIAL" | "SKIPPED";

export interface GateDocumentAssignmentLine {
  cargoUuid: string;
  operationUuid: string;
  opNumber: string;
  createdAt: string | Date;
  uom: string | null;
  quantity: number;
  assignedQty: number;
  status: GateDocumentAssignmentStatus;
  /** Why the line is not (fully) assigned */
  reason: string | null;
}

export interface GateDocumentAssignmentProduct {
  name: string;
  uom: string | null;
  documentQty: number;
  remainingBefore: number;
  remainingAfter: number;
}

export interface GateDocumentAssignmentResult {
  document: { uuid: string; documentNumber: string; state: string };
  lines: GateDocumentAssignmentLine[];
  products: GateDocumentAssignmentProduct[];
}
