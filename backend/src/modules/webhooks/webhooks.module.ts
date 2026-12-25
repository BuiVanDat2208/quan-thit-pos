import { Module } from '@nestjs/common';
import { FcmService } from '../../common/services/fcm.service';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  controllers: [WebhooksController],
  providers: [WebhooksService, FcmService],
  exports: [WebhooksService],
})
export class WebhooksModule {}
