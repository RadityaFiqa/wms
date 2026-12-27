import type {
  ClientReconciliation,
  ClientReconciliationLocation,
  ClientReconciliationTotals,
  GateDocumentAdjustment,
  PendingGateLine,
} from '@bulog-wms/schema';

export interface ClientEntry {
  /** Client typed on the gate operation, or the partner of the ERP document */
  clientName: string | null;
  product: { uuid: string; name: string; sku: string; uom: string };
  location: { uuid: string; displayName: string } | null;
  /** Either a pending gate line or an adjustment of a done document */
  line?: PendingGateLine;
  adjustment?: GateDocumentAdjustment;
}

const cleanName = (name: string | null) =>
  (name ?? '').trim().replace(/\s+/g, ' ');

const roundQty = (value: number) => Math.round(value * 1e6) / 1e6;

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const linesOf = (items: ClientEntry[]) =>
  items.flatMap((i) => (i.line ? [i.line] : []));
const adjustmentsOf = (items: ClientEntry[]) =>
  items.flatMap((i) => (i.adjustment ? [i.adjustment] : []));

function sumEntries(items: ClientEntry[]): ClientReconciliationTotals {
  const lines = linesOf(items);
  const pending = (cardType: 'IN' | 'OUT') =>
    roundQty(
      lines
        .filter((l) => l.cardType === cardType)
        .reduce((sum, l) => sum + l.quantity, 0),
    );
  const pendingIncoming = pending('IN');
  const pendingOutgoing = pending('OUT');
  const adjustmentQty = roundQty(
    adjustmentsOf(items).reduce((sum, a) => sum + a.adjustmentQty, 0),
  );
  return {
    ticketCount: new Set(lines.map((l) => l.uuid)).size,
    pendingIncoming,
    pendingOutgoing,
    adjustmentQty,
    stockDifference: roundQty(
      pendingOutgoing - pendingIncoming - adjustmentQty,
    ),
    withoutDocument: lines.filter((l) => !l.documentNumber).length,
  };
}

function toLocation(items: ClientEntry[]): ClientReconciliationLocation {
  const { location } = items[0];
  return {
    uuid: location?.uuid ?? null,
    name: location?.displayName ?? null,
    ...sumEntries(items),
    lines: linesOf(items).sort(
      (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
    ),
    adjustments: adjustmentsOf(items),
  };
}

/**
 * Group pending lines and adjustments as client -> product -> location. Names that differ
 * only in letter case or spacing are the same client.
 */
export function groupByClient(
  items: ClientEntry[],
): ClientReconciliation[] {
  const clients = groupBy(items, (i) => cleanName(i.clientName).toLowerCase());

  return Array.from(clients, ([key, clientItems]) => {
    const { ticketCount, withoutDocument } = sumEntries(clientItems);
    const products = groupBy(clientItems, (i) => i.product.uuid);
    return {
      key,
      name: cleanName(clientItems[0].clientName) || null,
      ticketCount,
      withoutDocument,
      products: Array.from(products.values(), (productItems) => ({
        ...productItems[0].product,
        ...sumEntries(productItems),
        locations: Array.from(
          groupBy(productItems, (i) => i.location?.uuid ?? '').values(),
          toLocation,
        ).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
      })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}
