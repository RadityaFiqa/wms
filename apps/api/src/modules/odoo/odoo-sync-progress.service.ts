import { Injectable } from '@nestjs/common';

export type OdooSyncType = 'COMMODITY' | 'NON_COMMODITY';

export type OdooSyncPhase =
  | 'CONNECTING'
  | 'FETCHING_DOCUMENTS'
  | 'REFRESHING_DOCUMENTS'
  | 'FETCHING_INVENTORY'
  | 'SAVING';

export interface OdooSyncProgress {
  phase: OdooSyncPhase;
  processed: number;
  /** null when the amount of work in this phase is unknown */
  total: number | null;
  startedAt: Date;
}

/**
 * In-memory lock and live progress of running Odoo syncs, per warehouse and sync type.
 * tryStart is synchronous, so two simultaneous requests can never both acquire the lock.
 */
@Injectable()
export class OdooSyncProgressService {
  private readonly active = new Map<string, OdooSyncProgress>();

  private key(warehouseId: number, type: OdooSyncType) {
    return `${warehouseId}:${type}`;
  }

  tryStart(warehouseId: number, type: OdooSyncType): boolean {
    const key = this.key(warehouseId, type);
    if (this.active.has(key)) return false;
    this.active.set(key, {
      phase: 'CONNECTING',
      processed: 0,
      total: null,
      startedAt: new Date(),
    });
    return true;
  }

  update(
    warehouseId: number,
    type: OdooSyncType,
    phase: OdooSyncPhase,
    processed = 0,
    total: number | null = null,
  ) {
    const current = this.active.get(this.key(warehouseId, type));
    if (!current) return;
    Object.assign(current, { phase, processed, total });
  }

  get(warehouseId: number, type: OdooSyncType): OdooSyncProgress | null {
    return this.active.get(this.key(warehouseId, type)) ?? null;
  }

  finish(warehouseId: number, type: OdooSyncType) {
    this.active.delete(this.key(warehouseId, type));
  }
}
