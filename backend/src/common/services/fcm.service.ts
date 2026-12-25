import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as admin from 'firebase-admin';

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private enabled = false;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    const rawJson = this.configService.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    if (!rawJson || rawJson.trim() === '') {
      this.logger.log('FCM_SERVICE_ACCOUNT_JSON not set; push notifications disabled.');
      return;
    }

    try {
      const serviceAccount = JSON.parse(rawJson);
      if (admin.apps.length === 0) {
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
        });
      }
      this.enabled = true;
      this.logger.log('Firebase Cloud Messaging initialized');
    } catch (err: any) {
      this.logger.warn(`Failed to initialize FCM: ${err?.message || 'invalid JSON'}`);
      this.enabled = false;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async sendToTokens(
    tokens: string[],
    title: string,
    body: string,
    data: Record<string, string> = {},
  ): Promise<void> {
    if (!this.enabled || tokens.length === 0) return;

    try {
      await admin.messaging().sendEachForMulticast({
        tokens,
        notification: { title, body },
        data,
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default' } } },
      });
    } catch (err: any) {
      this.logger.warn(`FCM push failed: ${err?.message}`);
    }
  }
}
