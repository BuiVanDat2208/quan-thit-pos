import { PrismaClient, UserRole, BankProvider } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding clean Quan Thit database (Owner only)...');

  const tenant = await prisma.tenant.upsert({
    where: { code: 'QUANTHIT' },
    update: {
      name: 'Quán Thịt',
      phone: '0342236598',
      address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà',
    },
    create: {
      name: 'Quán Thịt',
      code: 'QUANTHIT',
      phone: '0342236598',
      address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà',
    },
  });

  const store = await prisma.store.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'QT01' } },
    update: {
      name: 'Quán Thịt',
      phone: '0342236598',
      address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà',
    },
    create: {
      tenantId: tenant.id,
      name: 'Quán Thịt',
      code: 'QT01',
      phone: '0342236598',
      address: 'Kiot 50, HH02-2B Khu đô thị Thanh Hà',
    },
  });

  const passwordHash = await bcrypt.hash('123456', 10);

  await prisma.user.upsert({
    where: { email: 'admin@demo.vn' },
    update: {
      tenantId: tenant.id,
      fullName: 'Bùi Văn Đạt (Chủ quán)',
      phone: '0901234567',
      passwordHash,
      role: UserRole.OWNER,
      storeIds: [store.id],
      isActive: true,
    },
    create: {
      tenantId: tenant.id,
      email: 'admin@demo.vn',
      passwordHash,
      fullName: 'Bùi Văn Đạt (Chủ quán)',
      phone: '0901234567',
      role: UserRole.OWNER,
      storeIds: [store.id],
      isActive: true,
    },
  });

  // 4 official categories: Món nướng, Combo nướng, Đồ ăn kèm, Đồ uống
  const categoryData = [
    { name: 'Món nướng', code: 'MON_NUONG', sortOrder: 1 },
    { name: 'Combo nướng', code: 'COMBO_NUONG', sortOrder: 2 },
    { name: 'Đồ ăn kèm', code: 'DO_AN_KEM', sortOrder: 3 },
    { name: 'Đồ uống', code: 'DO_UONG', sortOrder: 4 },
  ];

  const categoryByCode: Record<string, string> = {};
  for (const cat of categoryData) {
    const existing = await prisma.category.findFirst({
      where: { tenantId: tenant.id, code: cat.code },
    });
    if (existing) {
      await prisma.category.update({
        where: { id: existing.id },
        data: { name: cat.name, sortOrder: cat.sortOrder, isActive: true },
      });
      categoryByCode[cat.code] = existing.id;
    } else {
      const created = await prisma.category.create({
        data: { tenantId: tenant.id, ...cat },
      });
      categoryByCode[cat.code] = created.id;
    }
  }

  const officialProducts = [
    { sku: 'QT-MN01', name: 'Bò nhỏ', price: 89000, cost: 45000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN02', name: 'Bò to', price: 178000, cost: 90000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN03', name: 'Nầm nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN04', name: 'Nầm to', price: 158000, cost: 80000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN05', name: 'Vai nhỏ', price: 89000, cost: 45000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN06', name: 'Vai to', price: 178000, cost: 90000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN07', name: 'Diềm nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN08', name: 'Diềm to', price: 158000, cost: 80000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN09', name: 'Dẻ sườn nhỏ', price: 79000, cost: 40000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN10', name: 'Dẻ sườn to', price: 158000, cost: 80000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN11', name: 'U hoa nhỏ', price: 99000, cost: 50000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN12', name: 'U hoa to', price: 198000, cost: 100000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN13', name: 'Ba chỉ nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN14', name: 'Ba chỉ to', price: 138000, cost: 68000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN15', name: 'Nọng nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN16', name: 'Nọng to', price: 138000, cost: 68000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN17', name: 'Má heo nhỏ', price: 69000, cost: 34000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN18', name: 'Má heo to', price: 138000, cost: 68000, unit: 'Đĩa', catCode: 'MON_NUONG' },
    { sku: 'QT-MN19', name: 'Rau củ nướng', price: 20000, cost: 8000, unit: 'Set', catCode: 'MON_NUONG' },
    { sku: 'QT-CB01', name: 'Combo 2 người', price: 299000, cost: 150000, unit: 'Combo', catCode: 'COMBO_NUONG' },
    { sku: 'QT-CB02', name: 'Combo 3-4 người', price: 599000, cost: 300000, unit: 'Combo', catCode: 'COMBO_NUONG' },
    { sku: 'QT-AK01', name: 'Kim chi', price: 20000, cost: 8000, unit: 'Đĩa', catCode: 'DO_AN_KEM' },
    { sku: 'QT-AK02', name: 'Bánh mì bơ', price: 15000, cost: 6000, unit: 'Phần', catCode: 'DO_AN_KEM' },
    { sku: 'QT-AK03', name: 'Củ đậu / Dưa chuột', price: 15000, cost: 6000, unit: 'Đĩa', catCode: 'DO_AN_KEM' },
    { sku: 'QT-AK04', name: 'Khoai tây', price: 35000, cost: 14000, unit: 'Đĩa', catCode: 'DO_AN_KEM' },
    { sku: 'QT-AK05', name: 'Gà vòng chiên', price: 50000, cost: 22000, unit: 'Đĩa', catCode: 'DO_AN_KEM' },
    { sku: 'QT-DU01', name: 'Sâm dứa ca', price: 20000, cost: 6000, unit: 'Ca', catCode: 'DO_UONG' },
    { sku: 'QT-DU02', name: 'Sâm dứa cốc', price: 7000, cost: 2500, unit: 'Cốc', catCode: 'DO_UONG' },
    { sku: 'QT-DU03', name: 'Coca', price: 15000, cost: 8000, unit: 'Lon', catCode: 'DO_UONG' },
    { sku: 'QT-DU04', name: 'Nước cam', price: 15000, cost: 8000, unit: 'Lon', catCode: 'DO_UONG' },
    { sku: 'QT-DU05', name: 'Nước lọc', price: 10000, cost: 4000, unit: 'Chai', catCode: 'DO_UONG' },
    { sku: 'QT-DU06', name: 'Bia Sài Gòn', price: 20000, cost: 12000, unit: 'Chai', catCode: 'DO_UONG' },
  ];

  for (const prod of officialProducts) {
    await prisma.product.upsert({
      where: { tenantId_sku: { tenantId: tenant.id, sku: prod.sku } },
      update: {
        categoryId: categoryByCode[prod.catCode],
        name: prod.name,
        price: prod.price,
        costPrice: prod.cost,
        unit: prod.unit,
        trackStock: false,
        isActive: true,
      },
      create: {
        tenantId: tenant.id,
        categoryId: categoryByCode[prod.catCode],
        sku: prod.sku,
        name: prod.name,
        price: prod.price,
        costPrice: prod.cost,
        unit: prod.unit,
        trackStock: false,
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
      storeId: store.id,
      bankName: 'MB Bank',
      accountName: 'BUI VAN DAT',
      provider: BankProvider.SEPAY,
      isDefault: true,
      isActive: true,
    },
    create: {
      tenantId: tenant.id,
      storeId: store.id,
      bankBin: '970422',
      bankName: 'MB Bank',
      accountNo: '6522082003',
      accountName: 'BUI VAN DAT',
      provider: BankProvider.SEPAY,
      webhookSecret: process.env.SEPAY_API_KEY || 'demo-sepay-key',
      isDefault: true,
      isActive: true,
    },
  });

  console.log('Quan Thit clean seed completed successfully!');
  console.log('Owner account: admin@demo.vn / 0901234567 / 123456');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
