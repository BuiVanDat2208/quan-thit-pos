import {
  BadRequestException,
  Body,
  ConflictException,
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
import * as bcrypt from 'bcryptjs';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { buildPaginatedResponse, PaginationQueryDto } from '../../common/dto/pagination.dto';
import { PrismaService } from '../../prisma/prisma.service';

function normalizePhone(value?: string): string {
  return String(value || '').replace(/[\s\-().]/g, '').trim();
}

export class CreateUserDto {
  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @MinLength(4)
  password: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  storeIds?: string[];
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  storeIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(4)
  password?: string;
}

const USER_SELECT = {
  id: true,
  tenantId: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  storeIds: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
};

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Get()
  async findAll(@CurrentUser() user: AuthUser, @Query() query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: any = {
      tenantId: user.tenantId,
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { phone: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Get(':id')
  async findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const found = await this.prisma.user.findFirst({
      where: { id, tenantId: user.tenantId },
      select: USER_SELECT,
    });
    if (!found) throw new NotFoundException('User not found');
    return found;
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto) {
    const fullName = String(dto.fullName || dto.name || '').trim();
    if (!fullName) {
      throw new BadRequestException('Tên nhân viên không được để trống');
    }

    const phone = normalizePhone(dto.phone);
    const rawEmail = String(dto.email || '').trim().toLowerCase();
    if (!phone && !rawEmail) {
      throw new BadRequestException('Vui lòng nhập số điện thoại hoặc email');
    }

    if (phone) {
      const existingPhone = await this.prisma.user.findFirst({
        where: { tenantId: user.tenantId, phone },
      });
      if (existingPhone) {
        throw new BadRequestException('Số điện thoại này đã tồn tại');
      }
    }

    const email = rawEmail || `${phone}@staff.quanthit.vn`;
    const existing = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existing) throw new ConflictException('Email already in use');

    const passwordHash = await bcrypt.hash(dto.password, 10);
    return this.prisma.user.create({
      data: {
        tenantId: user.tenantId,
        email,
        passwordHash,
        fullName,
        phone: phone || undefined,
        role: dto.role ?? UserRole.CASHIER,
        storeIds: dto.storeIds ?? [],
      },
      select: USER_SELECT,
    });
  }

  @Roles(UserRole.OWNER, UserRole.MANAGER)
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    const existing = await this.prisma.user.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('User not found');

    const data: any = { ...dto };
    if (dto.name && !dto.fullName) {
      data.fullName = dto.name;
    }
    delete data.name;
    if (dto.phone !== undefined) {
      const phone = normalizePhone(dto.phone);
      if (phone) {
        const dupPhone = await this.prisma.user.findFirst({
          where: { tenantId: user.tenantId, phone, id: { not: id } },
        });
        if (dupPhone) {
          throw new BadRequestException('Số điện thoại này đã tồn tại');
        }
      }
      data.phone = phone || null;
    }
    if (dto.password) {
      data.passwordHash = await bcrypt.hash(dto.password, 10);
      delete data.password;
    }

    return this.prisma.user.update({
      where: { id },
      data,
      select: USER_SELECT,
    });
  }

  @Roles(UserRole.OWNER)
  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const existing = await this.prisma.user.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('User not found');
    return this.prisma.user.update({
      where: { id },
      data: { isActive: false },
      select: USER_SELECT,
    });
  }
}
