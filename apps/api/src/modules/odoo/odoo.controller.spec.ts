import { ForbiddenException } from '@nestjs/common';
import { OdooController } from './odoo.controller';

const admin = { user: { role: { name: 'WAREHOUSE_ADMIN' } } };
const superAdmin = { user: { role: { name: 'SUPER_ADMIN' } } };

function setup(activeWarehouseId?: number) {
  const repository: any = {
    findByUuid: jest
      .fn()
      .mockResolvedValue({ id: 1, uuid: 'u', warehouseId: 6 }),
    findByWarehouseId: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockResolvedValue({}),
    update: jest.fn().mockResolvedValue({}),
    delete: jest.fn(),
  };
  const authService: any = { testConnectionByUuid: jest.fn() };
  const controller = new OdooController(
    repository,
    authService,
    {} as any,
    { getWarehouseId: () => activeWarehouseId } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { controller, repository, authService };
}

describe('OdooController warehouse access', () => {
  it.each([5, undefined])(
    'rejects accounts outside the active warehouse (%s) for warehouse admin',
    async (active) => {
      const { controller, repository, authService } = setup(active);
      const body: any = { warehouseId: 6, password: 'x' };
      const calls = [
        () => controller.create(body, admin),
        () => controller.findOne('u', admin),
        () => controller.update('u', body, admin),
        () => controller.remove('u', admin),
        () =>
          controller.testConnection('u', { ...admin, headers: {}, ip: '1' }),
        () => controller.activate('u', admin),
        () => controller.deactivate('u', admin),
        () => controller.refreshSession('u', admin),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toThrow(ForbiddenException);
      }
      expect(repository.create).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
      expect(repository.delete).not.toHaveBeenCalled();
      expect(authService.testConnectionByUuid).not.toHaveBeenCalled();
    },
  );

  it('rejects moving an own account to another warehouse', async () => {
    const { controller, repository } = setup(6);
    await expect(
      controller.update('u', { warehouseId: 5 } as any, admin),
    ).rejects.toThrow(ForbiddenException);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('allows the own warehouse, and any warehouse for super admin', async () => {
    const own = setup(6);
    await own.controller.activate('u', admin);
    expect(own.repository.update).toHaveBeenCalledTimes(1);

    const other = setup(5);
    await other.controller.activate('u', superAdmin);
    expect(other.repository.update).toHaveBeenCalledTimes(1);
  });
});
