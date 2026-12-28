import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';

import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const connectionString =
  process.env.DATABASE_URL ||
  `postgresql://${process.env.POSTGRES_USER || 'postgres'}:${process.env.POSTGRES_PASSWORD || 'postgres'}@${process.env.POSTGRES_HOST || 'localhost'}:${process.env.POSTGRES_PORT || '5432'}/${process.env.POSTGRES_DB || 'wms_dev'}?schema=public`;

const pool = new Pool({
  connectionString,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Seeding database...');

  // 1. Create Default Warehouse
  const warehouse = await prisma.warehouse.upsert({
    where: { id: 1 },
    update: {
      code: 'JKT-01',
      type: 'CENTRAL',
      address: 'Kawasan Industri Pulogadung, Jakarta Timur',
      isActive: true,
      odooReference: 'WH-JKT',
    },
    create: {
      id: 1,
      name: 'Jakarta Central Warehouse',
      location: 'Kawasan Industri Pulogadung, Jakarta Timur',
      code: 'JKT-01',
      type: 'CENTRAL',
      address: 'Kawasan Industri Pulogadung, Jakarta Timur',
      isActive: true,
      capacity: 10000.0,
      odooReference: 'WH-JKT',
    },
  });
  console.log('Seeded warehouse:', warehouse.name);

  // 1b. Seed Document Categories
  const categoriesData = [
    { code: 'PO', name: 'Purchase Order', description: 'Dokumen Pemesanan Pembelian' },
    { code: 'SO', name: 'Sales Order', description: 'Dokumen Pemesanan Penjualan' },
    { code: 'SJ', name: 'Surat Jalan', description: 'Dokumen Surat Jalan Pengiriman' },
    { code: 'BA', name: 'Berita Acara', description: 'Dokumen Berita Acara' },
    { code: 'MEMO', name: 'Memo', description: 'Dokumen Memo Internal' },
  ];

  for (const cat of categoriesData) {
    const createdCat = await prisma.documentCategory.upsert({
      where: { code: cat.code },
      update: {
        name: cat.name,
        description: cat.description,
      },
      create: {
        code: cat.code,
        name: cat.name,
        description: cat.description,
      },
    });
    console.log('Seeded document category:', createdCat.code);
  }

  // 2. Create Permissions
  const permissionsData = [
    // Global Management
    { action: 'manage', subject: 'all' },
    // User CRUD
    { action: 'create', subject: 'User' },
    { action: 'read', subject: 'User' },
    { action: 'update', subject: 'User' },
    { action: 'delete', subject: 'User' },
    // Warehouse CRUD
    { action: 'create', subject: 'Warehouse' },
    { action: 'read', subject: 'Warehouse' },
    { action: 'update', subject: 'Warehouse' },
    { action: 'delete', subject: 'Warehouse' },
    // Inventory CRUD
    { action: 'create', subject: 'Inventory' },
    { action: 'read', subject: 'Inventory' },
    { action: 'update', subject: 'Inventory' },
    { action: 'delete', subject: 'Inventory' },
    // Audit Log Read
    { action: 'read', subject: 'AuditLog' },
    // OdooAccount Config
    { action: 'create', subject: 'OdooAccount' },
    { action: 'read', subject: 'OdooAccount' },
    { action: 'update', subject: 'OdooAccount' },
    { action: 'delete', subject: 'OdooAccount' },
    // Gate Operation
    { action: 'create', subject: 'GateOperation' },
    { action: 'read', subject: 'GateOperation' },
    { action: 'update', subject: 'GateOperation' },
    { action: 'delete', subject: 'GateOperation' },

    // File Attachment
    { action: 'create', subject: 'FileAttachment' },
    { action: 'read', subject: 'FileAttachment' },
    // Document Reference
    { action: 'create', subject: 'DocumentReference' },
    { action: 'read', subject: 'DocumentReference' },
    { action: 'update', subject: 'DocumentReference' },
    { action: 'delete', subject: 'DocumentReference' },
    // Role & Permission Read-only Access
    { action: 'create', subject: 'Role' },
    { action: 'read', subject: 'Role' },
    { action: 'update', subject: 'Role' },
    { action: 'delete', subject: 'Role' },
    { action: 'read', subject: 'Permission' },
    // Stock Opname
    { action: 'create', subject: 'StockOpname' },
    { action: 'read', subject: 'StockOpname' },
    { action: 'update', subject: 'StockOpname' },
    { action: 'delete', subject: 'StockOpname' },
    // Reconciliation
    { action: 'read', subject: 'Reconciliation' },
    // Reporting
    { action: 'read', subject: 'Report' },
    // Signature Template
    { action: 'create', subject: 'SignatureTemplate' },
    { action: 'read', subject: 'SignatureTemplate' },
    { action: 'update', subject: 'SignatureTemplate' },
    { action: 'delete', subject: 'SignatureTemplate' },
    // Manual Document
    { action: 'create', subject: 'ManualDocument' },
    { action: 'read', subject: 'ManualDocument' },
    { action: 'update', subject: 'ManualDocument' },
    { action: 'delete', subject: 'ManualDocument' },
    // Signed Document
    { action: 'create', subject: 'SignedDocument' },
    { action: 'read', subject: 'SignedDocument' },
    { action: 'update', subject: 'SignedDocument' },
    { action: 'delete', subject: 'SignedDocument' },
    // Document Category
    { action: 'create', subject: 'DocumentCategory' },
    { action: 'read', subject: 'DocumentCategory' },
    { action: 'update', subject: 'DocumentCategory' },
    { action: 'delete', subject: 'DocumentCategory' },
    // Document Template
    { action: 'create', subject: 'DocumentTemplate' },
    { action: 'read', subject: 'DocumentTemplate' },
    { action: 'update', subject: 'DocumentTemplate' },
    { action: 'delete', subject: 'DocumentTemplate' },
    // Document Generated
    { action: 'create', subject: 'DocumentGenerated' },
    { action: 'read', subject: 'DocumentGenerated' },
    { action: 'delete', subject: 'DocumentGenerated' },
    // Document Purchase Order (Non Commodity)
    { action: 'create', subject: 'DocumentPurchaseOrder' },
    { action: 'read', subject: 'DocumentPurchaseOrder' },
    { action: 'update', subject: 'DocumentPurchaseOrder' },
    { action: 'delete', subject: 'DocumentPurchaseOrder' },
    // Tagihan (Invoicing)
    { action: 'create', subject: 'Tagihan' },
    { action: 'read', subject: 'Tagihan' },
    { action: 'update', subject: 'Tagihan' },
    { action: 'delete', subject: 'Tagihan' },
    // Buruh (Labor master)
    { action: 'create', subject: 'Buruh' },
    { action: 'read', subject: 'Buruh' },
    { action: 'update', subject: 'Buruh' },
    { action: 'delete', subject: 'Buruh' },
  ];

  const permissions: Record<string, any> = {};
  for (const perm of permissionsData) {
    const created = await prisma.permission.upsert({
      where: { id: permissionsData.indexOf(perm) + 1 },
      update: {},
      create: perm,
    });
    permissions[`${perm.action}:${perm.subject}`] = created;
  }
  console.log('Seeded permissions count:', Object.keys(permissions).length);

  // 3. Create Roles
  const roles = [
    {
      id: 1,
      name: 'SUPER_ADMIN',
      description:
        'Super Administrator with full access to all system features',
      permissionKeys: ['manage:all'],
    },
    {
      id: 2,
      name: 'WAREHOUSE_ADMIN',
      description:
        'Warehouse Manager overseeing warehouse operations, inventory, and staff list',
      permissionKeys: [
        'create:User',
        'read:User',
        'update:User',
        'read:Warehouse',
        'create:Inventory',
        'read:Inventory',
        'update:Inventory',
        'delete:Inventory',
        'create:OdooAccount',
        'read:OdooAccount',
        'update:OdooAccount',
        'read:AuditLog',
        'read:GateOperation',
        'update:GateOperation',

        'create:FileAttachment',
        'read:FileAttachment',
        'create:DocumentReference',
        'read:DocumentReference',
        'update:DocumentReference',
        'delete:DocumentReference',
        'read:Role',
        'read:Permission',
        'create:StockOpname',
        'read:StockOpname',
        'update:StockOpname',
        'delete:StockOpname',
        'read:Reconciliation',
        'read:Report',
        'create:SignatureTemplate',
        'read:SignatureTemplate',
        'update:SignatureTemplate',
        'delete:SignatureTemplate',
        'create:ManualDocument',
        'read:ManualDocument',
        'update:ManualDocument',
        'delete:ManualDocument',
        'create:SignedDocument',
        'read:SignedDocument',
        'update:SignedDocument',
        'delete:SignedDocument',
        'create:DocumentCategory',
        'read:DocumentCategory',
        'update:DocumentCategory',
        'delete:DocumentCategory',
        'create:DocumentTemplate',
        'read:DocumentTemplate',
        'update:DocumentTemplate',
        'delete:DocumentTemplate',
        'create:DocumentGenerated',
        'read:DocumentGenerated',
        'delete:DocumentGenerated',
        'read:DocumentPurchaseOrder',
        'update:DocumentPurchaseOrder',
        'create:Tagihan',
        'read:Tagihan',
        'update:Tagihan',
        'delete:Tagihan',
        'create:Buruh',
        'read:Buruh',
        'update:Buruh',
        'delete:Buruh',
      ],
    },
    {
      id: 3,
      name: 'OPERATOR',
      description:
        'Operator executing warehouse movements, scanning, and updating inventory status',
      permissionKeys: [
        'read:Warehouse',
        'create:Inventory',
        'read:Inventory',
        'update:Inventory',
        'read:StockOpname',
        'update:StockOpname',
      ],
    },
    {
      id: 4,
      name: 'CHECKER',
      description:
        'Checker verifying received or dispatched items matching orders',
      permissionKeys: [
        'read:Warehouse',
        'read:Inventory',
      ],
    },
    {
      id: 5,
      name: 'SUPERVISOR',
      description:
        'Supervisor reviewing operations and managing orders dispatching',
      permissionKeys: [
        'read:Warehouse',
        'read:Inventory',
        'read:User',
      ],
    },
    {
      id: 6,
      name: 'AUDITOR',
      description:
        'Auditor reviewing logs, tracking status history and reporting',
      permissionKeys: [
        'read:Warehouse',
        'read:Inventory',
        'read:AuditLog',
      ],
    },
    {
      id: 7,
      name: 'SATPAM',
      description:
        'Satpam registering inbound/outbound vehicle gate operations',
      permissionKeys: [
        'read:Warehouse',
        'create:GateOperation',
        'read:GateOperation',
        'create:FileAttachment',
        'read:FileAttachment',
      ],
    },
    {
      id: 8,
      name: 'FINANCE',
      description:
        'Finance staff managing invoices (tagihan) and non-commodity documents',
      permissionKeys: [
        'read:Tagihan',
        'update:Tagihan',
        'create:Buruh',
        'read:Buruh',
        'update:Buruh',
        'read:DocumentPurchaseOrder',
      ],
    },
  ];

  for (const roleData of roles) {
    const { permissionKeys, ...rolePayload } = roleData;
    const role = await prisma.role.upsert({
      where: { id: rolePayload.id },
      update: { description: rolePayload.description },
      create: rolePayload,
    });

    // Link Role to Permissions
    for (const key of permissionKeys) {
      const perm = permissions[key];
      if (perm) {
        await prisma.rolePermission.upsert({
          where: {
            roleId_permissionId: {
              roleId: role.id,
              permissionId: perm.id,
            },
          },
          update: {},
          create: {
            roleId: role.id,
            permissionId: perm.id,
          },
        });
      }
    }
    console.log(`Seeded role: ${role.name} with permissions`);
  }

  // 4. Create Default Super Admin User
  const adminEmail = 'admin@wms.com';
  const adminPassword = 'SuperAdmin123!';
  const hashedPassword = await bcrypt.hash(adminPassword, 10);

  const adminUser = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      name: 'Super Admin',
      email: adminEmail,
      password: hashedPassword,
      isActive: true,
      isFirstLogin: false,
      roleId: 1, // SUPER_ADMIN
      warehouseId: 1, // Jakarta Central Warehouse
    },
  });

  console.log('Seeded Super Admin user:', adminUser.email);

  // 5. Create Default Satpam User
  const satpamEmail = 'satpam@wms.com';
  const satpamPassword = 'SatpamPassword123!';
  const hashedSatpamPassword = await bcrypt.hash(satpamPassword, 10);

  const satpamUser = await prisma.user.upsert({
    where: { email: satpamEmail },
    update: {},
    create: {
      name: 'Satpam WMS',
      email: satpamEmail,
      password: hashedSatpamPassword,
      isActive: true,
      isFirstLogin: false,
      roleId: 7, // SATPAM
      warehouseId: 1, // Jakarta Central Warehouse
    },
  });
  console.log('Seeded Satpam user:', satpamUser.email);

  // Link Satpam to Warehouse 1 access
  await prisma.warehouseAccess.upsert({
    where: {
      userId_warehouseId: {
        userId: satpamUser.id,
        warehouseId: 1,
      },
    },
    update: {},
    create: {
      userId: satpamUser.id,
      warehouseId: 1,
    },
  });
  console.log('Seeded WarehouseAccess for Satpam');

  // Link Super Admin to Warehouse 1 access
  await prisma.warehouseAccess.upsert({
    where: {
      userId_warehouseId: {
        userId: adminUser.id,
        warehouseId: 1,
      },
    },
    update: {},
    create: {
      userId: adminUser.id,
      warehouseId: 1,
    },
  });
  console.log('Seeded WarehouseAccess for Super Admin');

  // 6. Create Default Finance User
  const financeEmail = 'finance@wms.com';
  const hashedFinancePassword = await bcrypt.hash('Finance123!', 10);
  const financeUser = await prisma.user.upsert({
    where: { email: financeEmail },
    update: {
      roleId: 8,
      warehouseId: 1,
      isActive: true,
    },
    create: {
      name: 'Staff Finance',
      email: financeEmail,
      password: hashedFinancePassword,
      isActive: true,
      isFirstLogin: false,
      roleId: 8, // FINANCE
      warehouseId: 1,
    },
  });
  console.log('Seeded Finance user:', financeUser.email);

  await prisma.warehouseAccess.upsert({
    where: {
      userId_warehouseId: {
        userId: financeUser.id,
        warehouseId: 1,
      },
    },
    update: {},
    create: {
      userId: financeUser.id,
      warehouseId: 1,
    },
  });
  console.log('Seeded WarehouseAccess for Finance');

  console.log('Seeding completed successfully!');
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
