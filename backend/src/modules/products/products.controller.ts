import {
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
import { UserRole } from '@prisma/client';
import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';

export class ProductQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  categoryId?: string;
}

export class CreateProductDto {
  @IsString()
  sku: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsInt()
  @Min(0)
  price: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsBoolean()
  trackStock?: boolean;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  variants?: any;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  initialQty?: number;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  sku?: string;

  @IsOptional()
  @IsString()
  barcode?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsBoolean()
  trackStock?: boolean;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  variants?: any;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ApiTags('Products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: ProductQueryDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      isActive: true,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { sku: { contains: query.q, mode: 'insensitive' } },
              { barcode: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true } },
          inventories: storeId ? { where: { storeId } } : true,
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.product.count({ where }),
    ]);

    const data = items.map((item) => ({
      ...item,
      stockQty: storeId
        ? item.inventories[0]?.qty ?? 0
        : item.inventories.reduce((acc, inv) => acc + inv.qty, 0),
    }));

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get('barcode/:code')
  async findByBarcode(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Param('code') code: string,
  ) {
    const product = await this.prisma.product.findFirst({
      where: {
        tenantId: user.tenantId,
        isActive: true,
        OR: [{ barcode: code }, { sku: code }],
      },
      include: {
        category: { select: { id: true, name: true } },
        inventories: storeId ? { where: { storeId } } : true,
      },
    });
    if (!product) {
      throw new NotFoundException(`Product with barcode/sku "${code}" not found`);
    }
    return {
      ...product,
      stockQty: storeId
        ? product.inventories[0]?.qty ?? 0
        : product.inventories.reduce((acc, inv) => acc + inv.qty, 0),
    };
  }

  @Get(':id')
  async findOne(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Param('id') id: string,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        category: { select: { id: true, name: true } },
        inventories: storeId ? { where: { storeId } } : true,
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    return {
      ...product,
      stockQty: storeId
        ? product.inventories[0]?.qty ?? 0
        : product.inventories.reduce((acc, inv) => acc + inv.qty, 0),
    };
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Body() dto: CreateProductDto,
  ) {
    const { initialQty, ...productData } = dto;

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          tenantId: user.tenantId,
          ...productData,
        },
      });

      if (storeId && typeof initialQty === 'number') {
        await tx.inventory.upsert({
          where: { productId_storeId: { productId: product.id, storeId } },
          create: {
            tenantId: user.tenantId,
            productId: product.id,
            storeId,
            qty: initialQty,
          },
          update: { qty: initialQty },
        });
      }

      return product;
    });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    const existing = await this.prisma.product.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Product not found');
    return this.prisma.product.update({ where: { id }, data: dto });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const existing = await this.prisma.product.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Product not found');
    return this.prisma.product.update({ where: { id }, data: { isActive: false } });
  }
}
