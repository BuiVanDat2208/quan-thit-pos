import { Injectable } from '@nestjs/common';
import { Promotion, PromotionType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface PromoLineItem {
  productId: string;
  qty: number;
  price: number;
}

@Injectable()
export class PromotionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Calculate discount amount in VND for a given promotion, subtotal, and cart items.
   */
  calculateDiscount(
    promo: Promotion,
    subtotal: number,
    items: PromoLineItem[],
  ): number {
    const now = new Date();
    if (!promo.isActive || now < promo.startAt || now > promo.endAt) {
      return 0;
    }

    const cond = (promo.conditions || {}) as Record<string, any>;
    const minOrderTotal = Number(cond.minOrderTotal ?? 0);
    if (subtotal < minOrderTotal) {
      return 0;
    }

    let discount = 0;
    if (promo.type === PromotionType.PERCENT) {
      discount = Math.floor((subtotal * promo.value) / 100);
      if (cond.maxDiscount && Number(cond.maxDiscount) > 0) {
        discount = Math.min(discount, Number(cond.maxDiscount));
      }
    } else if (promo.type === PromotionType.AMOUNT) {
      discount = promo.value;
    } else if (promo.type === PromotionType.BUY_X_GET_Y) {
      const buyQty = Number(cond.buyQty ?? 0);
      const getQty = Number(cond.getQty ?? 0);
      const targetProductId = cond.productId as string | undefined;
      if (buyQty > 0 && getQty > 0) {
        const eligibleItems = targetProductId
          ? items.filter((i) => i.productId === targetProductId)
          : items;
        for (const item of eligibleItems) {
          const groupSize = buyQty + getQty;
          const freeCount = Math.floor(item.qty / groupSize) * getQty;
          discount += freeCount * item.price;
        }
      }
    }

    return Math.max(0, Math.min(discount, subtotal));
  }

  async resolvePromotion(
    tenantId: string,
    promotionId?: string,
    promotionCode?: string,
  ): Promise<Promotion | null> {
    if (promotionId) {
      return this.prisma.promotion.findFirst({
        where: { id: promotionId, tenantId, isActive: true },
      });
    }
    if (promotionCode) {
      return this.prisma.promotion.findFirst({
        where: {
          tenantId,
          code: { equals: promotionCode, mode: 'insensitive' },
          isActive: true,
        },
      });
    }
    return null;
  }
}
