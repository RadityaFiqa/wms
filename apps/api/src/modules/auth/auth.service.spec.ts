import { AuthService } from './auth.service';

describe('AuthService.getAccessibleWarehouses', () => {
  it('offers only active warehouses, for super admin and other roles', async () => {
    const prisma: any = {
      warehouse: { findMany: jest.fn().mockResolvedValue([]) },
      warehouseAccess: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new AuthService({} as any, {} as any, prisma, {} as any);

    await service.getAccessibleWarehouses(1, 'SUPER_ADMIN');
    expect(prisma.warehouse.findMany.mock.calls[0][0].where).toEqual({
      isActive: true,
    });

    await service.getAccessibleWarehouses(2, 'WAREHOUSE_ADMIN');
    expect(prisma.warehouseAccess.findMany.mock.calls[0][0].where).toEqual({
      userId: 2,
      warehouse: { isActive: true },
    });
  });
});
