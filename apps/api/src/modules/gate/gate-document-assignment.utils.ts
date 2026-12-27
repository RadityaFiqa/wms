import type { GateDocumentAssignmentStatus } from '@bulog-wms/schema';

export const QTY_EPSILON = 1e-6;

/** Round float quantities to avoid drift when splitting/merging cargo lines. */
export const roundQty = (value: number) => Math.round(value * 1e6) / 1e6;

/** UoMs match when equal (case/space-insensitive) or when either side is unknown. */
export const isSameUom = (a?: string | null, b?: string | null) =>
  !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase();

export interface AssignableLine {
  id: number;
  inventoryId: number;
  quantity: number;
  documentReferenceId: number | null;
  createdAt: Date;
  /** Reason the line may not be changed at all, e.g. a verified operation */
  lockedReason: string | null;
}

export interface PlannedLine<T extends AssignableLine> {
  line: T;
  assignedQty: number;
  status: GateDocumentAssignmentStatus;
  reason: string | null;
}

/**
 * Distribute the remaining document quantity over the lines, oldest operation
 * first. A line that does not fit completely is assigned partially.
 *
 * `remaining` holds the free document quantity per inventory id; a product that
 * is missing from it is not on the document.
 */
export function planDocumentAssignment<T extends AssignableLine>(
  lines: T[],
  documentReferenceId: number,
  remaining: Map<number, number>,
): { planned: PlannedLine<T>[]; remainingAfter: Map<number, number> } {
  const left = new Map(remaining);
  const skip = (line: T, reason: string): PlannedLine<T> => ({
    line,
    assignedQty: 0,
    status: 'SKIPPED',
    reason,
  });

  const planned = [...lines]
    .sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id,
    )
    .map((line): PlannedLine<T> => {
      if (line.lockedReason) return skip(line, line.lockedReason);
      if (line.documentReferenceId === documentReferenceId) {
        return skip(line, 'Sudah terhubung ke dokumen ini');
      }
      const available = left.get(line.inventoryId);
      if (available === undefined) {
        return skip(line, 'Produk atau satuannya tidak ada di dokumen ini');
      }
      if (available <= QTY_EPSILON) {
        return skip(line, 'Sisa kuantitas dokumen sudah habis');
      }

      const isFull = line.quantity - available <= QTY_EPSILON;
      const assignedQty = isFull ? line.quantity : roundQty(available);
      left.set(
        line.inventoryId,
        Math.max(0, roundQty(available - assignedQty)),
      );
      return {
        line,
        assignedQty,
        status: isFull ? 'FULL' : 'PARTIAL',
        reason: isFull ? null : 'Sisa kuantitas dokumen tidak cukup',
      };
    });

  return { planned, remainingAfter: left };
}
