import { UserService } from './user.service';

const superAdmin = { id: 1, role: { name: 'SUPER_ADMIN' } };
const warehouseAdmin = { id: 2, role: { name: 'WAREHOUSE_ADMIN' } };
const input = { email: 'a@b.c', name: 'Budi', roleId: 3 };

function setup(activeWarehouseId?: number) {
  const prisma: any = {
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }) => Promise.resolve({ id: 9, ...data })),
    },
    warehouseAccess: {
      findMany: jest.fn().mockResolvedValue([{ warehouseId: 5 }]),
      upsert: jest.fn(),
    },
  };
  const service = new UserService(
    prisma,
    { sendWelcomeEmail: jest.fn() } as any,
    {
      getWarehouseId: () => activeWarehouseId,
      runUnscoped: (callback: any) => callback(),
    } as any,
  );
  return { prisma, service };
}

describe('UserService warehouse scope', () => {
  it('lists every user for super admin, active and inactive', async () => {
    const { prisma, service } = setup(5);
    await service.findAll({}, superAdmin);
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({});
  });

  it.each([5, undefined])(
    'lists only users of the own warehouse for warehouse admin (active: %s)',
    async (active) => {
      const { prisma, service } = setup(active);
      await service.findAll({}, warehouseAdmin);
      expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({
        warehouseId: { in: [5] },
        roleId: { not: 1 },
      });
    },
  );

  it('lets warehouse admin create users only in the own warehouse', async () => {
    const { prisma, service } = setup(5);
    await expect(
      service.create({ ...input, warehouseId: 6 }, warehouseAdmin),
    ).rejects.toThrow();
    await expect(
      service.create({ ...input, roleId: 1, warehouseId: 5 }, warehouseAdmin),
    ).rejects.toThrow();
    expect(prisma.user.create).not.toHaveBeenCalled();

    await service.create({ ...input, warehouseId: 5 }, warehouseAdmin);
    expect(prisma.user.create.mock.calls[0][0].data.isFirstLogin).toBe(false);
  });

  it('lets super admin create users in any warehouse, requiring one for other roles', async () => {
    const { prisma, service } = setup(5);
    await service.create({ ...input, warehouseId: 6 }, superAdmin);
    expect(prisma.user.create.mock.calls[0][0].data.warehouseId).toBe(6);
    await expect(service.create(input, superAdmin)).rejects.toThrow('Gudang');
  });

  it('rejects changes to users of another warehouse', async () => {
    const { prisma, service } = setup(5);
    prisma.user.findUnique.mockResolvedValue({
      id: 3,
      roleId: 3,
      warehouseId: 6,
    });
    await expect(
      service.toggleStatus('u', false, warehouseAdmin),
    ).rejects.toThrow();
    await expect(
      service.adminResetPassword('u', warehouseAdmin),
    ).rejects.toThrow();
  });
});
