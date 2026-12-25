import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RegisterDto {
  @ApiProperty({ example: 'Cửa hàng ABC' })
  @IsString()
  tenantName: string;

  @ApiPropertyOptional({ example: 'Chi nhánh chính' })
  @IsOptional()
  @IsString()
  storeName?: string;

  @ApiProperty({ example: 'Nguyễn Văn A' })
  @IsString()
  fullName: string;

  @ApiProperty({ example: 'owner@shop.vn' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '123456', minLength: 6 })
  @IsString()
  @MinLength(6)
  password: string;

  @ApiPropertyOptional({ example: '0901234567' })
  @IsOptional()
  @IsString()
  phone?: string;
}

export class LoginDto {
  @ApiPropertyOptional({ example: 'admin@demo.vn' })
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional({ example: '0901234567' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: '0901234567' })
  @IsOptional()
  @IsString()
  identifier?: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  currentPassword: string;

  @ApiProperty({ example: '654321', minLength: 4 })
  @IsString()
  @MinLength(4)
  newPassword: string;
}

export class VerifyOwnerPasswordDto {
  @ApiProperty({ example: '123456' })
  @IsString()
  password: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  refreshToken: string;
}
