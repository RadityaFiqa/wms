import { OdooSyncService } from './odoo-sync.service';
import { OdooNonCommoditySyncService } from './odoo-non-commodity-sync.service';
import { OdooSyncProgressService } from './odoo-sync-progress.service';

const account = { id: 1, warehouseId: 7, isActive: true };
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Odoo sync lock and progress', () => {
  it('starts one commodity sync for simultaneous triggers and releases the lock', async () => {
    const progress = new OdooSyncProgressService();
    const prisma: any = {
      odooSyncLog: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 1 }),
      },
      odooAccount: { findFirst: jest.fn().mockResolvedValue(account) },
    };
    const service = new OdooSyncService(
      prisma,
      {} as any,
      {} as any,
      progress,
      {} as any,
      {} as any,
    );
    let finishJob!: (value: any) => void;
    const job = jest
      .spyOn(service, 'executeSyncAllJob')
      .mockReturnValue(new Promise((resolve) => (finishJob = resolve)));

    const results = await Promise.all([
      service.triggerSyncAll(7, 'a'),
      service.triggerSyncAll(7, 'b'),
    ]);

    expect(job).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.alreadyInProgress)).toHaveLength(1);
    expect(progress.get(7, 'COMMODITY')?.phase).toBe('CONNECTING');
    expect(progress.get(7, 'NON_COMMODITY')).toBeNull();

    finishJob({ success: true, documentsCount: 0, inventoryCount: 0 });
    await flush();
    expect(progress.get(7, 'COMMODITY')).toBeNull();
  });

  it('starts one non-commodity sync and releases the lock when it fails', async () => {
    const progress = new OdooSyncProgressService();
    const service = new OdooNonCommoditySyncService(
      { odooAccount: { update: jest.fn().mockResolvedValue({}) } } as any,
      {} as any,
      {} as any,
      { findByWarehouseId: jest.fn().mockResolvedValue(account) } as any,
      progress,
    );
    let failJob!: (err: Error) => void;
    const job = jest
      .spyOn(service, 'executeSyncJob')
      .mockReturnValue(new Promise((_, reject) => (failJob = reject)));

    await Promise.all([
      service.triggerSync(7, 'a'),
      service.triggerSync(7, 'b'),
    ]);
    expect(job).toHaveBeenCalledTimes(1);

    failJob(new Error('odoo down'));
    await flush();
    expect(progress.get(7, 'NON_COMMODITY')).toBeNull();
  });

  it('releases the lock when the account is not configured', async () => {
    const progress = new OdooSyncProgressService();
    const service = new OdooNonCommoditySyncService(
      {} as any,
      {} as any,
      {} as any,
      { findByWarehouseId: jest.fn().mockResolvedValue(null) } as any,
      progress,
    );
    await expect(service.triggerSync(7, 'a')).rejects.toThrow();
    expect(progress.get(7, 'NON_COMMODITY')).toBeNull();
  });
});
