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
    update: { tenantId: tenant.id, passwordHash, storeIds: [store1.id, store2.id] },
    create: {
      tenantId: tenant.id,
      email: 'manager@demo.vn',
      passwordHash,
      fullName: 'Trần Văn Quản Lý',
      phone: '0902222333',
      role: UserRole.MANAGER,
      storeIds: [store1.id, store2.id],
    },
  });

  await prisma.user.upsert({
    where: { email: 'cashier@demo.vn' },
    update: { tenantId: tenant.id, passwordHash, storeIds: [store1.id] },
    create: {
      tenantId: tenant.id,
      email: 'cashier@demo.vn',
      passwordHash,
      fullName: 'Lê Thị Thu Ngân',
      phone: '0903333444',
      role: UserRole.CASHIER,
      storeIds: [store1.id],
    },
  });

  // Categories — F&B Quán Thịt nướng & Lẩu + Đồ uống + Dịch vụ tính giờ + Bán lẻ kèm
  const categoryData = [
    { name: 'Thịt nướng BBQ', code: 'THIT_NUONG', sortOrder: 1 },
    { name: 'Lẩu & Món nóng', code: 'LAU_MON_NONG', sortOrder: 2 },
    { name: 'Đồ uống & Bia', code: 'DO_UONG', sortOrder: 3 },
    { name: 'Dịch vụ Phòng VIP', code: 'DICH_VU_VIP', sortOrder: 4 },
    { name: 'Đồ ăn kèm & Tạp hóa', code: 'AN_KEM', sortOrder: 5 },
  ];

  const categories: Record<string, string> = {};
  for (const cat of categoryData) {
    const existing = await prisma.category.findFirst({
      where: { tenantId: tenant.id, code: cat.code },
    });
    const record = existing
      ? existing
      : await prisma.category.create({
          data: { tenantId: tenant.id, ...cat },
        });
    categories[cat.code] = record.id;
  }

  // Vietnamese F&B + Retail sample menu for Quan Thit
  const productsData = [
    {
      sku: 'QT001',
      barcode: '8938501000011',
      name: 'Thịt nướng BBQ tổng hợp',
      unit: 'Đĩa',
      price: 189000,
      cost: 115000,
      cat: 'THIT_NUONG',
      trackStock: true,
      qty1: 80,
      qty2: 60,
      variants: {
        modifiers: [
          { name: 'Thêm sốt phô mai', price: 25000 },
          { name: 'Thêm sốt tiêu đen', price: 15000 },
          { name: 'Cay nhiều', price: 0 },
        ],
      },
    },
    {
      sku: 'QT002',
      barcode: '8938501000028',
      name: 'Ba chỉ nướng',
      unit: 'Đĩa',
      price: 119000,
      cost: 72000,
      cat: 'THIT_NUONG',
      trackStock: true,
      qty1: 100,
      qty2: 80,
      variants: {
        modifiers: [
          { name: 'Sốt Bulgogi', price: 0 },
          { name: 'Sốt cay Hàn Quốc', price: 10000 },
          { name: 'Thêm rau cuốn', price: 15000 },
        ],
      },
    },
    {
      sku: 'QT003',
      barcode: '8938501000035',
      name: 'Nầm bò nướng',
      unit: 'Đĩa',
      price: 139000,
      cost: 85000,
      cat: 'THIT_NUONG',
      trackStock: true,
      qty1: 75,
      qty2: 50,
      variants: {
        modifiers: [
          { name: 'Sốt chao đặc biệt', price: 10000 },
          { name: 'Bơ tỏi', price: 15000 },
        ],
      },
    },
    {
      sku: 'QT004',
      barcode: '8938501000042',
      name: 'Ba chỉ bò Mỹ cuộn nấm',
      unit: 'Đĩa',
      price: 129000,
      cost: 78000,
      cat: 'THIT_NUONG',
      trackStock: true,
      qty1: 90,
      qty2: 65,
      variants: {
        modifiers: [{ name: 'Thêm nấm kim châm', price: 20000 }],
      },
    },
    {
      sku: 'QT005',
      barcode: '8938501000059',
      name: 'Sườn sụn nướng mật ong',
      unit: 'Đĩa',
      price: 125000,
      cost: 75000,
      cat: 'THIT_NUONG',
      trackStock: true,
      qty1: 70,
      qty2: 50,
      variants: {
        modifiers: [{ name: 'Thêm mật ong', price: 10000 }],
      },
    },
    {
      sku: 'QT006',
      barcode: '8938501000066',
      name: 'Lẩu Thái hải sản',
      unit: 'Nồi',
      price: 289000,
      cost: 175000,
      cat: 'LAU_MON_NONG',
      trackStock: true,
      qty1: 45,
      qty2: 35,
      variants: {
        modifiers: [
          { name: 'Size Lớn (+tôm mực)', price: 80000 },
          { name: 'Thêm rau lẩu', price: 25000 },
          { name: 'Thêm mì gói', price: 15000 },
        ],
      },
    },
    {
      sku: 'QT007',
      barcode: '8938501000073',
      name: 'Lẩu bò nhúng dấm',
      unit: 'Nồi',
      price: 269000,
      cost: 165000,
      cat: 'LAU_MON_NONG',
      trackStock: true,
      qty1: 40,
      qty2: 30,
      variants: {
        modifiers: [{ name: 'Thêm bắp bò', price: 95000 }],
      },
    },
    {
      sku: 'QT008',
      barcode: '8935001712015',
      name: 'Bia Tiger',
      unit: 'Lon',
      price: 25000,
      cost: 17500,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 240,
      qty2: 180,
      variants: {
        modifiers: [
          { name: 'Ướp lạnh', price: 0 },
          { name: 'Thêm đá viên', price: 5000 },
        ],
      },
    },
    {
      sku: 'QT009',
      barcode: '8934588012112',
      name: 'Coca-Cola',
      unit: 'Lon',
      price: 18000,
      cost: 10000,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 200,
      qty2: 150,
      variants: {
        modifiers: [
          { name: 'Có đá', price: 0 },
          { name: 'Không đá', price: 0 },
        ],
      },
    },
    {
      sku: 'QT010',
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
      sku: 'QT011',
      barcode: '8938501000110',
      name: 'Trà chanh',
      unit: 'Ly',
      price: 20000,
      cost: 7000,
      cat: 'DO_UONG',
      trackStock: true,
      qty1: 150,
      qty2: 100,
      variants: {
        modifiers: [
          { name: 'Ít đường', price: 0 },
          { name: 'Ít đá', price: 0 },
          { name: 'Thêm trân châu trắng', price: 8000 },
        ],
      },
    },
    {
      sku: 'QT012',
      barcode: '8938501000127',
      name: 'Phòng VIP tính giờ',
      unit: 'Giờ',
      price: 150000,
      cost: 30000,
      cat: 'DICH_VU_VIP',
      trackStock: false,
      qty1: 999,
      qty2: 999,
      variants: {
        isTimed: true,
        hourlyRate: 150000,
        roundMinutes: 15,
        modifiers: [
          { name: 'Loa Karaoke', price: 50000 },
          { name: 'Khăn lạnh VIP (set 6)', price: 30000 },
        ],
      },
    },
    {
      sku: 'QT013',
      barcode: '8938501000134',
      name: 'Kim chi cải thảo',
      unit: 'Đĩa',
      price: 25000,
      cost: 10000,
      cat: 'AN_KEM',
      trackStock: true,
      qty1: 120,
      qty2: 90,
    },
    {
      sku: 'QT014',
      barcode: '8938501000141',
      name: 'Khoai tây chiên bơ tỏi',
      unit: 'Đĩa',
      price: 45000,
      cost: 18000,
      cat: 'AN_KEM',
      trackStock: true,
      qty1: 90,
      qty2: 70,
      variants: {
        modifiers: [{ name: 'Lắc phô mai', price: 10000 }],
      },
    },
  ];

  for (const p of productsData) {
    const product = await prisma.product.upsert({
      where: { tenantId_sku: { tenantId: tenant.id, sku: p.sku } },
      update: {
        name: p.name,
        price: p.price,
        cost: p.cost,
        unit: p.unit,
        trackStock: p.trackStock,
        variants: p.variants ?? undefined,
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
