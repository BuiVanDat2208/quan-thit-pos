import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useDailyOffer } from './Promotions';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { fmt, money, numInputDisplay, parseNumericText, sanitizeNumericText, uuid } from '../lib/format';
import { cacheGet, cacheSet, queueOrder } from '../lib/offline';
import { PaymentReceived } from '../lib/socket';
import { announcePayment } from '../lib/speech';
import {
  isOpenTakeaway, getLocalDefaultBankAccountNo,
  LocalDiningTable,
  LocalOrder,
  ProductModifier,
  SelectedModifier,
} from '../lib/localDb';
import { alertOrderCreated, alertPaymentReceived, alertTableEvent } from '../lib/notify';
import { useAuth, useSettings } from '../store/auth';
import Modal from '../components/Modal';
import CameraScannerModal from '../components/CameraScannerModal';
import PaidBillModal, { PaidBillData } from '../components/PaidBillModal';
import { printReceipt, ReceiptData } from '../components/Receipt';
import VietQrPanel, { VietQrInfo } from '../components/VietQrPanel';
import { toast } from '../components/Toast';

interface Category {
  id: string;
  name: string;
}

interface Product {
  id: string;
  sku?: string;
  barcode?: string;
  name: string;
  unit?: string;
  price: number;
  imageUrl?: string;
  categoryId?: string;
  trackStock?: boolean;
  modifiers?: ProductModifier[];
  isCustom?: boolean;
}

interface Customer {
  id: string;
  name: string;
  phone?: string;
  debt?: number;
}

interface Promotion {
  id: string;
  name: string;
  code?: string;
  type: 'PERCENT' | 'AMOUNT' | 'BUY_X_GET_Y';
  value?: number;
  conditions?: Record<string, unknown>;
  active?: boolean;
  startAt?: string;
  endAt?: string;
}

interface EnrichedTable extends LocalDiningTable {
  status: 'EMPTY' | 'OCCUPIED';
  activeOrder?: LocalOrder | null;
}

interface CartItem {
  key: string;
  product: Product;
  qty: number;
  price: number;
  discount: number;
  modifiers: SelectedModifier[];
  note: string;
}

type PayMethod = 'CASH' | 'VIETQR' | 'CARD' | 'DEBT';
type OrderMode = 'DINE_IN' | 'TAKEAWAY';

const POPULAR_CAT_ID = '__POPULAR__';
const QUICK_PRICES = [
  { label: '10k', value: 10000 },
  { label: '20k', value: 20000 },
  { label: '50k', value: 50000 },
  { label: '100k', value: 100000 },
  { label: '150k', value: 150000 },
  { label: '200k', value: 200000 },
];
const PACKAGING_CHIPS = ['Đóng hộp riêng', 'Nhiều rau', 'Ít cay', 'Kèm đũa thìa'];
const FALLBACK_POPULAR_IDS = ['prod-1', 'prod-2', 'prod-3', 'prod-5', 'prod-8', 'prod-9', 'prod-10', 'prod-13'];

/** Accent-insensitive Vietnamese text normalizer */
function normalizeVi(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

/**
 * Ultra-fast accent-insensitive & Vietnamese initials search.
 * Examples:
 *  - "bc" -> matches "Ba chỉ bò Mỹ nướng" (initials "bcbmn")
 *  - "nam" -> matches "Nầm bò nướng bơ tỏi"
 *  - "cb" -> matches "Combo nướng 2 người" / "Combo nướng 4 người"
 */
function matchProductScore(p: Product, rawQuery: string): number {
  const qNorm = normalizeVi(rawQuery);
  if (!qNorm) return 1;

  const nameNorm = normalizeVi(p.name);
  const skuNorm = normalizeVi(p.sku || '');
  const barcodeNorm = normalizeVi(p.barcode || '');

  if (barcodeNorm && barcodeNorm === qNorm) return 100;
  if (skuNorm && skuNorm === qNorm) return 95;
  if (nameNorm.startsWith(qNorm)) return 90;
  if (nameNorm.includes(qNorm)) return 80;
  if (skuNorm.includes(qNorm) || barcodeNorm.includes(qNorm)) return 75;

  const words = nameNorm.split(/\s+/).filter(Boolean);
  const initials = words.map((w) => w[0]).join('');
  const compactQ = qNorm.replace(/\s+/g, '');

  if (initials.startsWith(compactQ)) return 85;
  if (initials.includes(compactQ)) return 70;

  // Multi-token prefix match (e.g. "ba chi", "lau thai")
  const tokens = qNorm.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => words.some((w) => w.startsWith(t) || w.includes(t)))) {
    return 72;
  }

  return 0;
}

