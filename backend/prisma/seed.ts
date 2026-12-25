import { PrismaClient, UserRole, BankProvider } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding clean Quan Thit database (Owner only)...');

  const tenant = await prisma.tenant.upsert({
    where: { code: 'QUANTHIT' },
    update: {
      name: 'Quán Thịt',
      phone: '0901234567',
      address: '',
    },
    create: {
      name: 'Quán Thịt',
      code: 'QUANTHIT',
      phone: '0901234567',
      address: '',
    },
  });

  const store = await prisma.store.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'QT01' } },
    update: {
      name: 'Quán Thịt',
      phone: '0901234567',
      address: '',
    },
    create: {
      tenantId: tenant.id,
      name: 'Quán Thịt',
      code: 'QT01',
      phone: '0901234567',
      address: '',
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

  // 2 empty categories: Món nướng & Đồ uống
  const categoryData = [
    { name: 'Món nướng', code: 'MON_NUONG', sortOrder: 1 },
    { name: 'Đồ uống', code: 'DO_UONG', sortOrder: 2 },
  ];

  for (const cat of categoryData) {
    const existing = await prisma.category.findFirst({
      where: { tenantId: tenant.id, code: cat.code },
    });
    if (existing) {
      await prisma.category.update({
        where: { id: existing.id },
        data: { name: cat.name, sortOrder: cat.sortOrder, isActive: true },
      });
    } else {
      await prisma.category.create({
        data: { tenantId: tenant.id, ...cat },
      });
    }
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
