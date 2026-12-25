import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { StoreId } from '../../common/decorators/store-id.decorator';
import { PrismaService } from '../../prisma/prisma.service';

export class RegisterDeviceDto {
  @IsString()
  fcmToken: string;

  @IsOptional()
  @IsString()
  storeId?: string;

  @IsOptional()
  @IsString()
  platform?: string;

  @IsOptional()
  @IsString()
  deviceName?: string;

  @IsOptional()
  @IsBoolean()
  speakerEnabled?: boolean;
}

@ApiTags('Devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @StoreId() storeId: string | undefined) {
    return this.prisma.device.findMany({
      where: {
        tenantId: user.tenantId,
        ...(storeId ? { storeId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  @Post()
  async register(
    @CurrentUser() user: AuthUser,
    @StoreId() headerStoreId: string | undefined,
    @Body() dto: RegisterDeviceDto,
  ) {
    const storeId = dto.storeId || headerStoreId;
    if (!storeId) throw new BadRequestException('X-Store-Id header or storeId is required');

    return this.prisma.device.upsert({
      where: { fcmToken: dto.fcmToken },
      create: {
        tenantId: user.tenantId,
        storeId,
        userId: user.id,
        fcmToken: dto.fcmToken,
        platform: dto.platform,
        deviceName: dto.deviceName,
        speakerEnabled: dto.speakerEnabled ?? true,
      },
      update: {
        tenantId: user.tenantId,
        storeId,
        userId: user.id,
        platform: dto.platform,
        deviceName: dto.deviceName,
        speakerEnabled: dto.speakerEnabled ?? true,
      },
    });
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const existing = await this.prisma.device.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Device not found');
    return this.prisma.device.delete({ where: { id } });
  }
}
