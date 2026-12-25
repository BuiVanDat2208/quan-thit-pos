import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { StockMovementType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async adjustStock(params: {
    tenantId: string;
    storeId: string;
    productId: string;
    qtyChange?: number;
    newQty?: number;
    type?: StockMovementType;
    refType?: string;
    refId?: string;
    note?: string;
    userId?: string;
  }) {
    const product = await this.prisma.product.findFirst({
      where: { id: params.productId, tenantId: params.tenantId },
    });
    if (!product) throw new NotFoundException('Product not found');

    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.inventory.findUnique({
        where: { productId_storeId: { productId: params.productId, storeId: params.storeId } },
      });

      const qtyBefore = current?.qty ?? 0;
      const qtyAfter =
        typeof params.newQty === 'number'
          ? params.newQty
          : qtyBefore + (params.qtyChange ?? 0);
      const qtyChange = qtyAfter - qtyBefore;

      const inventory = await tx.inventory.upsert({
        where: { productId_storeId: { productId: params.productId, storeId: params.storeId } },
        create: {
          tenantId: params.tenantId,
          productId: params.productId,
          storeId: params.storeId,
          qty: qtyAfter,
        },
        update: { qty: qtyAfter },
        include: { product: { select: { id: true, sku: true, name: true, unit: true } } },
      });

      const movement = await tx.stockMovement.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.storeId,
          productId: params.productId,
          type: params.type ?? StockMovementType.ADJUST,
          qtyChange,
          qtyBefore,
          qtyAfter,
          refType: params.refType,
          refId: params.refId,
          note: params.note,
          createdBy: params.userId,
        },
      });

      return { inventory, movement };
    });

    this.realtime.emitInventoryUpdated(params.storeId, {
      storeId: params.storeId,
      productId: params.productId,
      qty: result.inventory.qty,
      movement: result.movement,
    });

    return result;
  }

  async transferStock(params: {
    tenantId: string;
    fromStoreId: string;
    toStoreId: string;
    productId: string;
    qty: number;
    note?: string;
    userId?: string;
  }) {
    if (params.fromStoreId === params.toStoreId) {
      throw new BadRequestException('Source and destination stores must be different');
    }
    if (params.qty <= 0) {
      throw new BadRequestException('Transfer quantity must be greater than 0');
    }

    const [fromStore, toStore, product] = await Promise.all([
      this.prisma.store.findFirst({ where: { id: params.fromStoreId, tenantId: params.tenantId } }),
      this.prisma.store.findFirst({ where: { id: params.toStoreId, tenantId: params.tenantId } }),
      this.prisma.product.findFirst({ where: { id: params.productId, tenantId: params.tenantId } }),
    ]);

    if (!fromStore || !toStore) throw new NotFoundException('Store not found');
    if (!product) throw new NotFoundException('Product not found');

    const result = await this.prisma.$transaction(async (tx) => {
      const fromInv = await tx.inventory.findUnique({
        where: { productId_storeId: { productId: params.productId, storeId: params.fromStoreId } },
      });
      const fromBefore = fromInv?.qty ?? 0;
      if (fromBefore < params.qty) {
        throw new BadRequestException(
          `Insufficient stock in source store (available: ${fromBefore}, requested: ${params.qty})`,
        );
      }

      const fromAfter = fromBefore - params.qty;
      const updatedFrom = await tx.inventory.upsert({
        where: { productId_storeId: { productId: params.productId, storeId: params.fromStoreId } },
        create: {
          tenantId: params.tenantId,
          productId: params.productId,
          storeId: params.fromStoreId,
          qty: fromAfter,
        },
        update: { qty: fromAfter },
      });

      const toInv = await tx.inventory.findUnique({
        where: { productId_storeId: { productId: params.productId, storeId: params.toStoreId } },
      });
      const toBefore = toInv?.qty ?? 0;
      const toAfter = toBefore + params.qty;
      const updatedTo = await tx.inventory.upsert({
        where: { productId_storeId: { productId: params.productId, storeId: params.toStoreId } },
        create: {
          tenantId: params.tenantId,
          productId: params.productId,
          storeId: params.toStoreId,
          qty: toAfter,
        },
        update: { qty: toAfter },
      });

      const outMovement = await tx.stockMovement.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.fromStoreId,
          productId: params.productId,
          type: StockMovementType.TRANSFER,
          qtyChange: -params.qty,
          qtyBefore: fromBefore,
          qtyAfter: fromAfter,
          refType: 'TRANSFER_OUT',
          refId: params.toStoreId,
          note: params.note || `Chuyển kho đến ${toStore.name}`,
          createdBy: params.userId,
        },
      });

      const inMovement = await tx.stockMovement.create({
        data: {
          tenantId: params.tenantId,
          storeId: params.toStoreId,
          productId: params.productId,
          type: StockMovementType.TRANSFER,
          qtyChange: params.qty,
          qtyBefore: toBefore,
          qtyAfter: toAfter,
          refType: 'TRANSFER_IN',
          refId: params.fromStoreId,
          note: params.note || `Nhận chuyển kho từ ${fromStore.name}`,
          createdBy: params.userId,
        },
      });

      return { from: updatedFrom, to: updatedTo, outMovement, inMovement };
    });

    this.realtime.emitInventoryUpdated(params.fromStoreId, {
      storeId: params.fromStoreId,
      productId: params.productId,
      qty: result.from.qty,
    });
    this.realtime.emitInventoryUpdated(params.toStoreId, {
      storeId: params.toStoreId,
      productId: params.productId,
      qty: result.to.qty,
    });

    return result;
  }
}
