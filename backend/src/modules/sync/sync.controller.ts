import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsOptional, ValidateNested } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCustomerDto } from '../customers/customers.controller';
import { CreateOrderDto } from '../orders/orders.dto';
import { OrdersService } from '../orders/orders.service';

export class SyncPushDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateCustomerDto)
  customers?: CreateCustomerDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateOrderDto)
  orders?: CreateOrderDto[];
}

@ApiTags('Sync')
@ApiBearerAuth()
@Controller('sync')
export class SyncController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
  ) {}

  @Post('push')
  async push(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Body() dto: SyncPushDto,
  ) {
    const syncedCustomers: any[] = [];
    const syncedOrders: any[] = [];
    const errors: Array<{ type: string; clientId?: string; message: string }> = [];

    if (dto.customers && dto.customers.length > 0) {
      for (const cust of dto.customers) {
        try {
          if (cust.clientId) {
            const existing = await this.prisma.customer.findUnique({
              where: {
                tenantId_clientId: { tenantId: user.tenantId, clientId: cust.clientId },
              },
            });
            if (existing) {
              syncedCustomers.push(existing);
              continue;
            }
          }
          const created = await this.prisma.customer.create({
            data: { tenantId: user.tenantId, ...cust },
          });
          syncedCustomers.push(created);
        } catch (err: any) {
          errors.push({
            type: 'customer',
            clientId: cust.clientId,
            message: err?.message || 'Failed to sync customer',
          });
        }
      }
    }

    if (dto.orders && dto.orders.length > 0) {
      for (const ord of dto.orders) {
        try {
          const result = await this.ordersService.createOrder(user, storeId, ord);
          syncedOrders.push(result);
        } catch (err: any) {
          errors.push({
            type: 'order',
            clientId: ord.clientId,
            message: err?.message || 'Failed to sync order',
          });
        }
      }
    }

    return {
      syncedAt: new Date().toISOString(),
      customers: syncedCustomers,
      orders: syncedOrders,
      errors,
    };
  }

  @Get('pull')
  async pull(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query('since') since?: string,
  ) {
    const sinceDate = since ? new Date(since) : new Date(0);
    const updatedFilter = { gte: isNaN(sinceDate.getTime()) ? new Date(0) : sinceDate };

    const [categories, products, inventories, customers, promotions, bankAccounts] =
      await Promise.all([
        this.prisma.category.findMany({
          where: { tenantId: user.tenantId, updatedAt: updatedFilter },
        }),
        this.prisma.product.findMany({
          where: { tenantId: user.tenantId, updatedAt: updatedFilter },
        }),
        this.prisma.inventory.findMany({
          where: {
            tenantId: user.tenantId,
            ...(storeId ? { storeId } : {}),
            updatedAt: updatedFilter,
          },
        }),
        this.prisma.customer.findMany({
          where: { tenantId: user.tenantId, updatedAt: updatedFilter },
        }),
        this.prisma.promotion.findMany({
          where: { tenantId: user.tenantId, updatedAt: updatedFilter },
        }),
        this.prisma.bankAccount.findMany({
          where: { tenantId: user.tenantId, updatedAt: updatedFilter },
        }),
      ]);

    return {
      serverTime: new Date().toISOString(),
      categories,
      products,
      inventories,
      customers,
      promotions,
      bankAccounts,
    };
  }
}
