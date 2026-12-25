import { PrismaClient, UserRole, PromotionType, BankProvider } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Quan Thit database...');

  const tenant = await prisma.tenant.upsert({
    where: { code: 'QUANTHIT' },
    update: {
      name: 'Quán Thịt (Quan Thit)',
    },
    create: {
      name: 'Quán Thịt (Quan Thit)',
      code: 'QUANTHIT',
      phone: '0901234567',
      address: '123 Nguyễn Trãi, Quận 1, TP. Hồ Chí Minh',
    },
  });

  const store1 = await prisma.store.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'QT01' } },
    update: {
      name: 'Quan Thit - Cơ sở 1',
    },
    create: {
      tenantId: tenant.id,
      name: 'Quan Thit - Cơ sở 1',
      code: 'QT01',
      phone: '0901234567',
      address: '123 Nguyễn Trãi, Quận 1, TP. HCM',
    },
  });

  const store2 = await prisma.store.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'QT02' } },
    update: {
      name: 'Quan Thit - Cơ sở 2',
    },
    create: {
      tenantId: tenant.id,
      name: 'Quan Thit - Cơ sở 2',
      code: 'QT02',
      phone: '0907654321',
      address: '456 Võ Văn Tần, Quận 3, TP. HCM',
    },
  });

  const passwordHash = await bcrypt.hash('123456', 10);

  await prisma.user.upsert({
    where: { email: 'admin@demo.vn' },
    update: { tenantId: tenant.id, passwordHash, storeIds: [store1.id, store2.id] },
    create: {
      tenantId: tenant.id,
      email: 'admin@demo.vn',
      passwordHash,
      fullName: 'Bùi Văn Đạt (Chủ Quán Thịt)',
      phone: '0901234567',
      role: UserRole.OWNER,
      storeIds: [store1.id, store2.id],
    },
  });

  await prisma.user.upsert({
    where: { email: 'manager@demo.vn' },
    update: { tenantId: tenant.id, fullName: 'Trần Thị Quản Lý', passwordHash, storeIds: [store1.id, store2.id] },
    create: {
      tenantId: tenant.id,
      email: 'manager@demo.vn',
      passwordHash,
      fullName: 'Trần Thị Quản Lý',
      phone: '0902222333',
      role: UserRole.MANAGER,
      storeIds: [store1.id, store2.id],
    },
  });

  await prisma.user.upsert({
    where: { email: 'cashier@demo.vn' },
    update: { tenantId: tenant.id, fullName: 'Lê Thu Ngân', passwordHash, storeIds: [store1.id] },
    create: {
      tenantId: tenant.id,
      email: 'cashier@demo.vn',
      passwordHash,
      fullName: 'Lê Thu Ngân',
      phone: '0903333444',
      role: UserRole.CASHIER,
      storeIds: [store1.id],
    },
  });

  // Default single outdoor area (no floors, no VIP rooms)
  const defaultArea = { id: 'area-1', name: 'Ngoài sân' };
  console.log(`Default seating area: ${defaultArea.name} (15 outdoor tables: Bàn 01 → Bàn 15)`);

  // Categories — ONLY 2 clean categories: Món nướng & Đồ uống (NO Lẩu, NO VIP)
  const categoryData = [
    { name: 'Món nướng', code: 'MON_NUONG', sortOrder: 1 },
    { name: 'Đồ uống', code: 'DO_UONG', sortOrder: 2 },
  ];

  await prisma.category.updateMany({
    where: {
      tenantId: tenant.id,
      code: { notIn: ['MON_NUONG', 'DO_UONG'] },
    },
    data: { isActive: false },
  });

  const categories: Record<string, string> = {};
  for (const cat of categoryData) {
    const existing = await prisma.category.findFirst({
      where: { tenantId: tenant.id, code: cat.code },
    });
    const record = existing
      ? await prisma.category.update({
          where: { id: existing.id },
          data: { name: cat.name, sortOrder: cat.sortOrder, isActive: true },
        })
      : await prisma.category.create({
          data: { tenantId: tenant.id, ...cat },
        });
    categories[cat.code] = record.id;
  }

  // Vietnamese Outdoor Grill Menu (ONLY Món nướng + Đồ uống — 17 items)
  const productsData = [
    {
      sku: 'QT001',
      barcode: '8938501000011',
      name: 'Ba chỉ bò Mỹ nướng',
      unit: 'Đĩa',
      price: 85000,
      cost: 52000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 100,
      qty2: 80,
      variants: {
        modifiers: [
          { name: 'Ít cay', price: 0 },
          { name: 'Cay vừa', price: 0 },
          { name: 'Thêm bơ', price: 10000 },
          { name: 'Thêm sốt me', price: 5000 },
        ],
      },
    },
    {
      sku: 'QT002',
      barcode: '8938501000028',
      name: 'Ba chỉ heo nướng',
      unit: 'Đĩa',
      price: 75000,
      cost: 45000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 100,
      qty2: 80,
      variants: {
        modifiers: [
          { name: 'Ít cay', price: 0 },
          { name: 'Cay vừa', price: 0 },
          { name: 'Thêm rau cuốn', price: 10000 },
        ],
      },
    },
    {
      sku: 'QT003',
      barcode: '8938501000035',
      name: 'Nầm bò nướng bơ tỏi',
      unit: 'Đĩa',
      price: 95000,
      cost: 58000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 80,
      qty2: 60,
      variants: {
        modifiers: [
          { name: 'Nhiều bơ', price: 0 },
          { name: 'Ít tỏi', price: 0 },
          { name: 'Cay vừa', price: 0 },
        ],
      },
    },
    {
      sku: 'QT004',
      barcode: '8938501000042',
      name: 'Bò cuộn nấm kim châm',
      unit: 'Đĩa',
      price: 90000,
      cost: 55000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 90,
      qty2: 65,
      variants: {
        modifiers: [
          { name: 'Thêm phô mai', price: 20000 },
          { name: 'Ít cay', price: 0 },
        ],
      },
    },
    {
      sku: 'QT005',
      barcode: '8938501000059',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 85000,
      cost: 52000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 80,
      qty2: 60,
    },
    {
      sku: 'QT006',
      barcode: '8938501000066',
      name: 'Thịt dải heo nướng',
      unit: 'Đĩa',
      price: 95000,
      cost: 58000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 75,
      qty2: 55,
    },
    {
      sku: 'QT007',
      barcode: '8938501000073',
      name: 'Lòng non nướng giòn',
      unit: 'Đĩa',
      price: 80000,
      cost: 48000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 75,
      qty2: 55,
    },
    {
      sku: 'QT008',
      barcode: '8938501000080',
      name: 'Bạch tuộc nướng sa tế',
      unit: 'Đĩa',
      price: 110000,
      cost: 68000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 70,
      qty2: 50,
      variants: {
        modifiers: [
          { name: 'Ít cay', price: 0 },
          { name: 'Cay nhiều', price: 0 },
        ],
      },
    },
    {
      sku: 'QT009',
      barcode: '8938501000097',
      name: 'Combo nướng 2 người',
      unit: 'Set',
      price: 249000,
      cost: 150000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 60,
      qty2: 45,
    },
    {
      sku: 'QT010',
      barcode: '8938501000103',
      name: 'Combo nướng 4 người',
      unit: 'Set',
      price: 469000,
      cost: 285000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 45,
      qty2: 35,
    },
    {
      sku: 'QT011',
      barcode: '8938501000110',
      name: 'Bánh mì bơ nướng',
      unit: 'Cái',
      price: 15000,
      cost: 6000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 150,
      qty2: 100,
    },
    {
      sku: 'QT012',
      barcode: '8938501000127',
      name: 'Rau củ & Đậu bắp nướng',
      unit: 'Đĩa',
      price: 25000,
      cost: 10000,
      cat: 'MON_NUONG',
      trackStock: true,
      qty1: 120,
      qty2: 90,
    },
    {
      sku: 'QT013',
      barcode: '8935001712015',
      name: 'Bia Tiger',
      unit: 'Chai',
      price: 25000,
      cost: 17500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 240,
      qty2: 180,
    },
    {
      sku: 'QT014',
      barcode: '8935001712022',
      name: 'Bia Hà Nội',
      unit: 'Chai',
      price: 20000,
      cost: 13500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 240,
      qty2: 180,
    },
    {
      sku: 'QT015',
      barcode: '8934588012112',
      name: 'Coca-Cola',
      unit: 'Lon',
      price: 15000,
      cost: 9500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 200,
      qty2: 150,
    },
    {
      sku: 'QT016',
      barcode: '8934588022227',
      name: 'Nước suối',
      unit: 'Chai',
      price: 10000,
      cost: 4500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 250,
      qty2: 180,
    },
    {
      sku: 'QT017',
      barcode: '8938501000172',
      name: 'Trà đá',
      unit: 'Ly',
      price: 5000,
      cost: 1500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 300,
      qty2: 200,
    },
  ];

  for (const p of productsData) {
    const product = await prisma.product.upsert({
      where: { tenantId_sku: { tenantId: tenant.id, sku: p.sku } },
      update: {
        categoryId: categories[p.cat],
        barcode: p.barcode,
        name: p.name,
        price: p.price,
        cost: p.cost,
        unit: p.unit,
        trackStock: p.trackStock,
        variants: p.variants ?? undefined,
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        categoryId: categories[p.cat],
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        unit: p.unit,
        price: p.price,
        cost: p.cost,
        trackStock: p.trackStock,
        variants: p.variants ?? undefined,
      },
    });

    await prisma.inventory.upsert({
      where: { productId_storeId: { productId: product.id, storeId: store1.id } },
      update: {},
      create: { tenantId: tenant.id, productId: product.id, storeId: store1.id, qty: p.qty1, minQty: 10 },
    });

    await prisma.inventory.upsert({
      where: { productId_storeId: { productId: product.id, storeId: store2.id } },
      update: {},
      create: { tenantId: tenant.id, productId: product.id, storeId: store2.id, qty: p.qty2, minQty: 10 },
    });
  }

  // Sample Customer
  const existingCustomer = await prisma.customer.findFirst({
    where: { tenantId: tenant.id, phone: '0912345678' },
  });
  if (!existingCustomer) {
    await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        name: 'Phạm Thị Lan (Khách thân thiết)',
        phone: '0912345678',
        address: '88 Lê Lợi, Quận 1, TP. HCM',
        points: 250,
        debt: 0,
      },
    });
  }

  // Sample Supplier
  const existingSupplier = await prisma.supplier.findFirst({
    where: { tenantId: tenant.id, phone: '02838221100' },
  });
  if (!existingSupplier) {
    await prisma.supplier.create({
      data: {
        tenantId: tenant.id,
        name: 'Công ty Thực phẩm Tươi sống & Thịt nhập khẩu Việt',
        phone: '02838221100',
        email: 'sales@thucphamviet.vn',
        address: 'KCN Tân Bình, TP. HCM',
        taxCode: '0301234567',
        debt: 0,
      },
    });
  }

  // Sample Promotion
  const existingPromo = await prisma.promotion.findFirst({
    where: { tenantId: tenant.id, code: 'GIAM10' },
  });
  if (!existingPromo) {
    const now = new Date();
    const nextYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    await prisma.promotion.create({
      data: {
        tenantId: tenant.id,
        name: 'Quán Thịt — Giảm 10% cho bàn từ 300.000đ',
        code: 'GIAM10',
        type: PromotionType.PERCENT,
        value: 10,
        conditions: { minOrderTotal: 300000, maxDiscount: 100000 },
        startAt: now,
        endAt: nextYear,
        isActive: true,
      },
    });
  }

  // Default VietQR Bank Account (MB Bank BIN: 970422 - BUI VAN DAT)
  await prisma.bankAccount.upsert({
    where: {
      tenantId_bankBin_accountNo: {
        tenantId: tenant.id,
        bankBin: '970422',
        accountNo: '6522082003',
      },
    },
    update: {
      bankName: 'MB Bank',
      accountName: 'BUI VAN DAT',
      isDefault: true,
      isActive: true,
    },
    create: {
      tenantId: tenant.id,
      storeId: store1.id,
      bankBin: '970422',
      bankName: 'MB Bank',
      accountNo: '6522082003',
      accountName: 'BUI VAN DAT',
      provider: BankProvider.SEPAY,
      webhookSecret: process.env.SEPAY_API_KEY || 'sepay-demo-api-key',
      isDefault: true,
      isActive: true,
    },
  });

  console.log('Quan Thit seed completed successfully!');
  console.log('Demo logins (password: 123456):');
  console.log('  OWNER:   admin@demo.vn');
  console.log('  MANAGER: manager@demo.vn');
  console.log('  CASHIER: cashier@demo.vn');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
