import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DebtPartyType,
  DebtTxType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ShiftStatus,
  StockMovementType,
} from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { generateVietQr } from '../../common/utils/vietqr';
import { PrismaService } from '../../prisma/prisma.service';
import { PromotionsService } from '../promotions/promotions.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CreateOrderDto, PayOrderDto, VietQrOrderDto } from './orders.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly promotionsService: PromotionsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private generateOrderCode(): string {
    const now = new Date();
    const ymd = `${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `DH${ymd}${rand}`;
  }

  async createOrder(user: AuthUser, headerStoreId: string | undefined, dto: CreateOrderDto) {
    const storeId = dto.storeId || headerStoreId;
    if (!storeId) {
      throw new BadRequestException('X-Store-Id header or storeId is required');
    }

    // Idempotency check by clientId for offline sync
    if (dto.clientId) {
      const existing = await this.prisma.order.findUnique({
        where: { tenantId_clientId: { tenantId: user.tenantId, clientId: dto.clientId } },
        include: { items: true, payments: true, customer: true },
      });
      if (existing) {
        return existing;
      }
    }

    const productIds = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: { tenantId: user.tenantId, id: { in: productIds } },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    const builtItems = dto.items.map((item) => {
      const product = productMap.get(item.productId);
      if (!product) {
        throw new NotFoundException(`Product ${item.productId} not found`);
      }
      const price = item.price ?? product.price;
      const itemDiscount = item.discount ?? 0;
      const subtotal = Math.max(0, price * item.qty - itemDiscount);
      return {
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        unit: product.unit,
        qty: item.qty,
        price,
        cost: product.cost,
        discount: itemDiscount,
        subtotal,
        trackStock: product.trackStock,
      };
    });

    const subtotal = builtItems.reduce((sum, i) => sum + i.subtotal, 0);

    // Promotion calculation
    let promoDiscount = 0;
    let resolvedPromoId: string | undefined;
    if (dto.promotionId || dto.promotionCode) {
      const promo = await this.promotionsService.resolvePromotion(
        user.tenantId,
        dto.promotionId,
        dto.promotionCode,
      );
      if (promo) {
        resolvedPromoId = promo.id;
        promoDiscount = this.promotionsService.calculateDiscount(
          promo,
          subtotal,
          builtItems.map((i) => ({ productId: i.productId, qty: i.qty, price: i.price })),
        );
      }
    }

    const manualDiscount = dto.discount ?? 0;
    const totalDiscount = Math.min(subtotal, promoDiscount + manualDiscount);
    const total = Math.max(0, subtotal - totalDiscount);

    // Auto-attach active shift if not specified
    let shiftId = dto.shiftId;
    if (!shiftId) {
      const openShift = await this.prisma.shift.findFirst({
        where: {
          tenantId: user.tenantId,
          storeId,
          userId: user.id,
          status: ShiftStatus.OPEN,
        },
        orderBy: { openedAt: 'desc' },
      });
      shiftId = openShift?.id;
    }

    const code = (dto.code || this.generateOrderCode()).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const initialStatus = dto.status ?? OrderStatus.PENDING_PAYMENT;

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          storeId,
          customerId: dto.customerId,
          userId: user.id,
          shiftId,
          promotionId: resolvedPromoId,
          code,
          status: initialStatus,
          subtotal,
          discount: totalDiscount,
          total,
          paid: 0,
          debt: 0,
          note: dto.note,
          clientId: dto.clientId,
          items: {
            create: builtItems.map(({ trackStock: _ts, ...item }) => item),
          },
        },
        include: { items: true, payments: true, customer: true },
      });

      // Deduct inventory if not DRAFT
      if (initialStatus !== OrderStatus.DRAFT) {
        for (const item of builtItems) {
          if (!item.trackStock) continue;
          const inv = await tx.inventory.findUnique({
            where: { productId_storeId: { productId: item.productId, storeId } },
          });
          const qtyBefore = inv?.qty ?? 0;
          const qtyAfter = qtyBefore - item.qty;

          await tx.inventory.upsert({
            where: { productId_storeId: { productId: item.productId, storeId } },
            create: {
              tenantId: user.tenantId,
              productId: item.productId,
              storeId,
              qty: qtyAfter,
            },
            update: { qty: qtyAfter },
          });

          await tx.stockMovement.create({
            data: {
              tenantId: user.tenantId,
              storeId,
              productId: item.productId,
              type: StockMovementType.SALE,
              qtyChange: -item.qty,
              qtyBefore,
              qtyAfter,
              refType: 'ORDER',
              refId: created.id,
              note: `Bán hàng đơn ${created.code}`,
              createdBy: user.id,
            },
          });
        }
      }

      return created;
    });

    // Optional immediate payment
    if (dto.paymentMethod && (dto.paidAmount ?? total) > 0) {
      const paidOrder = await this.payOrder(user, order.id, {
        method: dto.paymentMethod,
        amount: dto.paidAmount ?? total,
      });
      return paidOrder;
    }

    this.realtime.emitOrderUpdated(storeId, order);
    this.realtime.emitInventoryUpdated(storeId, { storeId, orderId: order.id, action: 'SALE' });

    return order;
  }

  async payOrder(user: AuthUser, orderId: string, dto: PayOrderDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: { items: true, payments: true, customer: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REFUNDED) {
      throw new BadRequestException(`Cannot pay an order with status ${order.status}`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          tenantId: user.tenantId,
          orderId: order.id,
          method: dto.method,
          amount: dto.amount,
          status: PaymentStatus.COMPLETED,
          reference: dto.reference,
          note: dto.note,
        },
      });

      let newPaid = order.paid;
      let newDebt = order.debt;

      if (dto.method === PaymentMethod.DEBT) {
        if (!order.customerId) {
          throw new BadRequestException('Customer is required for DEBT payment');
        }
        newDebt += dto.amount;
        const customer = await tx.customer.update({
          where: { id: order.customerId },
          data: { debt: { increment: dto.amount } },
        });
        await tx.debtTransaction.create({
          data: {
            tenantId: user.tenantId,
            partyType: DebtPartyType.CUSTOMER,
            customerId: order.customerId,
            type: DebtTxType.INCREASE,
            amount: dto.amount,
            balanceAfter: customer.debt,
            method: PaymentMethod.DEBT,
            refId: order.id,
            note: `Ghi nợ đơn hàng ${order.code}`,
            createdBy: user.id,
          },
        });
      } else {
        newPaid += dto.amount;
      }

      const settled = newPaid + newDebt >= order.total;
      const newStatus = settled ? OrderStatus.PAID : OrderStatus.PENDING_PAYMENT;

      // Award loyalty points (1 point per 10,000 VND) when transitioning to PAID
      if (settled && order.status !== OrderStatus.PAID && order.customerId) {
        const earnedPoints = Math.floor(order.total / 10000);
        if (earnedPoints > 0) {
          await tx.customer.update({
            where: { id: order.customerId },
            data: { points: { increment: earnedPoints } },
          });
        }
      }

      return tx.order.update({
        where: { id: order.id },
        data: {
          paid: newPaid,
          debt: newDebt,
          status: newStatus,
        },
        include: { items: true, payments: true, customer: true },
      });
    });

    this.realtime.emitOrderUpdated(order.storeId, updated);
    return updated;
  }

  async cancelOrder(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.CANCELLED) return order;
    if (order.status === OrderStatus.PAID) {
      throw new BadRequestException('Paid orders must be refunded instead of cancelled');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (order.status !== OrderStatus.DRAFT) {
        await this.restoreInventoryTx(tx, user.tenantId, order.storeId, order.id, order.code, order.items, user.id);
      }
      return tx.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.CANCELLED },
        include: { items: true, payments: true, customer: true },
      });
    });

    this.realtime.emitOrderUpdated(order.storeId, updated);
    this.realtime.emitInventoryUpdated(order.storeId, { storeId: order.storeId, orderId: order.id, action: 'CANCEL' });
    return updated;
  }

  async refundOrder(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: { items: true, payments: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.REFUNDED) return order;
    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cancelled orders cannot be refunded');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.restoreInventoryTx(tx, user.tenantId, order.storeId, order.id, order.code, order.items, user.id);

      await tx.payment.updateMany({
        where: { orderId: order.id, status: PaymentStatus.COMPLETED },
        data: { status: PaymentStatus.REFUNDED },
      });

      if (order.debt > 0 && order.customerId) {
        const customer = await tx.customer.update({
          where: { id: order.customerId },
          data: { debt: { decrement: order.debt } },
        });
        await tx.debtTransaction.create({
          data: {
            tenantId: user.tenantId,
            partyType: DebtPartyType.CUSTOMER,
            customerId: order.customerId,
            type: DebtTxType.PAYMENT,
            amount: order.debt,
            balanceAfter: Math.max(0, customer.debt),
            refId: order.id,
            note: `Hoàn nợ do trả hàng đơn ${order.code}`,
            createdBy: user.id,
          },
        });
      }

      return tx.order.update({
        where: { id: order.id },
        data: { status: OrderStatus.REFUNDED, debt: 0 },
        include: { items: true, payments: true, customer: true },
      });
    });

    this.realtime.emitOrderUpdated(order.storeId, updated);
    this.realtime.emitInventoryUpdated(order.storeId, { storeId: order.storeId, orderId: order.id, action: 'REFUND' });
    return updated;
  }

  async generateOrderVietQr(user: AuthUser, orderId: string, dto: VietQrOrderDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
    });
    if (!order) throw new NotFoundException('Order not found');

    let bankAccount = dto.bankAccountId
      ? await this.prisma.bankAccount.findFirst({
          where: { id: dto.bankAccountId, tenantId: user.tenantId, isActive: true },
        })
      : await this.prisma.bankAccount.findFirst({
          where: {
            tenantId: user.tenantId,
            isActive: true,
            OR: [{ storeId: order.storeId }, { storeId: null }],
          },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
        });

    if (!bankAccount) {
      bankAccount = await this.prisma.bankAccount.findFirst({
        where: { tenantId: user.tenantId, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });
    }

    if (!bankAccount) {
      throw new BadRequestException('No active bank account configured for VietQR');
    }

    const remaining = Math.max(0, order.total - order.paid);
    const amount = dto.amount ?? (remaining > 0 ? remaining : order.total);
    const content = `MS${order.code}`;

    const qr = await generateVietQr({
      bankBin: bankAccount.bankBin,
      accountNo: bankAccount.accountNo,
      accountName: bankAccount.accountName,
      amount,
      content,
    });

    return {
      qrDataUrl: qr.qrDataUrl,
      qrString: qr.qrString,
      vietQrImageUrl: qr.vietQrImageUrl,
      amount: qr.amount,
      content: qr.content,
      bankAccount: {
        id: bankAccount.id,
        bankBin: bankAccount.bankBin,
        bankName: bankAccount.bankName,
        accountNo: bankAccount.accountNo,
        accountName: bankAccount.accountName,
        provider: bankAccount.provider,
      },
    };
  }

  private async restoreInventoryTx(
    tx: any,
    tenantId: string,
    storeId: string,
    orderId: string,
    orderCode: string,
    items: Array<{ productId: string; qty: number }>,
    userId: string,
  ) {
    for (const item of items) {
      const product = await tx.product.findUnique({ where: { id: item.productId } });
      if (!product || !product.trackStock) continue;

      const inv = await tx.inventory.findUnique({
        where: { productId_storeId: { productId: item.productId, storeId } },
      });
      const qtyBefore = inv?.qty ?? 0;
      const qtyAfter = qtyBefore + item.qty;

      await tx.inventory.upsert({
        where: { productId_storeId: { productId: item.productId, storeId } },
        create: { tenantId, productId: item.productId, storeId, qty: qtyAfter },
        update: { qty: qtyAfter },
      });

      await tx.stockMovement.create({
        data: {
          tenantId,
          storeId,
          productId: item.productId,
          type: StockMovementType.RETURN,
          qtyChange: item.qty,
          qtyBefore,
          qtyAfter,
          refType: 'ORDER_RETURN',
          refId: orderId,
          note: `Hoàn kho đơn ${orderCode}`,
          createdBy: userId,
        },
      });
    }
  }
}
