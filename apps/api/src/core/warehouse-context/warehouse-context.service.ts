import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

export interface WarehouseContext {
  warehouseId?: number;
  warehouseUuid?: string;
  userId?: number;
  timezone?: string;
}

@Injectable()
export class WarehouseContextService {
  private static readonly asyncLocalStorage =
    new AsyncLocalStorage<WarehouseContext>();

  run(context: WarehouseContext, callback: () => any) {
    return WarehouseContextService.asyncLocalStorage.run(context, callback);
  }

  /** Run a callback without the active warehouse, so queries are not auto-scoped to it */
  runUnscoped<T>(callback: () => Promise<T>): Promise<T> {
    return WarehouseContextService.asyncLocalStorage.run(
      { ...this.getStore(), warehouseId: undefined, warehouseUuid: undefined },
      // Await inside the context: Prisma queries only start once awaited
      async () => await callback(),
    );
  }

  getStore(): WarehouseContext | undefined {
    return WarehouseContextService.asyncLocalStorage.getStore();
  }

  getWarehouseId(): number | undefined {
    return this.getStore()?.warehouseId;
  }

  getWarehouseUuid(): string | undefined {
    return this.getStore()?.warehouseUuid;
  }

  getUserId(): number | undefined {
    return this.getStore()?.userId;
  }

  getTimezone(): string {
    return this.getStore()?.timezone || 'Asia/Jakarta';
  }
}
