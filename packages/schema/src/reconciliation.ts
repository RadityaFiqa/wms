/** A pending gate cargo line as listed on Stock Reconciliation */
export interface PendingGateLine {
  uuid: string;
  cargoUuid: string;
  opNumber: string;
  status: string;
  cardType: "IN" | "OUT";
  driverName: string;
  licensePlate: string;
  clientPartner: string;
  createdAt: string | Date;
  quantity: number;
  documentNumber: string | null;
  documentState: string | null;
  /** Primary document of the ticket, which a line without its own document counts against */
  primaryDocumentNumber: string | null;
}

export interface GateTicket {
  uuid: string;
  opNumber: string;
  status: string;
  clientPartner: string | null;
  createdAt: string | Date;
}

/** Done ERP document whose quantity differs from what passed the gate */
export interface GateDocumentAdjustment {
  documentUuid: string;
  documentNumber: string;
  cardType: "IN" | "OUT";
  /** Quantities of the whole document */
  erpQty: number;
  gateQty: number;
  /** Share of the difference that belongs to this location */
  adjustmentQty: number;
  /** Gate operations linked to the document, newest first */
  tickets: GateTicket[];
}

export interface ClientReconciliationTotals {
  ticketCount: number;
  pendingIncoming: number;
  pendingOutgoing: number;
  adjustmentQty: number;
  /** ERP stock minus calculated physical, as on the product reconciliation */
  stockDifference: number;
  withoutDocument: number;
}

export interface ClientReconciliationLocation extends ClientReconciliationTotals {
  /** null when the location is not known yet */
  uuid: string | null;
  name: string | null;
  lines: PendingGateLine[];
  adjustments: GateDocumentAdjustment[];
}

export interface ClientReconciliationProduct extends ClientReconciliationTotals {
  uuid: string;
  name: string;
  sku: string;
  uom: string;
  locations: ClientReconciliationLocation[];
}

/** Products may use different units, so quantities are only totalled per product */
export interface ClientReconciliation {
  /** Normalised name; empty for quantities without a client */
  key: string;
  name: string | null;
  ticketCount: number;
  withoutDocument: number;
  products: ClientReconciliationProduct[];
}
