import { ClientEntry, groupByClient } from './client-reconciliation.utils';

const rice = { uuid: 'p1', name: 'Beras', sku: 'B', uom: 'Pack 5 Kg' };
const oil = { uuid: 'p2', name: 'Minyak', sku: 'M', uom: 'Liter' };
const a1 = { uuid: 'l1', displayName: 'GBB/A1' };

const item = (
  clientName: string | null,
  cardType: 'IN' | 'OUT',
  quantity: number,
  over: Partial<ClientEntry> & { op?: string; doc?: string } = {},
): ClientEntry => ({
  clientName,
  product: over.product ?? rice,
  location: over.location === undefined ? a1 : over.location,
  line: {
    uuid: over.op ?? 'op1',
    cardType,
    quantity,
    createdAt: '2026-12-01T00:00:00Z',
    documentNumber: over.doc ?? null,
  } as ClientEntry['line'],
});

describe('groupByClient', () => {
  it('merges names that differ only in case and spacing', () => {
    const result = groupByClient([
      item('KDMP  Maju ', 'OUT', 10),
      item('kdmp maju', 'IN', 4, { op: 'op2', doc: 'WH/1' }),
      item('KDMP Majua', 'OUT', 1, { op: 'op3' }),
    ]);
    expect(result.map((c) => [c.name, c.ticketCount, c.withoutDocument])).toEqual([
      ['KDMP Maju', 2, 1],
      ['KDMP Majua', 1, 1],
    ]);
    expect(result[0].products[0]).toMatchObject({
      pendingIncoming: 4,
      pendingOutgoing: 10,
      stockDifference: 6,
    });
  });

  it('totals per product and location, counting a ticket once', () => {
    const [client] = groupByClient([
      item('A', 'OUT', 0.1),
      item('A', 'OUT', 0.2),
      item('A', 'OUT', 5, { location: null }),
      item('A', 'IN', 7, { product: oil }),
    ]);
    expect(client.ticketCount).toBe(1);
    expect(client.products.map((p) => [p.name, p.pendingIncoming, p.pendingOutgoing])).toEqual([
      ['Beras', 0, 5.3],
      ['Minyak', 7, 0],
    ]);
    expect(client.products[0].locations.map((l) => [l.name, l.pendingOutgoing, l.lines.length])).toEqual([
      [null, 5, 1],
      ['GBB/A1', 0.3, 2],
    ]);
  });

  it('adds adjustments of done documents to the difference', () => {
    const adjustment = {
      documentUuid: 'd1',
      documentNumber: 'WH/OUT/1',
      cardType: 'OUT' as const,
      erpQty: 30,
      gateQty: 10,
      adjustmentQty: 20,
      tickets: [],
    };
    const [client] = groupByClient([
      { clientName: 'A', product: rice, location: a1, adjustment },
      item('A', 'OUT', 5),
    ]);
    expect(client.products[0]).toMatchObject({
      ticketCount: 1,
      adjustmentQty: 20,
      // -(pending IN - pending OUT + adjustment)
      stockDifference: -15,
      withoutDocument: 1,
    });
    expect(client.products[0].locations[0].adjustments).toEqual([adjustment]);
  });

  it('keeps lines without a client together', () => {
    const result = groupByClient([item(null, 'IN', 1), item('  ', 'IN', 2)]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ key: '', name: null });
  });
});
