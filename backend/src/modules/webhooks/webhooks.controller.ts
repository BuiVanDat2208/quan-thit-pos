import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { WebhooksService } from './webhooks.service';

@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Public()
  @Post('sepay')
  @HttpCode(200)
  sepay(@Body() body: any, @Headers() headers: Record<string, any>) {
    return this.webhooksService.handleSePay(body, headers);
  }

  @Public()
  @Post('casso')
  @HttpCode(200)
  casso(@Body() body: any, @Headers() headers: Record<string, any>) {
    return this.webhooksService.handleCasso(body, headers);
  }

  @Public()
  @Post('payos')
  @HttpCode(200)
  payos(@Body() body: any) {
    return this.webhooksService.handlePayOs(body);
  }
}
