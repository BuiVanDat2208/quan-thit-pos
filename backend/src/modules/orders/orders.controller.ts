import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { buildPaginatedResponse } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateOrderDto,
  OrderQueryDto,
  PayOrderDto,
  UpdateOrderDto,
  VietQrOrderDto,
} from './orders.dto';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ordersService: OrdersService,
  ) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Query() query: OrderQueryDto,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(storeId ? { storeId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.q
        ? {
            OR: [
              { code: { contains: query.q, mode: 'insensitive' } },
              { customer: { name: { contains: query.q, mode: 'insensitive' } } },
              { customer: { phone: { contains: query.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          user: { select: { id: true, fullName: true } },
          items: true,
          payments: true,
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        store: true,
        customer: true,
        user: { select: { id: true, fullName: true, email: true } },
        items: true,
        payments: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.createOrder(user, storeId, dto);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    const existing = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Order not found');
    return this.prisma.order.update({
      where: { id },
      data: dto,
      include: { items: true, payments: true, customer: true },
    });
  }

  @Post(':id/pay')
  pay(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: PayOrderDto,
  ) {
    return this.ordersService.payOrder(user, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ordersService.cancelOrder(user, id);
  }

  @Post(':id/refund')
  refund(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ordersService.refundOrder(user, id);
  }

  @Post(':id/vietqr')
  vietqr(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: VietQrOrderDto,
  ) {
    return this.ordersService.generateOrderVietQr(user, id, dto);
  }
}
