import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StockMovementType, UserRole } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from './inventory.service';

export class AdjustInventoryDto {
  @IsString()
  productId: string;

  @IsOptional()
  @IsString()
  storeId?: string;

  @IsOptional()
  @IsInt()
  qtyChange?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  newQty?: number;

  @IsOptional()
  @IsEnum(StockMovementType)
  type?: StockMovementType;

  @IsOptional()
  @IsString()
  note?: string;
}

export class TransferInventoryDto {
  @IsString()
  productId: string;

  @IsOptional()
  @IsString()
  fromStoreId?: string;

  @IsString()
  toStoreId: string;

  @IsInt()
  @Min(1)
  qty: number;

  @IsOptional()
  @IsString()
  note?: string;
}

@ApiTags('Inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  @Get()
  async list(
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
            product: {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { sku: { contains: query.q, mode: 'insensitive' } },
                { barcode: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.inventory.findMany({
        where,
        include: {
          product: {
            select: {
              id: true,
              sku: true,
              barcode: true,
              name: true,
              unit: true,
              price: true,
              cost: true,
            },
          },
          store: { select: { id: true, name: true, code: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.inventory.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get('movements')
  async movements(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: PaginationQueryDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(storeId ? { storeId } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        include: {
          product: { select: { id: true, sku: true, name: true, unit: true } },
          store: { select: { id: true, name: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('adjust')
  async adjust(
    @CurrentUser() user: AuthUser,
    @StoreId() headerStoreId: string | undefined,
    @Body() dto: AdjustInventoryDto,
  ) {
    const storeId = dto.storeId || headerStoreId;
    if (!storeId) throw new BadRequestException('X-Store-Id header or storeId is required');
    if (dto.qtyChange === undefined && dto.newQty === undefined) {
      throw new BadRequestException('Either qtyChange or newQty must be provided');
    }

    return this.inventoryService.adjustStock({
      tenantId: user.tenantId,
      storeId,
      productId: dto.productId,
      qtyChange: dto.qtyChange,
      newQty: dto.newQty,
      type: dto.type ?? StockMovementType.ADJUST,
      note: dto.note,
      userId: user.id,
    });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post('transfer')
  async transfer(
    @CurrentUser() user: AuthUser,
    @StoreId() headerStoreId: string | undefined,
    @Body() dto: TransferInventoryDto,
  ) {
    const fromStoreId = dto.fromStoreId || headerStoreId;
    if (!fromStoreId) {
      throw new BadRequestException('X-Store-Id header or fromStoreId is required');
    }
    return this.inventoryService.transferStock({
      tenantId: user.tenantId,
      fromStoreId,
      toStoreId: dto.toStoreId,
      productId: dto.productId,
      qty: dto.qty,
      note: dto.note,
      userId: user.id,
    });
  }
}