function itemUnitPrice(it: CartItem): number {
  const modExtra = (it.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
  return Number(it.price || 0) + modExtra;
}

function itemLineTotal(it: CartItem): number {
  return Math.max(0, Math.round(it.qty * itemUnitPrice(it) - Number(it.discount || 0)));
}

function calcPromoDiscount(promo: Promotion | undefined, subtotal: number, cart: CartItem[]): number {
  if (!promo) return 0;
  const c = promo.conditions || {};
  const minOrder = Number(c.minOrder || 0);
  if (subtotal < minOrder) return 0;
  if (promo.type === 'PERCENT') {
    const pct = Number(c.percent ?? promo.value ?? 0);
    return Math.round((subtotal * pct) / 100);
  }
  if (promo.type === 'AMOUNT') {
    return Math.min(subtotal, Math.round(Number(c.amount ?? promo.value ?? 0)));
  }
  if (promo.type === 'BUY_X_GET_Y') {
    const buyQty = Math.max(1, Number(c.buyQty || 2));
    const getQty = Math.max(1, Number(c.getQty || 1));
    const totalQty = cart.reduce((s, i) => s + i.qty, 0);
    const sets = Math.floor(totalQty / (buyQty + getQty));
    if (sets <= 0) return 0;
    const minPrice = Math.min(...cart.map((i) => i.price));
    return Math.round(sets * getQty * minPrice);
  }
  return 0;
}

export default function Pos() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { storeId, user, standaloneMode } = useAuth();
  const { autoPrint } = useSettings();
  const searchRef = useRef<HTMLInputElement>(null);
  const quickNameRef = useRef<HTMLInputElement>(null);

  const initialMode: OrderMode =
    searchParams.get('mode') === 'takeaway'
      ? 'TAKEAWAY'
      : searchParams.get('tableId')
        ? 'DINE_IN'
        : 'DINE_IN';

  const [q, setQ] = useState('');
  const [catId, setCatId] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [promoId, setPromoId] = useState('');
  const [discountType, setDiscountType] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [manualDiscount, setManualDiscount] = useState(0);
  const [surcharge, setSurcharge] = useState(0);
  const [surchargeNote, setSurchargeNote] = useState('');
  const [orderMode, setOrderMode] = useState<OrderMode>(initialMode);
  const [selectedTableId, setSelectedTableId] = useState<string>(searchParams.get('tableId') || '');
  const [activeTakeawayOrderId, setActiveTakeawayOrderId] = useState<string>(
    searchParams.get('mode') === 'takeaway' ? searchParams.get('orderId') || '' : '',
  );
  const [note, setNote] = useState('');

  // Takeaway dedicated fields
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  const [packagingNote, setPackagingNote] = useState('');

  // Quick Custom Item Entry bar state
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickPrice, setQuickPrice] = useState<string>('50000');
  const [quickQty, setQuickQty] = useState<number>(1);

  // Modifier / Kitchen Note Modal state
  const [modModal, setModModal] = useState<{
    product: Product;
    editKey?: string;
    selected: SelectedModifier[];
    note: string;
    qty: number;
  } | null>(null);

  // Payment modal state
  const [payOpen, setPayOpen] = useState(false);
  const [method, setMethod] = useState<PayMethod>('CASH');
  const [cashGiven, setCashGiven] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // VietQR live waiting state
  const [qrOrder, setQrOrder] = useState<{
    id: string;
    code: string;
    qr: VietQrInfo;
    takeawayCode?: string;
  } | null>(null);
  const [paidBill, setPaidBill] = useState<PaidBillData | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ReceiptData | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const scanMode = searchParams.get('scan') === '1';

  useEffect(() => {
    const tId = searchParams.get('tableId');
    const modeParam = searchParams.get('mode');
    const oId = searchParams.get('orderId');
    if (modeParam === 'takeaway') {
      setOrderMode('TAKEAWAY');
      setSelectedTableId('');
      setActiveTakeawayOrderId(oId || '');
    } else if (tId) {
      setOrderMode('DINE_IN');
      setSelectedTableId(tId);
      setActiveTakeawayOrderId('');
    }
    if (searchParams.get('scan') === '1') {
      searchRef.current?.focus();
    }
  }, [searchParams]);

  useEffect(() => {
    if (quickOpen) {
      window.setTimeout(() => quickNameRef.current?.focus(), 40);
    }
  }, [quickOpen]);

  const { data: tablesData } = useQuery({
    queryKey: ['tables', storeId],
    queryFn: async () => listOf<EnrichedTable>((await api.get('/tables')).data),
  });

  const { data: takeawayOrdersData } = useQuery({
    queryKey: ['takeaway-orders', storeId],
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders/takeaway')).data).filter(isOpenTakeaway),
  });

  const tables = tablesData || [];
  const selectedTable = useMemo(
    () => (orderMode === 'DINE_IN' ? tables.find((t) => t.id === selectedTableId) || null : null),
    [tables, selectedTableId, orderMode],
  );
  const existingTakeawayOrder = useMemo(
    () =>
      orderMode === 'TAKEAWAY' && activeTakeawayOrderId
        ? (takeawayOrdersData || []).find((o) => o.id === activeTakeawayOrderId) || null
        : null,
    [orderMode, activeTakeawayOrderId, takeawayOrdersData],
  );

  // Populate takeaway inputs if opening an existing takeaway order to add items
  useEffect(() => {
    if (existingTakeawayOrder) {
      if (existingTakeawayOrder.recipientName) setRecipientName(existingTakeawayOrder.recipientName);
      if (existingTakeawayOrder.recipientPhone) setRecipientPhone(existingTakeawayOrder.recipientPhone);
      if (existingTakeawayOrder.pickupNote) setPickupNote(existingTakeawayOrder.pickupNote);
      if (existingTakeawayOrder.packagingNote) setPackagingNote(existingTakeawayOrder.packagingNote);
    }
  }, [existingTakeawayOrder?.id]);

  const existingActiveOrder: LocalOrder | null =
    orderMode === 'TAKEAWAY' ? existingTakeawayOrder : selectedTable?.activeOrder || null;

  const tableName =
    orderMode === 'TAKEAWAY'
      ? existingTakeawayOrder?.takeawayCode
        ? `Mang về #${existingTakeawayOrder.takeawayCode}`
        : 'Mang về'
      : selectedTable?.name || 'Tại bàn';

  const { data: categories } = useQuery({
    queryKey: ['pos-categories'],
    queryFn: async () => {
      try {
        const list = listOf<Category>((await api.get('/categories', { params: { limit: 100 } })).data);
        await cacheSet('pos-categories', list);
        return list;
      } catch {
        return (await cacheGet<Category[]>('pos-categories')) || [];
      }
    },
  });

  const { data: products } = useQuery({
    queryKey: ['pos-products', storeId],
    queryFn: async () => {
      try {
        const list = listOf<Product>((await api.get('/products', { params: { limit: 500 } })).data);
        await cacheSet('pos-products', list);
        return list;
      } catch {
        return (await cacheGet<Product[]>('pos-products')) || [];
      }
    },
  });

  const { data: topProductsData } = useQuery({
    queryKey: ['pos-top-products', storeId],
    queryFn: async () => {
      try {
        return listOf<{ productId: string; qty: number }>((await api.get('/reports/top-products', { params: { limit: 12 } })).data);
      } catch {
        return [];
      }
    },
  });

  const { data: customers } = useQuery({
    queryKey: ['pos-customers'],
    queryFn: async () => {
      try {
        const list = listOf<Customer>((await api.get('/customers', { params: { limit: 300 } })).data);
        await cacheSet('pos-customers', list);
        return list;
      } catch {
        return (await cacheGet<Customer[]>('pos-customers')) || [];
      }
    },
  });

  const { data: promotions } = useQuery({
    queryKey: ['pos-promotions'],
    queryFn: async () => {
      try {
        const list = listOf<Promotion>((await api.get('/promotions', { params: { limit: 100 } })).data);
        const now = Date.now();
        return list.filter((p) => {
          if (p.active === false) return false;
          if (p.startAt && new Date(p.startAt).getTime() > now) return false;
          if (p.endAt && new Date(p.endAt).getTime() < now) return false;
          return true;
        });
      } catch {
        return [];
      }
    },
  });

  const popularIdSet = useMemo(() => {
    const ids = new Set<string>();
    (topProductsData || []).forEach((t) => {
      if (t.productId) ids.add(t.productId);
    });
    if (ids.size < 6) {
      FALLBACK_POPULAR_IDS.forEach((id) => ids.add(id));
    }
    return ids;
  }, [topProductsData]);

  // Fast lookup of total qty per productId in current cart
  const cartQtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    cart.forEach((item) => {
      const cur = map.get(item.product.id) || 0;
      map.set(item.product.id, cur + item.qty);
    });
    return map;
  }, [cart]);

  const filteredProducts = useMemo(() => {
    const list = products || [];
    const term = q.trim();

    let scoped = list;
    if (catId === POPULAR_CAT_ID) {
      const pop = list.filter((p) => popularIdSet.has(p.id));
      scoped = pop.length ? pop : list.slice(0, 8);
    } else if (catId) {
      scoped = list.filter((p) => p.categoryId === catId);
    }

    if (!term) return scoped;

    return scoped
      .map((p) => ({ p, score: matchProductScore(p, term) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.p);
  }, [products, catId, q, popularIdSet]);

  const addSimpleToCart = (p: Product, extra?: Partial<CartItem>) => {
    const mods = extra?.modifiers || [];
    const itemNote = extra?.note || '';
    const sig = `${p.id}|${mods.map((m) => m.name).sort().join(',')}|${itemNote}`;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.key === sig);
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, qty: i.qty + (extra?.qty || 1) } : i));
      }
      return [
        ...prev,
        {
          key: sig,
          product: p,
          qty: extra?.qty ?? 1,
          price: Number(p.price || 0),
          discount: 0,
          modifiers: mods,
          note: itemNote,
        },
      ];
    });
  };

  /** Decrement 1 from the plain (or most recent) cart entry for a product */
  const decrementProductInCart = (productId: string) => {
    setCart((prev) => {
      // Prefer simple un-modified entry first, otherwise last matching entry
      let targetIdx = -1;
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].product.id === productId) {
          targetIdx = i;
          if (!prev[i].modifiers.length && !prev[i].note) break;
        }
      }
      if (targetIdx < 0) return prev;
      const target = prev[targetIdx];
      if (target.qty <= 1) {
        return prev.filter((_, idx) => idx !== targetIdx);
      }
      return prev.map((item, idx) => (idx === targetIdx ? { ...item, qty: item.qty - 1 } : item));
    });
  };

  /** 1-tap instant add (zero popup blocking!) */
  const handleCardQuickAdd = (p: Product) => {
    addSimpleToCart(p);
  };

  /** Open Topping/Note customization modal from the small ⚙️ button */
  const handleCardCustomize = (p: Product) => {
    setModModal({
      product: p,
      selected: [],
      note: '',
      qty: 1,
    });
  };

  const openEditCartItem = (it: CartItem) => {
    setModModal({
      product: it.product,
      editKey: it.key,
      selected: it.modifiers || [],
      note: it.note || '',
      qty: it.qty,
    });
  };

  const confirmModifierModal = () => {
    if (!modModal) return;
    if (modModal.editKey) {
      setCart((prev) =>
        prev.map((i) =>
          i.key === modModal.editKey
            ? { ...i, modifiers: modModal.selected, note: modModal.note, qty: Math.max(1, modModal.qty) }
            : i,
        ),
      );
    } else {
      addSimpleToCart(modModal.product, {
        modifiers: modModal.selected,
        note: modModal.note,
        qty: Math.max(1, modModal.qty),
      });
    }
    setModModal(null);
  };

  const lookupAndAddCode = async (rawCode: string, allowFilteredTopMatch = false) => {
    const code = rawCode.trim();
    if (!code) return;

    // 1) Exact barcode / SKU match across full menu
    const exact = (products || []).find(
      (p) => p.barcode === code || p.sku?.toLowerCase() === code.toLowerCase(),
    );
    if (exact) {
      handleCardQuickAdd(exact);
      toast.success(`+1 ${exact.name}`, { skipNotif: true });
      setQ('');
      return;
    }

    // 2) Instant top match from accent-insensitive / initials filtered list
    if (allowFilteredTopMatch && filteredProducts.length > 0) {
      const top = filteredProducts[0];
      handleCardQuickAdd(top);
      toast.success(`+1 ${top.name}`, { skipNotif: true });
      setQ('');
      return;
    }

    // 3) Fallback remote barcode lookup
    try {
      const { data } = await api.get(`/products/barcode/${encodeURIComponent(code)}`);
      if (data?.id) {
        handleCardQuickAdd(data as Product);
        toast.success(`+1 ${(data as Product).name}`, { skipNotif: true });
        setQ('');
        return;
      }
    } catch {
      /* ignore */
    }
    toast.info(`Không tìm thấy món "${code}" — dùng ⚡ Nhập món nhanh để thêm ngay!`, { skipNotif: true });
  };

  /** Pressing Enter in search bar adds top match immediately & clears search */
  const handleSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await lookupAndAddCode(q, true);
  };

  const handleBarcodeDetected = (code: string) => {
    void lookupAndAddCode(code, false);
  };

  /** Quick Custom Item submit (Enter to add in 2 seconds!) */
  const handleQuickItemSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = quickName.trim();
    const priceNum = Math.max(0, Math.round(Number(quickPrice || 0)));
    const qtyNum = Math.max(1, Math.round(Number(quickQty || 1)));
    if (!cleanName) {
      toast.error('Nhập tên món nhanh', { skipNotif: true });
      quickNameRef.current?.focus();
      return;
    }
    if (priceNum <= 0) {
      toast.error('Nhập đơn giá lớn hơn 0', { skipNotif: true });
      return;
    }
    const customProduct: Product = {
      id: `custom-${uuid().slice(0, 8)}`,
      name: cleanName,
      price: priceNum,
      unit: 'Phần',
      trackStock: false,
      isCustom: true,
    };
    addSimpleToCart(customProduct, { qty: qtyNum });
    toast.success(`⚡ Đã thêm ${qtyNum}x ${cleanName} (${money(priceNum)})`, { skipNotif: true });
    setQuickName('');
    setQuickQty(1);
    quickNameRef.current?.focus();
  };

  const togglePackagingChip = (chip: string) => {
    setPackagingNote((prev) => {
      const parts = prev
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const exists = parts.some((p) => p.toLowerCase() === chip.toLowerCase());
      const next = exists
        ? parts.filter((p) => p.toLowerCase() !== chip.toLowerCase())
        : [...parts, chip];
      return next.join(', ');
    });
  };

  const subtotal = cart.reduce((s, i) => s + itemLineTotal(i), 0);
  const daily = useDailyOffer();
  const dailyPercent = (existingActiveOrder ? existingActiveOrder.dailyPercent : daily.data?.percent) || 0;
  const dailyDiscount = Math.round(((existingActiveOrder?.subtotal || 0) + subtotal) * dailyPercent / 100);
  const selectedPromo = dailyPercent ? undefined : (promotions || []).find((p) => p.id === promoId);
  const promoDiscount = calcPromoDiscount(selectedPromo, subtotal, cart);
  const discountBase = subtotal + (existingActiveOrder?.total || 0);
  const manualDiscountAmount = dailyPercent ? 0 :
    discountType === 'PERCENT'
      ? Math.round((discountBase * Math.min(100, Math.max(0, Number(manualDiscount || 0)))) / 100)
      : Math.max(0, Math.round(Number(manualDiscount || 0)));
  const totalDiscount = dailyPercent
    ? dailyDiscount - (existingActiveOrder?.discount || 0)
    : Math.min(discountBase, promoDiscount + manualDiscountAmount);
  const effectiveSurcharge = Math.max(0, Math.round(Number(surcharge || 0)));
  const total = Math.max(0, subtotal - Math.min(subtotal, totalDiscount) + effectiveSurcharge);
  const grandTotalWithExisting = Math.max(0, discountBase - totalDiscount + effectiveSurcharge);

  const previouslyPaid = Number(existingActiveOrder?.paid || 0);
  const payTargetTotal = Math.max(0, grandTotalWithExisting - previouslyPaid);
  const selectedCustomer = (customers || []).find((c) => c.id === customerId);

  const buildReceipt = (
    code: string,
    paid: number,
    payMethod: PayMethod,
    offline = false,
    takeawayCodeOverride?: string,
  ): ReceiptData => {
    const resolvedTakeawayCode =
      orderMode === 'TAKEAWAY' ? takeawayCodeOverride || existingTakeawayOrder?.takeawayCode : undefined;
    const resolvedTableName =
      orderMode === 'TAKEAWAY'
        ? resolvedTakeawayCode
          ? `Mang về #${resolvedTakeawayCode}`
          : 'Mang về'
        : selectedTable?.name || 'Tại bàn';
    const combinedItems = [
      ...(existingActiveOrder?.items || []).map((it) => ({
        name: it.productName || it.product?.name || it.name || 'Món ăn',
        qty: it.qty,
        price: it.price,
        discount: it.discount,
        modifiers: it.modifiers,
        note: it.note,
      })),
      ...cart.map((i) => ({
        name: i.product.name,
        qty: i.qty,
        price: i.price,
        discount: i.discount,
        modifiers: i.modifiers,
        note: i.note,
      })),
    ];
    return {
      code,
      createdAt: new Date().toISOString(),
      cashier: user?.name || user?.email,
      tableName: resolvedTableName,
      orderType: orderMode,
      takeawayCode: resolvedTakeawayCode,
      recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
      recipientPhone: orderMode === 'TAKEAWAY' ? recipientPhone.trim() || undefined : undefined,
      pickupNote: orderMode === 'TAKEAWAY' ? pickupNote.trim() || undefined : undefined,
      packagingNote: orderMode === 'TAKEAWAY' ? packagingNote.trim() || undefined : undefined,
      customerName: selectedCustomer?.name,
      items: combinedItems,
      subtotal: (existingActiveOrder?.subtotal || 0) + subtotal,
      discount: (existingActiveOrder?.discount || 0) + totalDiscount,
      surcharge: (existingActiveOrder?.surcharge || 0) + effectiveSurcharge,
      surchargeNote: surchargeNote.trim() || existingActiveOrder?.surchargeNote || undefined,
      total: grandTotalWithExisting,
      paid: paid + previouslyPaid,
      change: payMethod === 'CASH' ? Math.max(0, paid - payTargetTotal) : 0,
      debt: Math.max(0, payTargetTotal - paid),
      method: payMethod,
      offline,
    };
  };

  const buildPaidBillData = (
    rec: ReceiptData,
    payMethod: PayMethod,
    amountPaid: number,
    bankAccount?: VietQrInfo['bankAccount'],
    paidAt?: string,
  ): PaidBillData => ({
    orderCode: rec.code,
    orderType: rec.orderType || orderMode,
    tableName: orderMode === 'DINE_IN' ? selectedTable?.name || 'Tại bàn' : undefined,
    takeawayCode: rec.takeawayCode,
    amount: amountPaid,
    paid: rec.paid,
    change: rec.change,
    method: payMethod,
    bankName: bankAccount?.bankName,
    accountNo: bankAccount?.accountNo,
    accountName: bankAccount?.accountName,
    paidAt: paidAt || rec.createdAt || new Date().toISOString(),
    itemCount: rec.items.reduce((s, it) => s + Number(it.qty || 1), 0),
    cashier: rec.cashier || user?.name || user?.phone || user?.email,
    recipientName: rec.recipientName,
    receipt: rec,
  });

  const resetCart = (keepMode = true) => {
    setCart([]);
    setCustomerId('');
    setPromoId('');
    setDiscountType('AMOUNT');
    setManualDiscount(0);
    setSurcharge(0);
    setSurchargeNote('');
    setRecipientName('');
    setRecipientPhone('');
    setPickupNote('');
    setPackagingNote('');
    setActiveTakeawayOrderId('');
    if (!keepMode) {
      setSelectedTableId('');
    } else if (orderMode === 'DINE_IN') {
      setSelectedTableId('');
    }
    if (searchParams.has('tableId') || searchParams.has('orderId')) {
      searchParams.delete('tableId');
      searchParams.delete('orderId');
      setSearchParams(searchParams, { replace: true });
    }
    setNote('');
    setPayOpen(false);
    setQrOrder(null);
    searchRef.current?.focus();
  };

  // Listen for realtime payment.received to auto-complete VietQR
  useEffect(() => {
    if (!qrOrder) return;
    const onPay = (ev: Event) => {
      const p = (ev as CustomEvent<PaymentReceived>).detail;
      if (p.orderId ? p.orderId === qrOrder.id : p.orderCode === qrOrder.code) {
        if (!(p.amount > 0) || (p.method && p.method !== 'VIETQR')) return;
        const payAmt = p.amount;
        const mvCode = p.takeawayCode || qrOrder.takeawayCode;
        const rec = buildReceipt(qrOrder.code, payAmt, 'VIETQR', false, mvCode);
        const billModalData = buildPaidBillData(rec, 'VIETQR', payAmt, qrOrder.qr.bankAccount, p.at);
        setLastReceipt(rec);
        if (autoPrint) printReceipt(rec);
        if (!p._announcedByLayout) {
          announcePayment(payAmt, p.speechText, false, qrOrder.id);
          alertPaymentReceived({
            orderId: qrOrder.id,
            orderCode: qrOrder.code,
            amount: payAmt,
            method: 'VIETQR',
            tableName: orderMode === 'TAKEAWAY' ? `Mang về #${mvCode || qrOrder.code}` : tableName,
            bankAccountNo: p.bankAccountNo || qrOrder.qr.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
            actorName: p.createdByName || user?.name || user?.phone,
          });
        }
        qc.invalidateQueries({ queryKey: ['orders'] });
        qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
        qc.invalidateQueries({ queryKey: ['tables'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        qc.invalidateQueries({ queryKey: ['shift-current'] });
        qc.invalidateQueries({ queryKey: ['report-summary'] });
        qc.invalidateQueries({ queryKey: ['reports'] });
        resetCart();
        setPaidBill(billModalData);
      }
    };
    window.addEventListener('payment.received', onPay);
    return () => window.removeEventListener('payment.received', onPay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOrder, grandTotalWithExisting, autoPrint]);

  const mapCartItemsPayload = () =>
    cart.map((i) => ({
      productId: i.product.id,
      name: i.product.name,
      qty: i.qty,
      price: Math.round(i.price),
      discount: Math.round(i.discount),
      modifiers: i.modifiers.length ? i.modifiers : undefined,
      note: i.note || undefined,
    }));

  const buildOrderPayload = (sendToKitchen: boolean) => ({
    clientId: uuid(),
    storeId,
    orderType: orderMode,
    customerId: customerId || undefined,
    expectedDailyPercent: dailyPercent,
    promotionId: selectedPromo?.id,
    discountType: dailyPercent ? 'AMOUNT' : discountType,
    discountPercent: discountType === 'PERCENT' ? Math.min(100, Math.max(0, Number(manualDiscount || 0))) : undefined,
    discount: totalDiscount,
    tableId: orderMode === 'DINE_IN' ? selectedTable?.id || undefined : undefined,
    tableName: orderMode === 'TAKEAWAY' ? 'Mang về' : selectedTable?.name || 'Tại bàn',
    recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
    recipientPhone: orderMode === 'TAKEAWAY' ? recipientPhone.trim() || undefined : undefined,
    pickupNote: orderMode === 'TAKEAWAY' ? pickupNote.trim() || undefined : undefined,
    packagingNote: orderMode === 'TAKEAWAY' ? packagingNote.trim() || undefined : undefined,
    note: note || undefined,
    sendToKitchen,
    items: mapCartItemsPayload(),
  });

  // Save open order & send to kitchen (Works for BOTH Dine-in AND Takeaway "Lưu đơn Mang về (Chờ lấy)")
  const savingOrder = useRef(false);
  const handleSaveAndSendKitchen = async () => {
    if (savingOrder.current || submitting) return;
    if (!cart.length) return toast.info('Giỏ hàng đang trống');
    if (orderMode === 'DINE_IN' && selectedTableId && !selectedTable) {
      return toast.error('Chưa tải được bàn. Vui lòng kiểm tra lại.');
    }
    if (orderMode === 'TAKEAWAY' && activeTakeawayOrderId && !existingTakeawayOrder) {
      return toast.error('Đơn chưa tải xong hoặc đã đóng. Vui lòng mở lại danh sách mang về.');
    }
    const originalOrder = searchParams.get('orderId');
    if (orderMode === 'DINE_IN' && selectedTableId === searchParams.get('tableId') &&
        originalOrder && selectedTable?.activeOrder?.id !== originalOrder) {
      return toast.error('Đơn tại bàn đã thay đổi. Mở lại bàn để kiểm tra.');
    }
    savingOrder.current = true;
    setSubmitting(true);
    try {
      let saved: LocalOrder;
      let orderId = '';
      let orderCode = '';
      let takeawayCode = existingTakeawayOrder?.takeawayCode;
      const wasExisting = Boolean(existingActiveOrder);
      const addedCount = cart.reduce((s, i) => s + i.qty, 0);

      if (existingActiveOrder) {
        const updated = (
          await api.post(`/orders/${existingActiveOrder.id}/items`, {
              expectedTotal: existingActiveOrder.total,
            items: mapCartItemsPayload(),
            note: note || undefined,
            recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
            recipientPhone: orderMode === 'TAKEAWAY' ? recipientPhone.trim() || undefined : undefined,
            pickupNote: orderMode === 'TAKEAWAY' ? pickupNote.trim() || undefined : undefined,
            packagingNote: orderMode === 'TAKEAWAY' ? packagingNote.trim() || undefined : undefined,
            sendToKitchen: true,
          })
        ).data as LocalOrder;
        saved = updated;
        orderId = updated.id;
        orderCode = updated.code;
        takeawayCode = updated.takeawayCode || takeawayCode;
      } else {
        const created = (await api.post('/orders', buildOrderPayload(true))).data as LocalOrder;
        saved = created;
        orderId = created.id;
        orderCode = created.code;
        takeawayCode = created.takeawayCode;
      }
      if (!orderId) throw new Error('Máy chủ chưa xác nhận đơn.');
      if (orderMode === 'TAKEAWAY' && isOpenTakeaway(saved)) {
        const queryKey = ['takeaway-orders', storeId];
        await qc.cancelQueries({queryKey, exact: true});
        qc.setQueryData<LocalOrder[]>(queryKey, rows => [saved, ...(rows || []).filter(o => o.id !== saved.id)]);
      }
      for (const key of ['tables', 'orders', 'takeaway-orders', 'inventory']) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      setCart([]);
      nav(orderMode === 'TAKEAWAY' ? '/tables?tab=takeaway' : '/tables', { replace: true });
      // A printer or notification error must never invite a duplicate order.
      try {
        if (!wasExisting && orderMode === 'DINE_IN' && selectedTable) {
          alertTableEvent({
            kind: 'opened',
            tableId: selectedTable.id,
            tableName: selectedTable.name,
            area: selectedTable.area,
            orderCode,
            actorName: user?.name || user?.phone,
          });
        }
        alertOrderCreated({
          orderId,
          orderCode,
          total: grandTotalWithExisting,
          tableName: orderMode === 'TAKEAWAY' ? `Mang về #${takeawayCode || orderCode}` : tableName,
          orderType: orderMode,
          takeawayCode,
          recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
          actorName: user?.name || user?.phone,
          itemCount: addedCount,
          isAddItems: wasExisting,
        });
      } catch { /* notification is optional */ }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      savingOrder.current = false;
      setSubmitting(false);
    }
  };

  const openPayModal = (m: PayMethod = 'CASH') => {
    if (!cart.length && !existingActiveOrder) return toast.info('Giỏ hàng đang trống');
    setMethod(m);
    setCashGiven(payTargetTotal);
    setQrOrder(null);
    setPayOpen(true);
  };

  const saveOffline = async (payMethod: PayMethod, paidAmt: number) => {
    const clientId = uuid();
    const code = `OFF-${clientId.slice(0, 6).toUpperCase()}`;
    await queueOrder({
      orderType: orderMode,
      clientId,
      storeId: storeId || '',
      customerId: customerId || null,
      items: cart.map((i) => ({
        productId: i.product.id,
        qty: i.qty,
        price: itemUnitPrice(i),
        discount: i.discount,
        name: i.product.name,
      })),
      subtotal,
      discount: totalDiscount,
      total,
      paid: Math.min(total, paidAmt),
      debt: Math.max(0, total - paidAmt),
      promotionId: promoId || null,
      tableName,
      note:
        orderMode === 'TAKEAWAY'
          ? [recipientName && `Khách: ${recipientName}`, recipientPhone, pickupNote, packagingNote, note]
              .filter(Boolean)
              .join(' | ')
          : note || undefined,
      payments: paidAmt > 0 ? [{ method: payMethod, amount: Math.min(total, paidAmt) }] : [],
      createdAt: new Date().toISOString(),
    });
    const rec = buildReceipt(code, paidAmt, payMethod, true);
    setLastReceipt(rec);
    if (autoPrint) printReceipt(rec);
    toast.info('Đang ngoại tuyến — đã lưu đơn vào hàng đợi đồng bộ');
    resetCart();
  };

  // The order and its items already exist once the server has issued a QR.
  const returnToTakeaways = () => {
    resetCart();
    qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
    nav('/tables?tab=takeaway', { replace: true });
  };

  const handleCheckout = async () => {
    if (!cart.length && !existingActiveOrder) return;
    if (method === 'DEBT' && !customerId) {
      return toast.error('Vui lòng chọn khách hàng để ghi công nợ');
    }

    const paidAmt = method === 'CASH' ? Math.max(0, cashGiven) : method === 'DEBT' ? 0 : payTargetTotal;

    if (submitting) return;
    if (method === 'CASH' && paidAmt < payTargetTotal) return toast.error('Tiền khách đưa chưa đủ.');
    if (method === 'VIETQR' && !payTargetTotal) return toast.error('Không còn tiền cần chuyển khoản.');
    if (activeTakeawayOrderId && orderMode === 'TAKEAWAY' && !existingTakeawayOrder) {
      return toast.error('Đơn mang về không còn trong danh sách chờ. Vui lòng tải lại.');
    }
    if (!navigator.onLine && !standaloneMode) {
      if (dailyPercent || existingActiveOrder || method === 'VIETQR') return toast.error('Cần kết nối máy chủ để thanh toán đơn này.');
      await saveOffline(method, paidAmt);
      return;
    }

    let targetOrderId = '';
    setSubmitting(true);
    try {
      let targetOrderCode = '';
      let takeawayCode = existingTakeawayOrder?.takeawayCode;

      if (existingActiveOrder) {
        if (cart.length > 0) {
          const updated = (
            await api.post(`/orders/${existingActiveOrder.id}/items`, {
              expectedTotal: existingActiveOrder.total,
              items: mapCartItemsPayload(),
              discountType,
              discountPercent: discountType === 'PERCENT' ? Math.min(100, Math.max(0, Number(manualDiscount || 0))) : undefined,
              discount: totalDiscount,
              note: note || undefined,
              recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
              recipientPhone: orderMode === 'TAKEAWAY' ? recipientPhone.trim() || undefined : undefined,
              pickupNote: orderMode === 'TAKEAWAY' ? pickupNote.trim() || undefined : undefined,
              packagingNote: orderMode === 'TAKEAWAY' ? packagingNote.trim() || undefined : undefined,
            })
          ).data as LocalOrder;
          takeawayCode = updated.takeawayCode || takeawayCode;
        }
        targetOrderId = existingActiveOrder.id;
        targetOrderCode = existingActiveOrder.code;
      } else {
        const created = (await api.post('/orders', buildOrderPayload(false))).data as LocalOrder;
        targetOrderId = created.id;
        targetOrderCode = created.code;
        takeawayCode = created.takeawayCode;

        if (orderMode === 'DINE_IN' && selectedTable) {
          alertTableEvent({
            kind: 'opened',
            tableId: selectedTable.id,
            tableName: selectedTable.name,
            area: selectedTable.area,
            orderCode: targetOrderCode,
            actorName: user?.name || user?.phone,
          });
        }
        alertOrderCreated({
          orderId: targetOrderId,
          orderCode: targetOrderCode,
          total: payTargetTotal,
          tableName: orderMode === 'TAKEAWAY' ? `Mang về #${takeawayCode || targetOrderCode}` : tableName,
          orderType: orderMode,
          takeawayCode,
          recipientName: orderMode === 'TAKEAWAY' ? recipientName.trim() || undefined : undefined,
          actorName: user?.name || user?.phone,
          itemCount: cart.reduce((s, i) => s + i.qty, 0),
        });
      }

      const settlement = {
        amount: payTargetTotal,
        discountType: dailyPercent || existingActiveOrder?.discount || promoDiscount ? 'AMOUNT' : discountType,
        discountPercent: discountType === 'PERCENT' ? Math.min(100, Math.max(0, Number(manualDiscount || 0))) : undefined,
        discount: totalDiscount + Number(existingActiveOrder?.discount || 0),
        surcharge: (existingActiveOrder?.surcharge || 0) + effectiveSurcharge,
        surchargeNote: surchargeNote.trim() || existingActiveOrder?.surchargeNote || undefined,
      };
      if (method === 'VIETQR') {
        const qr = (await api.post<VietQrInfo>(`/orders/${targetOrderId}/vietqr`, settlement)).data;
        setQrOrder({ id: targetOrderId, code: targetOrderCode, qr, takeawayCode });
        return;
      }

      const result = await api.post<LocalOrder>(`/orders/${targetOrderId}/pay`, { ...settlement, settle:true, method });
      if (result.data.status !== 'PAID') throw new Error('Đơn chưa được thanh toán hết.');

      const rec = buildReceipt(targetOrderCode, paidAmt, method, false, takeawayCode);
      const billModalData = method !== 'DEBT' ? buildPaidBillData(rec, method, payTargetTotal) : null;
      setLastReceipt(rec);
      if (autoPrint) printReceipt(rec);
      announcePayment(payTargetTotal, undefined, false, targetOrderId);
      alertPaymentReceived({
        orderId: targetOrderId,
        orderCode: targetOrderCode,
        amount: payTargetTotal,
        method,
        tableName: orderMode === 'TAKEAWAY' ? `Mang về #${takeawayCode || targetOrderCode}` : tableName,
        bankAccountNo: getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      resetCart();
      if (billModalData) {
        setPaidBill(billModalData);
      }
    } catch (e) {
      if (orderMode === 'TAKEAWAY' && targetOrderId) returnToTakeaways();
      toast.error(errMsg(e));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmQrManually = async () => {
    if (!qrOrder) return;
    setSubmitting(true);
    const payAmt = qrOrder.qr.amount || grandTotalWithExisting;
    const mvCode = qrOrder.takeawayCode;
    try {
      const result = await api.post<LocalOrder>(`/orders/${qrOrder.id}/pay`, { method: 'VIETQR', amount: payAmt });
      if (result.data.status !== 'PAID') throw new Error('Đơn chưa được thanh toán hết.');
      const rec = buildReceipt(qrOrder.code, payAmt, 'VIETQR', false, mvCode);
      const billModalData = buildPaidBillData(rec, 'VIETQR', payAmt, qrOrder.qr.bankAccount);
      setLastReceipt(rec);
      if (autoPrint) printReceipt(rec);
      announcePayment(payAmt, undefined, false, qrOrder.id);
      alertPaymentReceived({
        orderId: qrOrder.id,
        orderCode: qrOrder.code,
        amount: payAmt,
        method: 'VIETQR',
        tableName: orderMode === 'TAKEAWAY' ? `Mang về #${mvCode || qrOrder.code}` : tableName,
        bankAccountNo: qrOrder.qr.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      resetCart();
      setPaidBill(billModalData);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSubmitting(false);
    }
  };

  const quickCash = [
    payTargetTotal,
    Math.ceil(payTargetTotal / 10000) * 10000,
    Math.ceil(payTargetTotal / 50000) * 50000,
    Math.ceil(payTargetTotal / 100000) * 100000,
    500000,
    1000000,
  ]
    .filter((v, idx, arr) => v >= payTargetTotal && arr.indexOf(v) === idx)
    .slice(0, 4);

  const activePackagingParts = packagingNote
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const history = existingActiveOrder && (
    <section className="mb-3 min-w-0 rounded-2xl border border-amber-200 bg-amber-50 p-3" aria-label="Món đã gọi">
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-bold text-amber-950">
        <span>{tableName} · Đã gọi</span>
        <span className="tabular-nums">{money(existingActiveOrder.total)}</span>
      </div>
      <ul className="mt-1 max-h-36 divide-y divide-amber-200/60 overflow-y-auto text-sm">
        {existingActiveOrder.items.map((it, i) => (
          <li key={it.id || i} className="flex items-start gap-2 py-1.5">
            <span className="font-bold text-amber-800">{it.qty}×</span>
            <div className="min-w-0 flex-1 break-words font-medium">
              {it.productName || it.product?.name || it.name || 'Món ăn'}
              <div className="text-xs font-normal text-slate-600">
                {[...(it.modifiers || []).map(m => m.name), it.note].filter(Boolean).join(' · ')}
              </div>
            </div>
            <span className="tabular-nums">{money(it.total ?? Math.max(0, it.qty * (it.price + (it.modifiers || []).reduce((sum,m)=>sum + Number(m.price || 0),0)) - (it.discount || 0)))}</span>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="pos-workspace grid min-h-[calc(100vh-7.5rem)] grid-cols-1 gap-4 pb-16 lg:h-[calc(100vh-7.5rem)] lg:grid-cols-12 lg:pb-0">
      {(orderMode === 'TAKEAWAY' || selectedTable) && cart.length > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex gap-2 rounded-2xl border bg-white p-2 shadow-xl lg:hidden">
          <button type="button" className="btn-outline flex-1 tabular-nums" onClick={() => document.getElementById('pos-cart')?.scrollIntoView({block:'start'})}>
            Giỏ · {cart.reduce((n, i) => n + i.qty, 0)} món mới
          </button>
          <button type="button" disabled={submitting} onClick={handleSaveAndSendKitchen} className="btn-primary min-h-12 flex-1">
            {submitting ? 'Đang lưu…' : orderMode === 'TAKEAWAY' ? 'Lưu mang về' : 'Gửi bếp'}
          </button>
        </div>
      )}
      {/* Left: Ultra-Fast Product Catalog */}
      <div className="flex min-h-0 flex-col lg:col-span-7 xl:col-span-8">
        {!!dailyPercent && <div className="mb-2 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-900">
          Khuyến mại {dailyPercent}% · Giảm {money(dailyDiscount)} · Còn {money(payTargetTotal)}
        </div>}
        {history && <div className="lg:hidden">{history}</div>}
        {scanMode && (
          <div className="mb-2 flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
            <span>
              📷 <b>Chế độ Quét mã vạch đang bật</b> — Quét barcode hoặc gõ mã rồi nhấn Enter
            </span>
            <button
              type="button"
              className="font-semibold underline"
              onClick={() => {
                searchParams.delete('scan');
                setSearchParams(searchParams, { replace: true });
              }}
            >
              Đóng
            </button>
          </div>
        )}

        {/* Instant Search + Quick Custom Entry Trigger */}
        <form onSubmit={handleSearchSubmit} className="mb-2 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <input
              ref={searchRef}
              className="input pr-20"
              placeholder='Tìm nhanh món nướng ("bc", "nam", "combo") + Enter thêm ngay...'
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
            {q && (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  searchRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-200"
              >
                ✕
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="btn border border-sky-300 bg-sky-50 whitespace-nowrap text-xs font-bold text-sky-800 shadow-sm hover:bg-sky-100"
            title="Mở Camera quét mã vạch / QR"
          >
            📷 Quét mã
          </button>
          <button
            type="button"
            onClick={() => setQuickOpen((v) => !v)}
            className={`btn whitespace-nowrap text-xs font-bold shadow-sm ${
              quickOpen
                ? 'bg-brand-600 text-white'
                : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
          >
            ⚡ Nhập món nhanh
          </button>
          {lastReceipt && (
            <button
              type="button"
              className="btn-outline whitespace-nowrap px-2.5 text-xs"
              onClick={() => printReceipt(lastReceipt)}
              title="In lại hoá đơn vừa bán"
            >
              🖨️ In lại
            </button>
          )}
        </form>

        {/* ⚡ Quick Custom Item Entry Bar (2-second entry!) */}
        {quickOpen && (
          <form
            onSubmit={handleQuickItemSubmit}
            className="mb-2.5 rounded-xl border border-brand-200 bg-gradient-to-r from-brand-50/80 via-white to-amber-50/70 p-2.5 shadow-sm"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-brand-700">
                ⚡ Nhập món nhanh / Món cân ký / Món ngoài thực đơn (Enter để thêm ngay)
              </span>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="text-xs font-semibold text-slate-400 hover:text-slate-700"
              >
                Đóng ✕
              </button>
            </div>
            <div className="grid grid-cols-12 gap-2">
              <input
                ref={quickNameRef}
                className="input col-span-12 py-1.5 text-xs sm:col-span-5"
                placeholder="Tên món (VD: Ba chỉ thêm 0.5kg, Thịt nướng...)"
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
              />
              <input
                type="text"
                inputMode="numeric"
                className="input col-span-6 py-1.5 text-xs font-bold text-brand-700 sm:col-span-3"
                placeholder="Đơn giá (đ)"
                value={numInputDisplay(quickPrice)}
                onChange={(e) => setQuickPrice(sanitizeNumericText(e.target.value))}
              />
              <div className="col-span-3 flex items-center gap-1 sm:col-span-2">
                <button
                  type="button"
                  className="h-8 w-7 shrink-0 rounded-lg border bg-white text-xs font-bold hover:bg-slate-100"
                  onClick={() => setQuickQty((v) => Math.max(1, v - 1))}
                >
                  −
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input h-8 px-1 text-center text-xs font-bold"
                  placeholder="1"
                  value={numInputDisplay(quickQty)}
                  onChange={(e) => setQuickQty(Math.max(1, parseNumericText(e.target.value)))}
                />
                <button
                  type="button"
                  className="h-8 w-7 shrink-0 rounded-lg border bg-white text-xs font-bold hover:bg-slate-100"
                  onClick={() => setQuickQty((v) => v + 1)}
                >
                  +
                </button>
              </div>
              <button type="submit" className="btn-primary col-span-3 py-1.5 text-xs font-bold sm:col-span-2">
                ➕ Thêm
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500">Giá nhanh:</span>
              {QUICK_PRICES.map((chip) => (
                <button
                  key={chip.value}
                  type="button"
                  onClick={() => setQuickPrice(String(chip.value))}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                    Number(quickPrice) === chip.value
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'border border-brand-200 bg-white text-brand-700 hover:bg-brand-50'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </form>
        )}

        {/* Search Top-Match Hint */}
        {q.trim() && filteredProducts.length > 0 && (
          <div className="mb-2 flex items-center justify-between rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] text-emerald-800 border border-emerald-200">
            <span>
              ⏎ Nhấn <b>Enter</b> để thêm nhanh: <b>{filteredProducts[0].name}</b> ({money(filteredProducts[0].price)})
            </span>
            <span className="text-emerald-600">{filteredProducts.length} kết quả</span>
          </div>
        )}

        {/* Category Pills with ⭐ Phổ biến / Bán chạy at the front */}
        <div className="mb-2.5 flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
              catId === POPULAR_CAT_ID
                ? 'bg-amber-500 text-white shadow-sm'
                : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
            onClick={() => setCatId(catId === POPULAR_CAT_ID ? '' : POPULAR_CAT_ID)}
          >
            ⭐ Phổ biến
          </button>
          <button
            type="button"
            className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              !catId ? 'bg-brand-600 text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
            onClick={() => setCatId('')}
          >
            Tất cả
          </button>
          {(categories || []).map((c) => (
            <button
              key={c.id}
              type="button"
              className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                catId === c.id ? 'bg-brand-600 text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
              onClick={() => setCatId(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* 1-Tap Product Grid with crimson qty badge + inline -/+ stepper + ⚙️ customize */}
        <div className="grid flex-1 grid-cols-2 content-start gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
          {filteredProducts.map((p) => {
            const inCartQty = cartQtyByProductId.get(p.id) || 0;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => handleCardQuickAdd(p)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardQuickAdd(p);
                  }
                }}
                className={`group relative flex cursor-pointer select-none flex-col justify-between rounded-xl border-2 p-2.5 text-left transition active:scale-[0.98] ${
                  inCartQty > 0
                    ? 'border-brand-500 bg-brand-50/40 shadow-md'
                    : 'border-slate-200 bg-white shadow-sm hover:border-brand-300 hover:shadow'
                }`}
              >
                {/* Prominent crimson qty badge when selected */}
                {inCartQty > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 z-10 flex h-6 min-w-[1.6rem] items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-extrabold text-white shadow ring-2 ring-white">
                    x{inCartQty}
                  </span>
                )}

                {/* Small ⚙️ button for Topping / Note customization */}
                <button
                  type="button"
                  title="Chọn Topping / Ghi chú bếp"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCardCustomize(p);
                  }}
                  className="absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200/80 bg-white/90 text-xs text-slate-600 shadow-sm transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
                >
                  ⚙️
                </button>

                <div>
                  {p.imageUrl ? (
                    <img src={p.imageUrl} alt={p.name} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="mb-2 h-20 w-full rounded-lg object-cover" />
                  ) : (
                    <div className="mb-2 flex h-20 w-full items-center justify-center rounded-lg bg-gradient-to-br from-brand-50 to-amber-50 text-2xl">
                      <span aria-hidden className="font-bold text-brand-700">{p.name.trim().slice(0,1).toUpperCase()}</span>
                    </div>
                  )}
                  <div className="line-clamp-2 text-xs font-bold leading-snug text-slate-800 group-hover:text-brand-700 sm:text-sm">
                    {p.name}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {p.sku && <span className="text-[10px] text-slate-400">{p.sku}</span>}
                    {!!p.modifiers?.length && (
                      <span className="rounded bg-brand-50 px-1.5 py-0.2 text-[10px] font-medium text-brand-700">
                        +Topping
                      </span>
                    )}
                  </div>
                </div>

                {/* Price + Inline - / qty / + stepper when in cart */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1 pt-1">
                  <div>
                    <span className="text-sm font-extrabold text-brand-600">{money(p.price)}</span>
                    <span className="text-[10px] text-slate-400">/{p.unit || 'Đĩa'}</span>
                  </div>

                  {inCartQty > 0 && (
                    <div
                      className="flex items-center gap-1 rounded-lg bg-white p-0.5 shadow-sm ring-1 ring-brand-200"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => decrementProductInCart(p.id)}
                        className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-50 text-sm font-extrabold text-brand-700 hover:bg-brand-100"
                      >
                        −
                      </button>
                      <span className="min-w-[1.25rem] text-center text-xs font-extrabold text-brand-700">
                        {inCartQty}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCardQuickAdd(p)}
                        className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-600 text-sm font-extrabold text-white hover:bg-brand-700"
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {!filteredProducts.length && (
            <div className="col-span-full py-12 text-center text-sm text-slate-400">
              <div>Không tìm thấy món nào khớp &ldquo;{q}&rdquo;</div>
              <button
                type="button"
                onClick={() => {
                  setQuickName(q);
                  setQuickOpen(true);
                }}
                className="btn-primary mt-2 text-xs"
              >
                ⚡ Thêm &ldquo;{q || 'món mới'}&rdquo; bằng Nhập món nhanh
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right: Cart, 2-Tab Dine-In / Takeaway & Checkout */}
      <div id="pos-cart" className="card flex min-h-0 min-w-0 scroll-mt-20 flex-col overflow-y-auto p-3 lg:col-span-5 xl:col-span-4">
        {/* Prominent 2-Tab Segmented Toggle: 🌿 Ngoài sân vs 🛍️ Mang về */}
        <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setOrderMode('DINE_IN');
              setActiveTakeawayOrderId('');
            }}
            className={`rounded-lg py-2 text-xs font-extrabold transition ${
              orderMode === 'DINE_IN'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🌿 Ngoài sân
          </button>
          <button
            type="button"
            onClick={() => {
              setOrderMode('TAKEAWAY');
              setSelectedTableId('');
            }}
            className={`rounded-lg py-2 text-xs font-extrabold transition ${
              orderMode === 'TAKEAWAY'
                ? 'bg-amber-500 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🛍️ Mang về
          </button>
        </div>

        {/* Cart Header */}
        <div className="mb-2 flex items-center justify-between gap-2 border-b pb-2">
          <h2 className="text-sm font-bold text-slate-800">
            {orderMode === 'TAKEAWAY'
              ? `🛍️ Đơn Mang về (${cart.reduce((s, i) => s + i.qty, 0)})`
              : `🌿 Ngoài sân (${cart.reduce((s, i) => s + i.qty, 0)})`}
          </h2>
          <div className="flex items-center gap-2">
            {orderMode === 'DINE_IN' && (
              <select
                className="input w-40 py-1 text-xs font-semibold text-slate-700"
                value={selectedTableId}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__TAKEAWAY__') {
                    setOrderMode('TAKEAWAY');
                    setSelectedTableId('');
                  } else {
                    setSelectedTableId(v);
                  }
                }}
                title="Chọn bàn ngoài sân hoặc Mang về"
              >
                <option value="">-- Chọn bàn ngoài sân --</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.status === 'OCCUPIED' ? '🔴 ' : '🟢 '}
                    {t.name} (Ngoài sân)
                  </option>
                ))}
                <option value="__TAKEAWAY__">🛍️ Mang về</option>
              </select>
            )}
            {orderMode === 'TAKEAWAY' && (
              <button
                type="button"
                onClick={() => nav('/tables?tab=takeaway')}
                className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
              >
                DS chờ ({(takeawayOrdersData || []).length})
              </button>
            )}
            {cart.length > 0 && (
              <button
                type="button"
                className="whitespace-nowrap text-xs font-medium text-red-600 hover:underline"
                onClick={() => setCart([])}
              >
                Xoá
              </button>
            )}
          </div>
        </div>

        {/* Dedicated Takeaway Info Inputs */}
        {orderMode === 'TAKEAWAY' && (
          <div className="mb-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/60 p-2">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                className="input bg-white py-1 text-xs"
                placeholder="👤 Tên người nhận..."
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
              />
              <input
                className="input bg-white py-1 text-xs"
                placeholder="📞 SĐT người nhận..."
                inputMode="tel"
                value={recipientPhone}
                onChange={(e) => setRecipientPhone(e.target.value)}
              />
            </div>
            <input
              className="input bg-white py-1 text-xs"
              placeholder="🕒 Giờ lấy / Địa chỉ giao (tùy chọn)..."
              value={pickupNote}
              onChange={(e) => setPickupNote(e.target.value)}
            />
            <input
              className="input bg-white py-1 text-xs"
              placeholder="📦 Ghi chú đóng gói..."
              value={packagingNote}
              onChange={(e) => setPackagingNote(e.target.value)}
            />
            <div className="flex flex-wrap gap-1">
              {PACKAGING_CHIPS.map((chip) => {
                const picked = activePackagingParts.includes(chip.toLowerCase());
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => togglePackagingChip(chip)}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      picked
                        ? 'bg-amber-600 text-white'
                        : 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    {picked ? '✓ ' : '+ '}
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {history && <div className="hidden lg:block">{history}</div>}
        {/* Customer & Promo */}
        <div className="mb-2 grid grid-cols-2 gap-1.5">
          <select className="input py-1 text-xs" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Khách lẻ</option>
            {(customers || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.phone ? `(${c.phone})` : ''}
              </option>
            ))}
          </select>
          {dailyPercent ? <div className="rounded-xl bg-emerald-50 p-2 text-sm font-bold text-emerald-800">Giảm tự động {dailyPercent}%</div> :
          <select className="input py-1 text-xs" value={promoId} onChange={(e) => setPromoId(e.target.value)}>
            <option value="">-- Khuyến mãi --</option>
            {(promotions || []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>}
        </div>

        {/* Cart items with quick qty chips (+1, +2, +5, click qty to type) */}
        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {!cart.length && (
            <div className="flex h-full flex-col items-center justify-center py-6 text-center text-xs text-slate-400">
              <div>Chạm 1 lần vào món bên trái hoặc dùng ⚡ Nhập món nhanh</div>
              {existingActiveOrder && (
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-brand-600 hover:underline"
                  onClick={() => openPayModal('CASH')}
                >
                  Hoặc thanh toán ngay đơn #{existingActiveOrder.takeawayCode || existingActiveOrder.code} (
                  {money(existingActiveOrder.total)})
                </button>
              )}
            </div>
          )}
          {cart.map((item, idx) => (
            <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50/70 p-2 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-800 sm:text-sm">
                    {item.product.isCustom && (
                      <span className="mr-1 rounded bg-amber-100 px-1 py-0.2 text-[10px] font-bold text-amber-800">
                        ⚡Nhanh
                      </span>
                    )}
                    {item.product.name}
                  </div>
                  {!!item.modifiers.length && (
                    <div className="mt-0.5 text-[11px] text-brand-700">
                      + {item.modifiers.map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name)).join(', ')}
                    </div>
                  )}
                  {item.note && <div className="mt-0.5 text-[11px] italic text-slate-500">📝 {item.note}</div>}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="rounded border bg-white px-1.5 py-0.5 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-600"
                    onClick={() => openEditCartItem(item)}
                    title="Chọn topping & ghi chú bếp"
                  >
                    ⚙️
                  </button>
                  <button
                    type="button"
                    className="px-1 text-slate-400 hover:text-red-600"
                    onClick={() => setCart((c) => c.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    className="h-11 w-11 rounded-xl border bg-white text-center text-lg font-bold hover:bg-slate-100"
                    onClick={() =>
                      setCart((c) =>
                        c
                          .map((x, i) => (i === idx ? { ...x, qty: x.qty - 1 } : x))
                          .filter((x) => x.qty > 0),
                      )
                    }
                  >
                    −
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    onFocus={(e) => e.target.select()}
                    aria-label="Số lượng món" className="h-11 w-12 rounded-xl border border-brand-200 bg-white text-center text-base font-extrabold text-brand-700"
                    placeholder="1"
                    value={numInputDisplay(item.qty)}
                    onChange={(e) =>
                      setCart((c) =>
                        c.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, parseNumericText(e.target.value)) } : x)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="h-11 w-11 rounded-xl border bg-white text-center text-lg font-bold hover:bg-slate-100"
                    onClick={() => setCart((c) => c.map((x, i) => (i === idx ? { ...x, qty: x.qty + 1 } : x)))}
                  >
                    +
                  </button>
                  {/* Quick quantity chips (+1, +2, +5) */}
                  {[1, 2, 5].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setCart((c) => c.map((x, i) => (i === idx ? { ...x, qty: x.qty + step } : x)))
                      }
                      className="hidden min-h-9 rounded bg-white px-1.5 py-0.5 text-xs sm:block font-bold text-brand-700 ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-300"
                    >
                      +{step}
                    </button>
                  ))}
                </div>
                <span className="ml-auto text-right text-xs font-extrabold text-slate-900 sm:text-sm">
                  {money(itemLineTotal(item))}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Totals & Action Buttons */}
        <div className="mt-2 space-y-1.5 border-t pt-2 text-xs sm:text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Món mới thêm</span>
            <span>{money(subtotal)}</span>
          </div>
          {existingActiveOrder && (
            <div className="flex justify-between text-amber-700">
              <span>Đã gọi trước</span>
              <span>{money(dailyPercent ? existingActiveOrder.subtotal : existingActiveOrder.total)}</span>
            </div>
          )}
          {promoDiscount > 0 && (
            <div className="flex justify-between text-emerald-600">
              <span>KM ({selectedPromo?.name})</span>
              <span>-{money(promoDiscount)}</span>
            </div>
          )}
          {dailyPercent ? <div className="flex justify-between text-emerald-700"><span>Khuyến mại {dailyPercent}% trên cả bill</span><b>−{money(dailyDiscount)}</b></div> :
          <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2">
            <div className="flex items-center justify-between gap-2 text-slate-700">
              <span className="shrink-0 text-xs font-semibold">Giảm giá</span>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setDiscountType('PERCENT');
                      setManualDiscount((v) => Math.min(100, v));
                    }}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                      discountType === 'PERCENT' ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDiscountType('AMOUNT');
                      setManualDiscount(0);
                    }}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition ${
                      discountType === 'AMOUNT' ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    đ
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  className="input w-24 py-0.5 text-right text-xs font-bold"
                  placeholder="0"
                  value={numInputDisplay(manualDiscount)}
                  onChange={(e) => {
                    const max = discountType === 'PERCENT' ? 100 : undefined;
                    setManualDiscount(parseNumericText(e.target.value, { min: 0, max }));
                  }}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex flex-wrap gap-1">
                {discountType === 'PERCENT'
                  ? [5, 10, 15, 20].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setManualDiscount(pct)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold transition ${
                          manualDiscount === pct
                            ? 'bg-brand-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-brand-300'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))
                  : [10000, 20000, 50000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setManualDiscount(amt)}
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold transition ${
                          manualDiscount === amt
                            ? 'bg-brand-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-brand-300'
                        }`}
                      >
                        {amt / 1000}k
                      </button>
                    ))}
              </div>
              {manualDiscountAmount > 0 && (
                <span className="text-[11px] font-bold text-emerald-700">
                  −{money(manualDiscountAmount)}
                </span>
              )}
            </div>
          </div>}
          {/* Phụ thu (Mua thêm đồ / Đá / Khăn / Ship...) — dùng cho cả Tại bàn & Mang về */}
          <div className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/40 p-2">
            <div className="flex items-center justify-between gap-2 text-slate-700">
              <span className="shrink-0 text-xs font-semibold text-amber-900">➕ Phụ thu</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  className="input w-28 py-0.5 text-right text-xs font-bold text-amber-900"
                  placeholder="0 đ"
                  value={numInputDisplay(surcharge)}
                  onChange={(e) => setSurcharge(parseNumericText(e.target.value, { min: 0 }))}
                />
                {effectiveSurcharge > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSurcharge(0);
                      setSurchargeNote('');
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] font-bold text-slate-400 hover:bg-white hover:text-red-600"
                    title="Xóa phụ thu"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex flex-wrap gap-1">
                {[5000, 10000, 20000, 50000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setSurcharge((v) => v + amt)}
                    className="rounded-full border border-amber-200 bg-white px-2 py-0.5 text-[10.5px] font-bold text-amber-900 transition hover:bg-amber-100"
                  >
                    +{amt / 1000}k
                  </button>
                ))}
              </div>
              {effectiveSurcharge > 0 && (
                <span className="text-[11px] font-bold text-amber-800">+{money(effectiveSurcharge)}</span>
              )}
            </div>
            {effectiveSurcharge > 0 && (
              <div className="space-y-1 pt-0.5">
                <input
                  className="input bg-white py-1 text-[11.5px]"
                  placeholder="Lý do phụ thu (VD: Mua thêm đồ, Đá/Khăn, Ship...)"
                  value={surchargeNote}
                  onChange={(e) => setSurchargeNote(e.target.value)}
                />
                <div className="flex flex-wrap gap-1">
                  {['Mua thêm đồ', 'Đá / Khăn', 'Đóng hộp / Ship'].map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSurchargeNote(tag)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        surchargeNote === tag
                          ? 'bg-amber-600 text-white'
                          : 'border border-amber-200 bg-white text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-between pt-0.5 text-base font-extrabold text-slate-900 sm:text-lg">
            <span>TỔNG CỘNG</span>
            <span className="text-brand-600">{money(grandTotalWithExisting)}</span>
          </div>
          <input
            className="input py-1 text-xs"
            placeholder="Ghi chú chung cho bếp / thu ngân..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          {/* Primary Actions */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              className="btn bg-amber-100 py-2.5 text-xs font-bold text-amber-950 hover:bg-amber-200 sm:text-sm"
              disabled={!cart.length || submitting}
              onClick={handleSaveAndSendKitchen}
            >
              {orderMode === 'TAKEAWAY' ? 'Lưu mang về' : 'Lưu & Gửi bếp'}
            </button>
            <button
              type="button"
              className="btn-primary py-2.5 text-xs font-extrabold sm:text-sm"
              disabled={(!cart.length && !existingActiveOrder) || submitting}
              onClick={() => openPayModal('CASH')}
            >
              Thanh toán
            </button>
          </div>
          <button
            type="button"
            className="btn w-full bg-indigo-600 py-2 text-xs font-bold text-white hover:bg-indigo-700 sm:text-sm"
            disabled={(!cart.length && !existingActiveOrder) || submitting}
            onClick={() => openPayModal('VIETQR')}
          >
            Thanh toán VietQR
          </button>
        </div>
      </div>

      {/* Modifier / Topping & Kitchen Note Modal */}
      <Modal
        open={!!modModal}
        onClose={() => setModModal(null)}
        title={modModal ? `⚙️ Tùy chọn & Ghi chú — ${modModal.product.name}` : ''}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setModModal(null)}>
              Huỷ
            </button>
            <button type="button" className="btn-primary" onClick={confirmModifierModal}>
              {modModal?.editKey ? 'Cập nhật món' : 'Thêm vào đơn'}
            </button>
          </>
        }
      >
        {modModal && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3 text-sm">
              <span>
                Giá gốc: <b>{money(modModal.product.price)}</b>
              </span>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">Số lượng:</span>
                <button
                  type="button"
                  className="h-7 w-7 rounded border bg-white font-bold"
                  onClick={() => setModModal((m) => (m ? { ...m, qty: Math.max(1, m.qty - 1) } : null))}
                >
                  −
                </button>
                <span className="w-6 text-center font-bold">{modModal.qty}</span>
                <button
                  type="button"
                  className="h-7 w-7 rounded border bg-white font-bold"
                  onClick={() => setModModal((m) => (m ? { ...m, qty: m.qty + 1 } : null))}
                >
                  +
                </button>
              </div>
            </div>

            {!!modModal.product.modifiers?.length && (
              <div>
                <div className="label">Chọn nhóm lựa chọn / Topping thêm</div>
                <div className="grid grid-cols-2 gap-2">
                  {modModal.product.modifiers.map((mod) => {
                    const picked = modModal.selected.some((s) => s.name === mod.name);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() =>
                          setModModal((cur) => {
                            if (!cur) return null;
                            const next = picked
                              ? cur.selected.filter((s) => s.name !== mod.name)
                              : [...cur.selected, { name: mod.name, price: mod.price }];
                            return { ...cur, selected: next };
                          })
                        }
                        className={`flex items-center justify-between rounded-xl border p-2.5 text-xs font-semibold transition ${
                          picked
                            ? 'border-brand-500 bg-brand-50 text-brand-800'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span>
                          {picked ? '✓ ' : ''}
                          {mod.name}
                        </span>
                        {mod.price > 0 && <span className="text-brand-600">+{money(mod.price)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="label">Ghi chú riêng cho bếp (VD: Không hành, nướng chín kỹ...)</label>
              <input
                className="input"
                placeholder="Nhập ghi chú bếp..."
                value={modModal.note}
                onChange={(e) => setModModal((m) => (m ? { ...m, note: e.target.value } : null))}
              />
            </div>

            <div className="flex justify-between rounded-lg bg-brand-50 p-3 text-sm font-bold text-brand-700">
              <span>Thành tiền dự kiến:</span>
              <span>
                {money(
                  modModal.qty *
                    (modModal.product.price + modModal.selected.reduce((s, x) => s + x.price, 0)),
                )}
              </span>
            </div>
          </div>
        )}
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => {
          if (submitting) return;
          if (qrOrder && orderMode === 'TAKEAWAY') returnToTakeaways();
          else setPayOpen(false);
        }}
        title={qrOrder ? `Quét mã VietQR — Đơn ${qrOrder.code}` : `Thanh toán (${tableName})`}
        width="max-w-lg"
        preventBackdropClose={Boolean(qrOrder)}
      >
        {qrOrder ? (
          <VietQrPanel
            orderId={qrOrder.id}
            orderCode={qrOrder.code}
            amount={payTargetTotal}
            qr={qrOrder.qr}
            submitting={submitting}
            onBack={() => orderMode === 'TAKEAWAY' ? returnToTakeaways() : setQrOrder(null)}
            onConfirmPaid={confirmQrManually}
          />
        ) : (
          <div className="space-y-4">
            {/* Method tabs */}
            <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
              {([
                ['CASH', '💵 Tiền mặt'],
                ['VIETQR', '📱 VietQR'],
                ['CARD', '💳 Thẻ'],
                ['DEBT', '📝 Ghi nợ'],
              ] as [PayMethod, string][]).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`rounded-lg border py-2 text-xs font-semibold transition ${
                    method === m ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
              <span className="text-sm font-medium text-slate-700">Tổng thanh toán</span>
              <span className="text-2xl font-extrabold text-brand-600">{money(payTargetTotal)}</span>
            </div>

            {method === 'CASH' && (
              <div className="space-y-3">
                <div>
                  <label className="label">Khách đưa (VND)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="input text-lg font-bold"
                    placeholder="0"
                    value={numInputDisplay(cashGiven)}
                    onChange={(e) => setCashGiven(parseNumericText(e.target.value, { min: 0 }))}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {quickCash.map((v) => (
                    <button key={v} type="button" className="btn-outline px-2.5 py-1 text-xs" onClick={() => setCashGiven(v)}>
                      {fmt(v)}
                    </button>
                  ))}
                </div>
                <div className="flex justify-between rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
                  <span>Tiền thừa trả khách:</span>
                  <span>{money(Math.max(0, cashGiven - payTargetTotal))}</span>
                </div>
              </div>
            )}

            {method === 'DEBT' && (
              <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                {selectedCustomer ? (
                  <>
                    Ghi nợ cho khách hàng: <b>{selectedCustomer.name}</b> ({money(payTargetTotal)})
                  </>
                ) : (
                  <span className="text-red-600">Vui lòng chọn khách hàng ở giỏ hàng trước khi ghi nợ.</span>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button type="button" className="btn-outline" onClick={() => setPayOpen(false)}>
                Huỷ
              </button>
              <button
                type="button"
                className="btn-primary px-6"
                disabled={submitting || (method === 'DEBT' && !customerId)}
                onClick={handleCheckout}
              >
                {submitting
                  ? 'Đang xử lý...'
                  : method === 'VIETQR'
                    ? '📱 Hiển thị VietQR'
                    : '✅ Hoàn tất thanh toán'}
              </button>
            </div>
          </div>
        )}
      </Modal>
      {/* Camera Barcode / QR Scanner Modal */}
      <CameraScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />
      {/* Paid Bill Success Modal */}
      <PaidBillModal bill={paidBill} onClose={() => setPaidBill(null)} />
    </div>
  );
}
