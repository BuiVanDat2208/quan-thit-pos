import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { ChangePasswordDto, LoginDto, RefreshTokenDto, RegisterDto } from './auth.dto';

function normalizePhone(value?: string): string {
  return String(value || '').replace(/[\s\-().]/g, '').trim();
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const tenantCode = `T${Date.now().toString(36).toUpperCase()}`;

    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: dto.tenantName,
          code: tenantCode,
          phone: dto.phone,
        },
      });

      const store = await tx.store.create({
        data: {
          tenantId: tenant.id,
          name: dto.storeName || 'Chi nhánh chính',
          code: 'CN01',
          phone: dto.phone,
        },
      });

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email: dto.email.toLowerCase(),
          passwordHash,
          fullName: dto.fullName,
          phone: dto.phone,
          role: UserRole.OWNER,
          storeIds: [store.id],
        },
      });

      return { tenant, store, user };
    });

    const tokens = await this.issueTokens(result.user);
    return {
      ...tokens,
      user: this.sanitizeUser(result.user),
      tenant: result.tenant,
      stores: [result.store],
    };
  }

  async login(dto: LoginDto) {
    const rawIdentifier = String(dto.identifier || dto.phone || dto.email || '').trim();
    if (!rawIdentifier || !dto.password) {
      throw new UnauthorizedException('Sai số điện thoại/email hoặc mật khẩu');
    }

    const emailLower = rawIdentifier.toLowerCase();
    const normalizedPhone = normalizePhone(rawIdentifier);
    const orConditions: any[] = [{ email: emailLower }];
    if (normalizedPhone) {
      orConditions.push({ phone: normalizedPhone });
      if (normalizedPhone !== rawIdentifier) {
        orConditions.push({ phone: rawIdentifier });
      }
    }

    const user = await this.prisma.user.findFirst({
      where: { OR: orConditions },
      include: { tenant: true },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Sai số điện thoại/email hoặc mật khẩu');
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Sai số điện thoại/email hoặc mật khẩu');
    }

    const stores = await this.prisma.store.findMany({
      where: {
        tenantId: user.tenantId,
        isActive: true,
        ...(user.role !== UserRole.OWNER && user.storeIds.length > 0
          ? { id: { in: user.storeIds } }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    const tokens = await this.issueTokens(user);
    return {
      ...tokens,
      user: this.sanitizeUser(user),
      tenant: user.tenant,
      stores,
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found');
    }

    const valid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Mật khẩu hiện tại không đúng');
    }

    const nextPassword = String(dto.newPassword || '').trim();
    if (nextPassword.length < 4) {
      throw new BadRequestException('Mật khẩu mới phải có ít nhất 4 ký tự');
    }

    const passwordHash = await bcrypt.hash(nextPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    return { ok: true, message: 'Đã đổi mật khẩu thành công' };
  }

  async changeOwnerPassword(tenantId: string, dto: ChangePasswordDto) {
    const owner = await this.prisma.user.findFirst({
      where: { tenantId, role: UserRole.OWNER, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner) {
      throw new UnauthorizedException('Không tìm thấy tài khoản chủ quán');
    }
    return this.changePassword(owner.id, dto);
  }

  async verifyOwnerPassword(tenantId: string, password: string) {
    const owner = await this.prisma.user.findFirst({
      where: { tenantId, role: UserRole.OWNER, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner || !password) {
      throw new UnauthorizedException('Mật khẩu chủ quán không đúng');
    }

    const valid = await bcrypt.compare(password, owner.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Mật khẩu chủ quán không đúng');
    }

    return { valid: true };
  }

  async refresh(dto: RefreshTokenDto) {
    const refreshSecret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'dev-jwt-refresh-secret-key',
    );
    let payload: any;
    try {
      payload = await this.jwtService.verifyAsync(dto.refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user || !user.isActive || !user.refreshToken) {
      throw new UnauthorizedException('Refresh token revoked');
    }

    const matches = await bcrypt.compare(dto.refreshToken, user.refreshToken);
    if (!matches) {
      throw new UnauthorizedException('Refresh token mismatch');
    }

    const tokens = await this.issueTokens(user);
    return {
      ...tokens,
      user: this.sanitizeUser(user),
    };
  }

  async logout(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshToken: null },
    });
    return { success: true };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: true },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const stores = await this.prisma.store.findMany({
      where: {
        tenantId: user.tenantId,
        isActive: true,
        ...(user.role !== UserRole.OWNER && user.storeIds.length > 0
          ? { id: { in: user.storeIds } }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      user: this.sanitizeUser(user),
      tenant: user.tenant,
      stores,
    };
  }

  private async issueTokens(user: {
    id: string;
    tenantId: string;
    email: string;
    role: UserRole;
  }) {
    const payload = {
      sub: user.id,
      tenantId: user.tenantId,
      email: user.email,
      role: user.role,
    };

    const accessSecret = this.configService.get<string>('JWT_SECRET', 'dev-jwt-secret-key');
    const refreshSecret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'dev-jwt-refresh-secret-key',
    );

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, { secret: accessSecret, expiresIn: '15m' }),
      this.jwtService.signAsync(payload, { secret: refreshSecret, expiresIn: '30d' }),
    ]);

    const refreshHash = await bcrypt.hash(refreshToken, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshToken: refreshHash },
    });

    return { accessToken, refreshToken };
  }

  private sanitizeUser(user: any) {
    return {
      id: user.id,
      tenantId: user.tenantId,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
      storeIds: user.storeIds,
      isActive: user.isActive,
    };
  }
}
