import { defer, lastValueFrom } from 'rxjs';
import { SuperAdminScopeInterceptor } from './super-admin-scope.interceptor';
import { WarehouseContextService } from './warehouse-context.service';

describe('SuperAdminScopeInterceptor', () => {
  const warehouseContext = new WarehouseContextService();
  const interceptor = new SuperAdminScopeInterceptor(warehouseContext);

  const seenWarehouseId = (roleName: string) =>
    warehouseContext.run({ warehouseId: 1, userId: 9 }, async () => {
      const context: any = {
        switchToHttp: () => ({
          getRequest: () => ({ user: { role: { name: roleName } } }),
        }),
      };
      const seen = await lastValueFrom(
        interceptor.intercept(context, {
          handle: () =>
            defer(async () => {
              await Promise.resolve();
              return {
                warehouseId: warehouseContext.getWarehouseId(),
                userId: warehouseContext.getUserId(),
              };
            }),
        }),
      );
      // The scope is restored outside the handler
      expect(warehouseContext.getWarehouseId()).toBe(1);
      return seen;
    });

  it('removes the warehouse scope for super admin only', async () => {
    expect(await seenWarehouseId('SUPER_ADMIN')).toEqual({
      warehouseId: undefined,
      userId: 9,
    });
    expect(await seenWarehouseId('WAREHOUSE_ADMIN')).toEqual({
      warehouseId: 1,
      userId: 9,
    });
  });
});
