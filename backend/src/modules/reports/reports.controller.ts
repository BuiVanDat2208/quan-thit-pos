import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { PrismaService } from '../../prisma/prisma.service';

export class ReportRangeQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly prisma: PrismaService) {}

  private buildDateFilter(from?: string, to?: string) {
    const now = new Date();
    const start = from ? new Date(from) : new Date(now.getFullYear(), now.getMonth(), 1);
    const end = to ? new Date(to) : new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return { gte: start, lte: end };
  }

  @Get('summary')
  async summary(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: ReportRangeQueryDto,
  ) {
    const createdAt = this.buildDateFilter(query.from, query.to);
    const orderWhere: any = {
      tenantId: user.tenantId,
      ...(storeId ? { storeId } : {}),
      createdAt,
      status: OrderStatus.PAID,
    };

    const [orders, payments, totalCustomers] = await Promise.all([
      this.prisma.order.findMany({
        where: orderWhere,
        include: { items: true },
      }),
      this.prisma.payment.groupBy({
        by: ['method'],
        where: {
          tenantId: user.tenantId,
          status: PaymentStatus.COMPLETED,
          order: orderWhere,
        },
        _sum: { amount: true },
      }),
      this.prisma.customer.count({ where: { tenantId: user.tenantId, isActive: true } }),
    ]);

    const revenue = orders.reduce((sum, o) => sum + o.total, 0);
    const discountTotal = orders.reduce((sum, o) => sum + o.discount, 0);
    const costOfGoods = orders.reduce(
      (sum, o) => sum + o.items.reduce((s, i) => s + i.cost * i.qty, 0),
      0,
    );
    const grossProfit = revenue - costOfGoods;
    const orderCount = orders.length;
    const avgOrderValue = orderCount > 0 ? Math.round(revenue / orderCount) : 0;

    const paymentBreakdown = payments.reduce<Record<string, number>>((acc, p) => {
      acc[p.method] = p._sum.amount ?? 0;
      return acc;
    }, {});

    return {
      revenue,
      costOfGoods,
      grossProfit,
      discountTotal,
      orderCount,
      avgOrderValue,
      totalCustomers,
      paymentBreakdown,
    };
  }

  @Get('sales-by-day')
  async salesByDay(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: ReportRangeQueryDto,
  ) {
    const createdAt = this.buildDateFilter(query.from, query.to);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        ...(storeId ? { storeId } : {}),
        createdAt,
        status: OrderStatus.PAID,
      },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });

    const map = new Map<
      string,
      { date: string; revenue: number; profit: number; orderCount: number }
    >();

    for (const o of orders) {
      const date = o.createdAt.toISOString().slice(0, 10);
      const cost = o.items.reduce((s, i) => s + i.cost * i.qty, 0);
      const entry = map.get(date) || { date, revenue: 0, profit: 0, orderCount: 0 };
      entry.revenue += o.total;
      entry.profit += o.total - cost;
      entry.orderCount += 1;
      map.set(date, entry);
    }

    return { data: Array.from(map.values()) };
  }

  @Get('top-products')
  async topProducts(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: ReportRangeQueryDto,
  ) {
    const createdAt = this.buildDateFilter(query.from, query.to);
    const limit = query.limit ?? 10;

    const items = await this.prisma.orderItem.findMany({
      where: {
        order: {
          tenantId: user.tenantId,
          ...(storeId ? { storeId } : {}),
          createdAt,
          status: OrderStatus.PAID,
        },
      },
    });

    const map = new Map<
      string,
      { productId: string; productName: string; sku: string; qtySold: number; revenue: number; profit: number }
    >();

    for (const item of items) {
      const entry = map.get(item.productId) || {
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        qtySold: 0,
        revenue: 0,
        profit: 0,
      };
      entry.qtySold += item.qty;
      entry.revenue += item.subtotal;
      entry.profit += item.subtotal - item.cost * item.qty;
      map.set(item.productId, entry);
    }

    const sorted = Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, limit);

    return { data: sorted };
  }

  @Get('inventory-value')
  async inventoryValue(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
  ) {
    const inventories = await this.prisma.inventory.findMany({
      where: {
        tenantId: user.tenantId,
        ...(storeId ? { storeId } : {}),
      },
      include: {
        product: { select: { id: true, sku: true, name: true, cost: true, price: true } },
      },
    });

    let totalQty = 0;
    let totalCostValue = 0;
    let totalRetailValue = 0;
    let lowStockCount = 0;

    for (const inv of inventories) {
      totalQty += inv.qty;
      totalCostValue += inv.qty * inv.product.cost;
      totalRetailValue += inv.qty * inv.product.price;
      if (inv.qty <= inv.minQty) {
        lowStockCount += 1;
      }
    }

    return {
      skuCount: inventories.length,
      totalQty,
      totalCostValue,
      totalRetailValue,
      lowStockCount,
    };
  }
}
