import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DebtPartyType, DebtTxType, PaymentMethod } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Min } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';

export class DebtQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(DebtPartyType)
  partyType?: DebtPartyType;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  supplierId?: string;
}

export class PayDebtDto {
  @IsEnum(DebtPartyType)
  partyType: DebtPartyType;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  supplierId?: string;

  @IsInt()
  @Min(1)
  amount: number;

  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  @IsOptional()
  @IsString()
  note?: string;
}

@ApiTags('Debts')
@ApiBearerAuth()
@Controller('debts')
export class DebtsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() query: DebtQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(query.partyType ? { partyType: query.partyType } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    };

    const [transactions, total, customersWithDebt, suppliersWithDebt] = await Promise.all([
      this.prisma.debtTransaction.findMany({
        where,
        include: {
          customer: { select: { id: true, name: true, phone: true, debt: true } },
          supplier: { select: { id: true, name: true, phone: true, debt: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.debtTransaction.count({ where }),
      this.prisma.customer.aggregate({
        where: { tenantId: user.tenantId, debt: { gt: 0 } },
        _sum: { debt: true },
        _count: true,
      }),
      this.prisma.supplier.aggregate({
        where: { tenantId: user.tenantId, debt: { gt: 0 } },
        _sum: { debt: true },
        _count: true,
      }),
    ]);

    return {
      ...buildPaginatedResponse(transactions, total, page, limit),
      summary: {
        customerDebtTotal: customersWithDebt._sum.debt ?? 0,
        customerDebtCount: customersWithDebt._count,
        supplierDebtTotal: suppliersWithDebt._sum.debt ?? 0,
        supplierDebtCount: suppliersWithDebt._count,
      },
    };
  }

  @Post('pay')
  async pay(@CurrentUser() user: AuthUser, @Body() dto: PayDebtDto) {
    if (dto.partyType === DebtPartyType.CUSTOMER) {
      if (!dto.customerId) throw new BadRequestException('customerId is required');
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, tenantId: user.tenantId },
      });
      if (!customer) throw new NotFoundException('Customer not found');

      return this.prisma.$transaction(async (tx) => {
        const balanceAfter = Math.max(0, customer.debt - dto.amount);
        await tx.customer.update({
          where: { id: customer.id },
          data: { debt: balanceAfter },
        });
        return tx.debtTransaction.create({
          data: {
            tenantId: user.tenantId,
            partyType: DebtPartyType.CUSTOMER,
            customerId: customer.id,
            type: DebtTxType.PAYMENT,
            amount: dto.amount,
            balanceAfter,
            method: dto.method ?? PaymentMethod.CASH,
            note: dto.note || 'Thu nợ khách hàng',
            createdBy: user.id,
          },
          include: { customer: true },
        });
      });
    } else {
      if (!dto.supplierId) throw new BadRequestException('supplierId is required');
      const supplier = await this.prisma.supplier.findFirst({
        where: { id: dto.supplierId, tenantId: user.tenantId },
      });
      if (!supplier) throw new NotFoundException('Supplier not found');

      return this.prisma.$transaction(async (tx) => {
        const balanceAfter = Math.max(0, supplier.debt - dto.amount);
        await tx.supplier.update({
          where: { id: supplier.id },
          data: { debt: balanceAfter },
        });
        return tx.debtTransaction.create({
          data: {
            tenantId: user.tenantId,
            partyType: DebtPartyType.SUPPLIER,
            supplierId: supplier.id,
            type: DebtTxType.PAYMENT,
            amount: dto.amount,
            balanceAfter,
            method: dto.method ?? PaymentMethod.CASH,
            note: dto.note || 'Trả nợ nhà cung cấp',
            createdBy: user.id,
          },
          include: { supplier: true },
        });
      });
    }
  }
}
