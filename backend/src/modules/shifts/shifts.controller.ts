import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaymentMethod, PaymentStatus, ShiftStatus } from '@prisma/client';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';

export class OpenShiftDto {
  @IsOptional()
  @IsString()
  storeId?: string;

  @IsInt()
  @Min(0)
  openingCash: number;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CloseShiftDto {
  @IsInt()
  @Min(0)
  closingCash: number;

  @IsOptional()
  @IsString()
  note?: string;
}

@ApiTags('Shifts')
@ApiBearerAuth()
@Controller('shifts')
export class ShiftsController {
  constructor(private readonly prisma: PrismaService) {}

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
    };

    const [data, total] = await Promise.all([
      this.prisma.shift.findMany({
        where,
        include: {
          user: { select: { id: true, fullName: true, email: true } },
          store: { select: { id: true, name: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { openedAt: 'desc' },
      }),
      this.prisma.shift.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get('current')
  async getCurrent(
    @CurrentUser() user: AuthUser,
    @StoreId() storeId: string | undefined,
  ) {
    const shift = await this.prisma.shift.findFirst({
      where: {
        tenantId: user.tenantId,
        userId: user.id,
        status: ShiftStatus.OPEN,
        ...(storeId ? { storeId } : {}),
      },
      include: {
        store: { select: { id: true, name: true } },
        user: { select: { id: true, fullName: true } },
      },
      orderBy: { openedAt: 'desc' },
    });

    if (!shift) return null;

    const cashPayments = await this.prisma.payment.aggregate({
      where: {
        tenantId: user.tenantId,
        method: PaymentMethod.CASH,
        status: PaymentStatus.COMPLETED,
        order: { shiftId: shift.id },
      },
      _sum: { amount: true },
    });

    const totalCashSales = cashPayments._sum.amount ?? 0;
    return {
      ...shift,
      totalCashSales,
      expectedCash: shift.openingCash + totalCashSales,
    };
  }

  @Post('open')
  async open(
    @CurrentUser() user: AuthUser,
    @StoreId() headerStoreId: string | undefined,
    @Body() dto: OpenShiftDto,
  ) {
    const storeId = dto.storeId || headerStoreId;
    if (!storeId) throw new BadRequestException('X-Store-Id header or storeId is required');

    const existing = await this.prisma.shift.findFirst({
      where: {
        tenantId: user.tenantId,
        storeId,
        userId: user.id,
        status: ShiftStatus.OPEN,
      },
    });
    if (existing) {
      throw new BadRequestException('An open shift already exists for this user and store');
    }

    return this.prisma.shift.create({
      data: {
        tenantId: user.tenantId,
        storeId,
        userId: user.id,
        status: ShiftStatus.OPEN,
        openingCash: dto.openingCash,
        note: dto.note,
      },
      include: {
        store: { select: { id: true, name: true } },
        user: { select: { id: true, fullName: true } },
      },
    });
  }

  @Post(':id/close')
  async close(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CloseShiftDto,
  ) {
    const shift = await this.prisma.shift.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!shift) throw new NotFoundException('Shift not found');
    if (shift.status === ShiftStatus.CLOSED) {
      throw new BadRequestException('Shift is already closed');
    }

    const cashPayments = await this.prisma.payment.aggregate({
      where: {
        tenantId: user.tenantId,
        method: PaymentMethod.CASH,
        status: PaymentStatus.COMPLETED,
        order: { shiftId: shift.id },
      },
      _sum: { amount: true },
    });

    const expectedCash = shift.openingCash + (cashPayments._sum.amount ?? 0);

    return this.prisma.shift.update({
      where: { id: shift.id },
      data: {
        status: ShiftStatus.CLOSED,
        closingCash: dto.closingCash,
        expectedCash,
        note: dto.note ?? shift.note,
        closedAt: new Date(),
      },
      include: {
        store: { select: { id: true, name: true } },
        user: { select: { id: true, fullName: true } },
      },
    });
  }
}
