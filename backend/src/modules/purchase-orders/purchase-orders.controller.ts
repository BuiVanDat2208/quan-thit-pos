import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  DebtPartyType,
  DebtTxType,
  PurchaseOrderStatus,
  StockMovementType,
  UserRole,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export class PurchaseOrderItemDto {
  @IsString()
  productId: string;

  @IsInt()
  @Min(1)
  qty: number;

  @IsInt()
  @Min(0)
  cost: number;
}

export class CreatePurchaseOrderDto {
  @IsString()
  supplierId: string;

  @IsOptional()
  @IsString()
  storeId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  paid?: number;

  @IsOptional()
  @IsString()
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemDto)
  items: PurchaseOrderItemDto[];
}

export class UpdatePurchaseOrderDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  paid?: number;

  @IsOptional()
  @IsString()
  note?: string;
}

@ApiTags('Purchase Orders')
@ApiBearerAuth()
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: PaginationQueryDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(storeId ? { storeId } : {}),
      ...(query.q
        ? {
            OR: [
              { code: { contains: query.q, mode: 'insensitive' } },
              { supplier: { name: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        include: {
          supplier: { select: { id: true, name: true, phone: true } },
          store: { select: { id: true, name: true } },
          items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        supplier: true,
        store: true,
        items: { include: { product: true } },
      },
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    return po;
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @StoreId() headerStoreId: string | undefined,
    @Body() dto: CreatePurchaseOrderDto,
  ) {
    const storeId = dto.storeId || headerStoreId;
    if (!storeId) throw new BadRequestException('X-Store-Id header or storeId is required');

    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId, tenantId: user.tenantId },
    });
    if (!supplier) throw new NotFoundException('Supplier not found');

    const itemsWithSubtotal = dto.items.map((item) => ({
      productId: item.productId,
      qty: item.qty,
      cost: item.cost,
      subtotal: item.qty * item.cost,
    }));
    const total = itemsWithSubtotal.reduce((sum, i) => sum + i.subtotal, 0);
    const code = `PO${Date.now().toString().slice(-8)}`;

    return this.prisma.purchaseOrder.create({
      data: {
        tenantId: user.tenantId,
        storeId,
        supplierId: dto.supplierId,
        code,
        status: PurchaseOrderStatus.ORDERED,
        total,
        paid: dto.paid ?? 0,
        note: dto.note,
        createdBy: user.id,
        items: { create: itemsWithSubtotal },
      },
      include: {
        supplier: true,
        items: { include: { product: { select: { id: true, sku: true, name: true } } } },
      },
    });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePurchaseOrderDto,
  ) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    return this.prisma.purchaseOrder.update({ where: { id }, data: dto });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post(':id/receive')
  async receive(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { items: true, supplier: true },
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    if (po.status === PurchaseOrderStatus.RECEIVED) {
      throw new BadRequestException('Purchase order has already been received');
    }
    if (po.status === PurchaseOrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot receive a cancelled purchase order');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      for (const item of po.items) {
        const currentInv = await tx.inventory.findUnique({
          where: { productId_storeId: { productId: item.productId, storeId: po.storeId } },
        });
        const qtyBefore = currentInv?.qty ?? 0;
        const qtyAfter = qtyBefore + item.qty;

        await tx.inventory.upsert({
          where: { productId_storeId: { productId: item.productId, storeId: po.storeId } },
          create: {
            tenantId: user.tenantId,
            productId: item.productId,
            storeId: po.storeId,
            qty: qtyAfter,
          },
          update: { qty: qtyAfter },
        });

        await tx.stockMovement.create({
          data: {
            tenantId: user.tenantId,
            storeId: po.storeId,
            productId: item.productId,
            type: StockMovementType.IMPORT,
            qtyChange: item.qty,
            qtyBefore,
            qtyAfter,
            refType: 'PURCHASE_ORDER',
            refId: po.id,
            note: `Nhập hàng phiếu ${po.code}`,
            createdBy: user.id,
          },
        });

        await tx.product.update({
          where: { id: item.productId },
          data: { cost: item.cost },
        });
      }

      const unpaid = Math.max(0, po.total - po.paid);
      if (unpaid > 0) {
        const updatedSupplier = await tx.supplier.update({
          where: { id: po.supplierId },
          data: { debt: { increment: unpaid } },
        });
        await tx.debtTransaction.create({
          data: {
            tenantId: user.tenantId,
            partyType: DebtPartyType.SUPPLIER,
            supplierId: po.supplierId,
            type: DebtTxType.INCREASE,
            amount: unpaid,
            balanceAfter: updatedSupplier.debt,
            refId: po.id,
            note: `Công nợ phiếu nhập ${po.code}`,
            createdBy: user.id,
          },
        });
      }

      return tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          status: PurchaseOrderStatus.RECEIVED,
          receivedAt: new Date(),
        },
        include: {
          supplier: true,
          items: { include: { product: { select: { id: true, sku: true, name: true } } } },
        },
      });
    });

    this.realtime.emitInventoryUpdated(po.storeId, {
      storeId: po.storeId,
      purchaseOrderId: po.id,
      action: 'RECEIVED',
    });

    return updated;
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Delete(':id')
  async cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!po) throw new NotFoundException('Purchase order not found');
    if (po.status === PurchaseOrderStatus.RECEIVED) {
      throw new BadRequestException('Cannot cancel a received purchase order');
    }
    return this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: PurchaseOrderStatus.CANCELLED },
    });
  }
}
