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
import { BankProvider, UserRole } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';

export class CreateBankAccountDto {
  @IsOptional()
  @IsString()
  storeId?: string;

  @IsString()
  bankBin: string;

  @IsOptional()
  @IsString()
  bankName?: string;

  @IsString()
  accountNo: string;

  @IsString()
  accountName: string;

  @IsOptional()
  @IsEnum(BankProvider)
  provider?: BankProvider;

  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateBankAccountDto {
  @IsOptional()
  @IsString()
  storeId?: string;

  @IsOptional()
  @IsString()
  bankBin?: string;

  @IsOptional()
  @IsString()
  bankName?: string;

  @IsOptional()
  @IsString()
  accountNo?: string;

  @IsOptional()
  @IsString()
  accountName?: string;

  @IsOptional()
  @IsEnum(BankProvider)
  provider?: BankProvider;

  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

@ApiTags('Bank Accounts')
@ApiBearerAuth()
@Controller('bank-accounts')
export class BankAccountsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async findAll(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(query.q
        ? {
            OR: [
              { accountNo: { contains: query.q, mode: 'insensitive' } },
              { accountName: { contains: query.q, mode: 'insensitive' } },
              { bankName: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.bankAccount.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.bankAccount.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const found = await this.prisma.bankAccount.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!found) throw new NotFoundException('Bank account not found');
    return found;
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateBankAccountDto) {
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.bankAccount.updateMany({
          where: { tenantId: user.tenantId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.bankAccount.create({
        data: {
          tenantId: user.tenantId,
          storeId: dto.storeId,
          bankBin: dto.bankBin,
          bankName: dto.bankName,
          accountNo: dto.accountNo,
          accountName: dto.accountName,
          provider: dto.provider ?? BankProvider.SEPAY,
          webhookSecret: dto.webhookSecret,
          isDefault: dto.isDefault ?? false,
        },
      });
    });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBankAccountDto,
  ) {
    const existing = await this.prisma.bankAccount.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Bank account not found');

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.bankAccount.updateMany({
          where: { tenantId: user.tenantId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.bankAccount.update({ where: { id }, data: dto });
    });
  }

  @Roles(UserRole.OWNER)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const existing = await this.prisma.bankAccount.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Bank account not found');
    return this.prisma.bankAccount.delete({ where: { id } });
  }
}
