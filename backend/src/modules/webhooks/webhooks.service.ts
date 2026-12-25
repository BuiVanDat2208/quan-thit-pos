import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BankProvider, OrderStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { FcmService } from '../../common/services/fcm.service';
import { buildPaymentSpeechText } from '../../common/utils/vietnamese-number';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface NormalizedBankTx {
  provider: BankProvider;
  providerTxId: string;
  accountNo: string;
  amount: number;
  content: string;
  raw: any;
}

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly realtime: RealtimeGateway,
    private readonly fcmService: FcmService,
  ) {}

  /**
   * Extract order code from bank transfer content using regex MS[A-Z0-9]+.
   * Returns the order code WITHOUT the "MS" prefix (e.g. "MSDH250101AB" -> "DH250101AB").
   */
  extractOrderCode(content: string): string | null {
    if (!content) return null;
    const match = content.toUpperCase().match(/MS([A-Z0-9]+)/);
    return match ? match[1] : null;
  }

  /**
   * Verify SePay API key from Authorization header ("Apikey <key>") or x-api-key header.
   */
  verifySePaySignature(authHeader?: string, apiKeyHeader?: string, expectedSecret?: string): boolean {
    const secret = expectedSecret || this.configService.get<string>('SEPAY_API_KEY') || '';
    if (!secret) return false;

    const bearerKey = authHeader?.replace(/^(Apikey|Bearer)\s+/i, '').trim();
    const provided = bearerKey || apiKeyHeader?.trim();
    if (!provided) return false;

    return this.safeCompare(provided, secret);
  }

  /**
   * Verify Casso secure-token header.
   */
  verifyCassoSignature(secureToken?: string, expectedSecret?: string): boolean {
    const secret = expectedSecret || this.configService.get<string>('CASSO_SECURE_TOKEN') || '';
    if (!secret || !secureToken) return false;
    return this.safeCompare(secureToken.trim(), secret);
  }

  /**
   * Verify PayOS HMAC-SHA256 signature over sorted data fields.
   */
  verifyPayOsSignature(data: Record<string, any>, signature?: string, checksumKey?: string): boolean {
    const key = checksumKey || this.configService.get<string>('PAYOS_CHECKSUM_KEY') || '';
    if (!key || !signature || !data || typeof data !== 'object') return false;

    const sortedKeys = Object.keys(data).sort();
    const canonical = sortedKeys
      .map((k) => {
        const val = data[k];
        if (val === null || val === undefined) return `${k}=`;
        if (typeof val === 'object') return `${k}=${JSON.stringify(val)}`;
        return `${k}=${val}`;
      })
      .join('&');

    const expected = crypto.createHmac('sha256', key).update(canonical).digest('hex');
    return this.safeCompare(signature.toLowerCase(), expected.toLowerCase());
  }

  private safeCompare(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  async handleSePay(body: any, headers: Record<string, any>) {
    const accountNo = String(body.accountNumber || body.accountNo || '');
    const bankAccount = accountNo
      ? await this.prisma.bankAccount.findFirst({ where: { accountNo, isActive: true } })
      : null;

    const valid = this.verifySePaySignature(
      headers['authorization'],
      headers['x-api-key'],
      bankAccount?.webhookSecret || undefined,
    );
    if (!valid) {
      throw new UnauthorizedException('Invalid SePay API key');
    }

    // SePay sends transferType === 'in' for incoming transfers
    if (body.transferType && body.transferType !== 'in') {
      return { status: 'ignored', reason: 'outgoing transfer' };
    }

    const tx: NormalizedBankTx = {
      provider: BankProvider.SEPAY,
      providerTxId: `sepay_${body.id ?? body.referenceCode ?? Date.now()}`,
      accountNo,
      amount: Math.round(Number(body.transferAmount ?? body.amount ?? 0)),
      content: String(body.content ?? body.description ?? ''),
      raw: body,
    };

    return this.processBankTransaction(tx, bankAccount?.tenantId);
  }

  async handleCasso(body: any, headers: Record<string, any>) {
    const records: any[] = Array.isArray(body?.data) ? body.data : [body];
    const firstAccount = String(records[0]?.bankSubAccId || records[0]?.accountNo || '');
    const bankAccount = firstAccount
      ? await this.prisma.bankAccount.findFirst({
          where: { accountNo: firstAccount, isActive: true },
        })
      : null;

    const valid = this.verifyCassoSignature(
      headers['secure-token'],
      bankAccount?.webhookSecret || undefined,
    );
    if (!valid) {
      throw new UnauthorizedException('Invalid Casso secure-token');
    }

    const results: any[] = [];
    for (const item of records) {
      const amount = Math.round(Number(item.amount ?? 0));
      if (amount <= 0) {
        results.push({ status: 'ignored', reason: 'non-positive amount' });
        continue;
      }
      const tx: NormalizedBankTx = {
        provider: BankProvider.CASSO,
        providerTxId: `casso_${item.id ?? item.tid ?? Date.now()}`,
        accountNo: String(item.bankSubAccId || item.accountNo || ''),
        amount,
        content: String(item.description ?? item.content ?? ''),
        raw: item,
      };
      results.push(await this.processBankTransaction(tx, bankAccount?.tenantId));
    }

    return { processed: results.length, results };
  }

  async handlePayOs(body: any) {
    const data = body?.data ?? {};
    const accountNo = String(data.accountNumber || '');
    const bankAccount = accountNo
      ? await this.prisma.bankAccount.findFirst({ where: { accountNo, isActive: true } })
      : null;

    const valid = this.verifyPayOsSignature(
      data,
      body?.signature,
      bankAccount?.webhookSecret || undefined,
    );
    if (!valid) {
      throw new UnauthorizedException('Invalid PayOS signature');
    }

    const tx: NormalizedBankTx = {
      provider: BankProvider.PAYOS,
      providerTxId: `payos_${data.reference ?? data.orderCode ?? Date.now()}`,
      accountNo,
      amount: Math.round(Number(data.amount ?? 0)),
      content: String(data.description ?? ''),
      raw: body,
    };

    return this.processBankTransaction(tx, bankAccount?.tenantId);
  }

  /**
   * Core idempotent bank transaction processor:
   * 1. Deduplicate by providerTxId
   * 2. Extract orderCode via regex MS[A-Z0-9]+
   * 3. Match open order & verify amount >= remaining
   * 4. Create Payment(VIETQR) + mark Order PAID
   * 5. Broadcast Socket.IO payment.received (with Vietnamese speechText) + order.updated
   * 6. Send optional FCM push to store speaker devices
   */
  async processBankTransaction(tx: NormalizedBankTx, tenantIdHint?: string) {
    // 1. Idempotency check
    const existingTx = await this.prisma.bankTransaction.findUnique({
      where: { providerTxId: tx.providerTxId },
    });
    if (existingTx) {
      return {
        status: 'duplicate',
        transactionId: existingTx.id,
        matchedOrderId: existingTx.matchedOrderId,
      };
    }

    // 2. Match order code
    const orderCode = this.extractOrderCode(tx.content);
    let matchedOrder: any = null;

    if (orderCode) {
      matchedOrder = await this.prisma.order.findFirst({
        where: {
          code: { equals: orderCode, mode: 'insensitive' },
          ...(tenantIdHint ? { tenantId: tenantIdHint } : {}),
          status: { in: [OrderStatus.DRAFT, OrderStatus.PENDING_PAYMENT] },
        },
        include: { items: true, payments: true, customer: true },
      });
    }

    const remaining = matchedOrder
      ? Math.max(0, matchedOrder.total - matchedOrder.paid)
      : 0;
    const isSufficientAmount = matchedOrder !== null && tx.amount >= remaining;

    const result = await this.prisma.$transaction(async (prismaTx) => {
      const bankTx = await prismaTx.bankTransaction.create({
        data: {
          tenantId: matchedOrder?.tenantId ?? tenantIdHint ?? null,
          provider: tx.provider,
          providerTxId: tx.providerTxId,
          accountNo: tx.accountNo,
          amount: tx.amount,
          content: tx.content,
          matchedOrderId: isSufficientAmount ? matchedOrder.id : null,
          raw: tx.raw,
        },
      });

      if (!isSufficientAmount) {
        return { bankTx, updatedOrder: null };
      }

      await prismaTx.payment.create({
        data: {
          tenantId: matchedOrder.tenantId,
          orderId: matchedOrder.id,
          method: PaymentMethod.VIETQR,
          amount: tx.amount,
          status: PaymentStatus.COMPLETED,
          reference: tx.providerTxId,
          note: `Tự động đối soát ${tx.provider}: ${tx.content}`,
        },
      });

      const updatedOrder = await prismaTx.order.update({
        where: { id: matchedOrder.id },
        data: {
          paid: matchedOrder.paid + tx.amount,
          status: OrderStatus.PAID,
        },
        include: { items: true, payments: true, customer: true },
      });

      return { bankTx, updatedOrder };
    });

    if (result.updatedOrder) {
      const speechText = buildPaymentSpeechText(tx.amount);
      const nowIso = new Date().toISOString();

      this.realtime.emitPaymentReceived(result.updatedOrder.storeId, {
        orderId: result.updatedOrder.id,
        orderCode: result.updatedOrder.code,
        amount: tx.amount,
        bankAccountNo: tx.accountNo,
        content: tx.content,
        at: nowIso,
        speechText,
      });

      this.realtime.emitOrderUpdated(result.updatedOrder.storeId, result.updatedOrder);

      // Optional FCM push to speaker-enabled devices in the store
      if (this.fcmService.isEnabled()) {
        const devices = await this.prisma.device.findMany({
          where: { storeId: result.updatedOrder.storeId, speakerEnabled: true },
          select: { fcmToken: true },
        });
        const tokens = devices.map((d) => d.fcmToken);
        if (tokens.length > 0) {
          await this.fcmService.sendToTokens(tokens, 'Thanh toán VietQR thành công', speechText, {
            type: 'payment.received',
            orderId: result.updatedOrder.id,
            orderCode: result.updatedOrder.code,
            amount: String(tx.amount),
            speechText,
          });
        }
      }

      this.logger.log(
        `Matched ${tx.provider} tx ${tx.providerTxId} -> Order ${result.updatedOrder.code} (${tx.amount} VND)`,
      );

      return {
        status: 'matched',
        transactionId: result.bankTx.id,
        matchedOrderId: result.updatedOrder.id,
        orderCode: result.updatedOrder.code,
        speechText,
      };
    }

    return {
      status: 'unmatched',
      transactionId: result.bankTx.id,
      extractedOrderCode: orderCode,
      reason: matchedOrder
        ? `Amount ${tx.amount} < remaining ${remaining}`
        : 'No matching pending order found',
    };
  }
}
