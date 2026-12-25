import { ConfigService } from '@nestjs/config';
import { BankProvider, OrderStatus } from '@prisma/client';
import * as crypto from 'crypto';
import { WebhooksService } from './webhooks.service';

describe('WebhooksService', () => {
  let service: WebhooksService;
  let prismaMock: any;
  let realtimeMock: any;
  let fcmMock: any;
  let configMock: any;

  beforeEach(() => {
    prismaMock = {
      bankAccount: { findFirst: jest.fn() },
      bankTransaction: { findUnique: jest.fn(), create: jest.fn() },
      order: { findFirst: jest.fn(), update: jest.fn() },
      payment: { create: jest.fn() },
      device: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn) => fn(prismaMock)),
    };

    realtimeMock = {
      emitPaymentReceived: jest.fn(),
      emitOrderUpdated: jest.fn(),
    };

    fcmMock = {
      isEnabled: jest.fn().mockReturnValue(false),
      sendToTokens: jest.fn(),
    };

    const env: Record<string, string> = {
      SEPAY_API_KEY: 'sepay-secret-123',
      CASSO_SECURE_TOKEN: 'casso-token-456',
      PAYOS_CHECKSUM_KEY: 'payos-checksum-789',
    };
    configMock = {
      get: jest.fn((key: string) => env[key]),
    } as unknown as ConfigService;

    service = new WebhooksService(prismaMock, configMock, realtimeMock, fcmMock);
  });

  describe('extractOrderCode', () => {
    it('extracts order code matching MS[A-Z0-9]+ from bank transfer description', () => {
      expect(service.extractOrderCode('NGUYEN VAN A chuyen khoan MSDH250101AB')).toBe('DH250101AB');
      expect(service.extractOrderCode('FT250101 msdh9988 thanh toan')).toBe('DH9988');
      expect(service.extractOrderCode('Chuyen tien khong co ma')).toBeNull();
    });
  });

  describe('signature & API key verification', () => {
    it('verifies SePay Apikey header', () => {
      expect(service.verifySePaySignature('Apikey sepay-secret-123')).toBe(true);
      expect(service.verifySePaySignature('Apikey wrong-key')).toBe(false);
      expect(service.verifySePaySignature(undefined, 'sepay-secret-123')).toBe(true);
    });

    it('verifies Casso secure-token header', () => {
      expect(service.verifyCassoSignature('casso-token-456')).toBe(true);
      expect(service.verifyCassoSignature('invalid')).toBe(false);
    });

    it('verifies PayOS HMAC-SHA256 signature', () => {
      const data = {
        accountNumber: '0901234567',
        amount: 150000,
        description: 'MSDH1001',
        orderCode: 1001,
      };
      const canonical = 'accountNumber=0901234567&amount=150000&description=MSDH1001&orderCode=1001';
      const validSig = crypto
        .createHmac('sha256', 'payos-checksum-789')
        .update(canonical)
        .digest('hex');

      expect(service.verifyPayOsSignature(data, validSig)).toBe(true);
      expect(service.verifyPayOsSignature(data, 'deadbeef')).toBe(false);
    });
  });

  describe('processBankTransaction', () => {
    it('is idempotent when providerTxId already exists', async () => {
      prismaMock.bankTransaction.findUnique.mockResolvedValue({
        id: 'tx-1',
        matchedOrderId: 'ord-1',
      });

      const res = await service.processBankTransaction({
        provider: BankProvider.SEPAY,
        providerTxId: 'sepay_100',
        accountNo: '0901234567',
        amount: 150000,
        content: 'MSDH1001',
        raw: {},
      });

      expect(res.status).toBe('duplicate');
      expect(prismaMock.bankTransaction.create).not.toHaveBeenCalled();
    });

    it('matches order, creates VIETQR payment, marks PAID, and broadcasts speechText', async () => {
      prismaMock.bankTransaction.findUnique.mockResolvedValue(null);
      prismaMock.order.findFirst.mockResolvedValue({
        id: 'ord-1',
        tenantId: 'ten-1',
        storeId: 'store-1',
        code: 'DH1001',
        total: 150000,
        paid: 0,
        status: OrderStatus.PENDING_PAYMENT,
      });
      prismaMock.bankTransaction.create.mockResolvedValue({ id: 'btx-1' });
      prismaMock.payment.create.mockResolvedValue({ id: 'pay-1' });
      prismaMock.order.update.mockResolvedValue({
        id: 'ord-1',
        tenantId: 'ten-1',
        storeId: 'store-1',
        code: 'DH1001',
        total: 150000,
        paid: 150000,
        status: OrderStatus.PAID,
      });

      const res = await service.processBankTransaction({
        provider: BankProvider.SEPAY,
        providerTxId: 'sepay_200',
        accountNo: '0901234567',
        amount: 150000,
        content: 'CK MSDH1001',
        raw: {},
      });

      expect(res.status).toBe('matched');
      expect(res.speechText).toBe('Đã nhận một trăm năm mươi nghìn đồng');
      expect(prismaMock.payment.create).toHaveBeenCalledTimes(1);
      expect(realtimeMock.emitPaymentReceived).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          orderId: 'ord-1',
          orderCode: 'DH1001',
          amount: 150000,
          speechText: 'Đã nhận một trăm năm mươi nghìn đồng',
        }),
      );
      expect(realtimeMock.emitOrderUpdated).toHaveBeenCalledTimes(1);
    });

    it('does not mark order PAID if transferred amount is less than remaining total', async () => {
      prismaMock.bankTransaction.findUnique.mockResolvedValue(null);
      prismaMock.order.findFirst.mockResolvedValue({
        id: 'ord-2',
        tenantId: 'ten-1',
        storeId: 'store-1',
        code: 'DH1002',
        total: 200000,
        paid: 0,
        status: OrderStatus.PENDING_PAYMENT,
      });
      prismaMock.bankTransaction.create.mockResolvedValue({ id: 'btx-2' });

      const res = await service.processBankTransaction({
        provider: BankProvider.SEPAY,
        providerTxId: 'sepay_201',
        accountNo: '0901234567',
        amount: 100000,
        content: 'MSDH1002',
        raw: {},
      });

      expect(res.status).toBe('unmatched');
      expect(prismaMock.payment.create).not.toHaveBeenCalled();
      expect(realtimeMock.emitPaymentReceived).not.toHaveBeenCalled();
    });
  });
});
