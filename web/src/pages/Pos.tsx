import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { fmt, money, uuid } from '../lib/format';
import { cacheGet, cacheSet, queueOrder } from '../lib/offline';
import { PaymentReceived } from '../lib/socket';
import { announcePayment } from '../lib/speech';
import {
  getLocalDefaultBankAccountNo,
  LocalDiningTable,
  LocalOrder,
  ProductModifier,
  roundTimedHours,
  SelectedModifier,
} from '../lib/localDb';
import { alertOrderCreated, alertPaymentReceived, alertTableEvent } from '../lib/notify';
import { useAuth, useSettings } from '../store/auth';
import Modal from '../components/Modal';
import { printKitchenTicket, printReceipt, ReceiptData } from '../components/Receipt';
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
  isTimed?: boolean;
  roundMinutes?: number;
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
  isTimed?: boolean;
  timerRunning?: boolean;
  startedAt?: string;
  durationMinutes?: number;
  roundMinutes?: number;
}

type PayMethod = 'CASH' | 'VIETQR' | 'CARD' | 'DEBT';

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

  const [q, setQ] = useState('');
  const [catId, setCatId] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [promoId, setPromoId] = useState('');
  const [manualDiscount, setManualDiscount] = useState(0);
  const [selectedTableId, setSelectedTableId] = useState<string>(searchParams.get('tableId') || '');
  const [note, setNote] = useState('');

  // Modifier / Kitchen Note Modal state
  const [modModal, setModModal] = useState<{
    product: Product;
    editKey?: string;
    selected: SelectedModifier[];
    note: string;
    qty: number;
  } | null>(null);

  // Timed service modal state
  const [timedModal, setTimedModal] = useState<{
    product: Product;
    editKey?: string;
    timerRunning: boolean;
    durationMinutes: number;
    roundMinutes: 15 | 30 | 60;
    note: string;
  } | null>(null);

  // Payment modal state
  const [payOpen, setPayOpen] = useState(false);
  const [method, setMethod] = useState<PayMethod>('CASH');
  const [cashGiven, setCashGiven] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // VietQR live waiting state
  const [qrOrder, setQrOrder] = useState<{ id: string; code: string; qr: VietQrInfo } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ReceiptData | null>(null);

  const scanMode = searchParams.get('scan') === '1';

  useEffect(() => {
    const tId = searchParams.get('tableId');
    if (tId) setSelectedTableId(tId);
    if (searchParams.get('scan') === '1') {
      searchRef.current?.focus();
    }
  }, [searchParams]);

  const { data: tablesData } = useQuery({
    queryKey: ['tables', storeId],
    queryFn: async () => listOf<EnrichedTable>((await api.get('/tables')).data),
  });

  const tables = tablesData || [];
  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedTableId) || null,
    [tables, selectedTableId],
  );
  const existingTableOrder = selectedTable?.activeOrder || null;
  const tableName = selectedTable?.name || 'Mang về';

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

  const filteredProducts = useMemo(() => {
    const list = products || [];
    const term = q.trim().toLowerCase();
    return list.filter((p) => {
      if (catId && p.categoryId !== catId) return false;
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        (p.sku && p.sku.toLowerCase().includes(term)) ||
        (p.barcode && p.barcode.toLowerCase().includes(term))
      );
    });
  }, [products, catId, q]);

  const addSimpleToCart = (p: Product, extra?: Partial<CartItem>) => {
    const mods = extra?.modifiers || [];
    const itemNote = extra?.note || '';
    const sig = `${p.id}|${mods.map((m) => m.name).sort().join(',')}|${itemNote}|${extra?.durationMinutes || ''}`;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.key === sig);
      if (idx >= 0 && !p.isTimed) {
        return prev.map((i, k) => (k === idx ? { ...i, qty: i.qty + (extra?.qty || 1) } : i));
      }
      return [
        ...prev,
        {
          key: p.isTimed ? `${sig}-${Date.now()}` : sig,
          product: p,
          qty: extra?.qty ?? 1,
          price: Number(p.price || 0),
          discount: 0,
          modifiers: mods,
          note: itemNote,
          isTimed: p.isTimed,
          timerRunning: extra?.timerRunning,
          startedAt: extra?.startedAt,
          durationMinutes: extra?.durationMinutes,
          roundMinutes: extra?.roundMinutes ?? p.roundMinutes,
        },
      ];
    });
  };

  const handleProductClick = (p: Product) => {
    if (p.isTimed) {
      setTimedModal({
        product: p,
        timerRunning: true,
        durationMinutes: 60,
        roundMinutes: (p.roundMinutes === 30 || p.roundMinutes === 60 ? p.roundMinutes : 15),
        note: '',
      });
      return;
    }
    if (p.modifiers && p.modifiers.length > 0) {
      setModModal({
        product: p,
        selected: [],
        note: '',
        qty: 1,
      });
      return;
    }
    addSimpleToCart(p);
  };

  const openEditCartItem = (it: CartItem) => {
    if (it.isTimed || it.product.isTimed) {
      setTimedModal({
        product: it.product,
        editKey: it.key,
        timerRunning: Boolean(it.timerRunning),
        durationMinutes: it.durationMinutes || Math.round(it.qty * 60),
        roundMinutes: (it.roundMinutes === 30 || it.roundMinutes === 60 ? it.roundMinutes : 15),
        note: it.note || '',
      });
      return;
    }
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

  const confirmTimedModal = () => {
    if (!timedModal) return;
    const hours = roundTimedHours(timedModal.durationMinutes, timedModal.roundMinutes);
    const roundedMins = Math.round(hours * 60);
    if (timedModal.editKey) {
      setCart((prev) =>
        prev.map((i) =>
          i.key === timedModal.editKey
            ? {
                ...i,
                qty: hours,
                timerRunning: timedModal.timerRunning,
                startedAt: timedModal.timerRunning ? i.startedAt || new Date().toISOString() : undefined,
                durationMinutes: roundedMins,
                roundMinutes: timedModal.roundMinutes,
                note: timedModal.note,
              }
            : i,
        ),
      );
    } else {
      addSimpleToCart(timedModal.product, {
        qty: hours,
        timerRunning: timedModal.timerRunning,
        startedAt: timedModal.timerRunning ? new Date().toISOString() : undefined,
        durationMinutes: roundedMins,
        roundMinutes: timedModal.roundMinutes,
        note: timedModal.note,
      });
    }
    setTimedModal(null);
  };

  const handleBarcodeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = q.trim();
    if (!code) return;
    const local = (products || []).find(
      (p) => p.barcode === code || p.sku?.toLowerCase() === code.toLowerCase(),
    );
    if (local) {
      addSimpleToCart(local);
      toast.success(`Đã thêm: ${local.name}`);
      setQ('');
      return;
    }
    try {
      const { data } = await api.get(`/products/barcode/${encodeURIComponent(code)}`);
      if (data?.id) {
        addSimpleToCart(data as Product);
        toast.success(`Đã thêm: ${(data as Product).name}`);
        setQ('');
        return;
      }
    } catch {
      /* fallback below */
    }
    if (filteredProducts.length === 1) {
      handleProductClick(filteredProducts[0]);
      setQ('');
    } else {
      toast.info(`Không tìm thấy mã "${code}"`);
    }
  };

  const subtotal = cart.reduce((s, i) => s + itemLineTotal(i), 0);
  const selectedPromo = (promotions || []).find((p) => p.id === promoId);
  const promoDiscount = calcPromoDiscount(selectedPromo, subtotal, cart);
  const totalDiscount = Math.min(subtotal, promoDiscount + Math.max(0, Number(manualDiscount || 0)));
  const total = Math.max(0, subtotal - totalDiscount);
  const grandTotalWithExisting = (existingTableOrder?.total || 0) + total;

  const selectedCustomer = (customers || []).find((c) => c.id === customerId);

  const buildReceipt = (code: string, paid: number, payMethod: PayMethod, offline = false): ReceiptData => ({
    code,
    createdAt: new Date().toISOString(),
    cashier: user?.name || user?.email,
    tableName,
    customerName: selectedCustomer?.name,
    items: cart.map((i) => ({
      name: i.product.name,
      qty: i.qty,
      price: i.price,
      discount: i.discount,
      modifiers: i.modifiers,
      note: i.note,
    })),
    subtotal,
    discount: totalDiscount,
    total,
    paid,
    change: payMethod === 'CASH' ? Math.max(0, paid - total) : 0,
    debt: Math.max(0, total - paid),
    method: payMethod,
    offline,
  });

  const resetCart = (keepTable = false) => {
    setCart([]);
    setCustomerId('');
    setPromoId('');
    setManualDiscount(0);
    if (!keepTable) {
      setSelectedTableId('');
      if (searchParams.has('tableId') || searchParams.has('orderId')) {
        searchParams.delete('tableId');
        searchParams.delete('orderId');
        setSearchParams(searchParams, { replace: true });
      }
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
      if (p.orderId === qrOrder.id || p.orderCode === qrOrder.code) {
        const rec = buildReceipt(qrOrder.code, p.amount || grandTotalWithExisting, 'VIETQR');
        setLastReceipt(rec);
        if (autoPrint) printReceipt(rec);
        toast.success(`Thanh toán VietQR thành công đơn ${qrOrder.code}!`);
        qc.invalidateQueries({ queryKey: ['orders'] });
        qc.invalidateQueries({ queryKey: ['tables'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        resetCart();
      }
    };
    window.addEventListener('payment.received', onPay);
    return () => window.removeEventListener('payment.received', onPay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOrder, grandTotalWithExisting, autoPrint]);

  const mapCartItemsPayload = () =>
    cart.map((i) => ({
      productId: i.product.id,
      qty: i.qty,
      price: Math.round(i.price),
      discount: Math.round(i.discount),
      modifiers: i.modifiers.length ? i.modifiers : undefined,
      note: i.note || undefined,
      isTimed: i.isTimed,
      startedAt: i.startedAt,
      durationMinutes: i.durationMinutes,
      roundMinutes: i.roundMinutes,
    }));

  // Save open order & send to kitchen (without paying yet)
  const handleSaveAndSendKitchen = async () => {
    if (!cart.length) return toast.info('Giỏ hàng đang trống');
    setSubmitting(true);
    try {
      let orderId = '';
      let orderCode = '';
      const wasExisting = Boolean(existingTableOrder);
      const addedCount = cart.reduce((s, i) => s + i.qty, 0);

      if (existingTableOrder) {
        const updated = (
          await api.post(`/orders/${existingTableOrder.id}/items`, {
            items: mapCartItemsPayload(),
            note: note || undefined,
            sendToKitchen: true,
          })
        ).data as LocalOrder;
        orderId = updated.id;
        orderCode = updated.code;
      } else {
        const created = (
          await api.post('/orders', {
            clientId: uuid(),
            storeId,
            customerId: customerId || undefined,
            promotionId: promoId || undefined,
            discount: totalDiscount,
            tableId: selectedTable?.id || undefined,
            tableName,
            note: note || undefined,
            sendToKitchen: true,
            items: mapCartItemsPayload(),
          })
        ).data as LocalOrder;
        orderId = created.id;
        orderCode = created.code;
      }

      if (!wasExisting && selectedTable) {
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
        tableName,
        actorName: user?.name || user?.phone,
        itemCount: addedCount,
        isAddItems: wasExisting,
      });

      printKitchenTicket({
        code: orderCode,
        tableName,
        createdAt: new Date().toISOString(),
        cashier: user?.name || user?.email,
        note: note || undefined,
        items: cart.map((i) => ({
          name: i.product.name,
          qty: i.qty,
          modifiers: i.modifiers,
          note: i.note,
        })),
      });

      toast.success(`🍳 Đã lưu & gửi bếp ${tableName} (#${orderCode})`, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      resetCart();
      if (selectedTable) nav('/tables');
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSubmitting(false);
    }
  };

  const openPayModal = (m: PayMethod = 'CASH') => {
    if (!cart.length && !existingTableOrder) return toast.info('Giỏ hàng đang trống');
    setMethod(m);
    setCashGiven(grandTotalWithExisting);
    setQrOrder(null);
    setPayOpen(true);
  };

  const saveOffline = async (payMethod: PayMethod, paidAmt: number) => {
    const clientId = uuid();
    const code = `OFF-${clientId.slice(0, 6).toUpperCase()}`;
    await queueOrder({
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
      note: note || undefined,
      payments: paidAmt > 0 ? [{ method: payMethod, amount: Math.min(total, paidAmt) }] : [],
      createdAt: new Date().toISOString(),
    });
    const rec = buildReceipt(code, paidAmt, payMethod, true);
    setLastReceipt(rec);
    if (autoPrint) printReceipt(rec);
    toast.info('Đang ngoại tuyến — đã lưu đơn vào hàng đợi đồng bộ');
    resetCart();
  };

  const handleCheckout = async () => {
    if (!cart.length && !existingTableOrder) return;
    if (method === 'DEBT' && !customerId) {
      return toast.error('Vui lòng chọn khách hàng để ghi công nợ');
    }

    const payTargetTotal = grandTotalWithExisting;
    const paidAmt = method === 'CASH' ? Math.max(0, cashGiven) : method === 'DEBT' ? 0 : payTargetTotal;

    if (!navigator.onLine && !standaloneMode) {
      if (method === 'VIETQR') return toast.error('VietQR cần kết nối mạng');
      await saveOffline(method, paidAmt);
      return;
    }

    setSubmitting(true);
    try {
      let targetOrderId = '';
      let targetOrderCode = '';

      if (existingTableOrder) {
        if (cart.length > 0) {
          await api.post(`/orders/${existingTableOrder.id}/items`, {
            items: mapCartItemsPayload(),
            note: note || undefined,
          });
        }
        targetOrderId = existingTableOrder.id;
        targetOrderCode = existingTableOrder.code;
      } else {
        const orderPayload = {
          clientId: uuid(),
          storeId,
          customerId: customerId || undefined,
          promotionId: promoId || undefined,
          discount: totalDiscount,
          tableId: selectedTable?.id || undefined,
          tableName,
          note: note || undefined,
          items: mapCartItemsPayload(),
        };
        const created = (await api.post('/orders', orderPayload)).data as { id: string; code: string };
        targetOrderId = created.id;
        targetOrderCode = created.code;

        if (selectedTable) {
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
          tableName,
          actorName: user?.name || user?.phone,
          itemCount: cart.reduce((s, i) => s + i.qty, 0),
        });
      }

      if (method === 'VIETQR') {
        const qr = (await api.post(`/orders/${targetOrderId}/vietqr`, {})).data as VietQrInfo;
        setQrOrder({ id: targetOrderId, code: targetOrderCode, qr });
        setSubmitting(false);
        return;
      }

      if (method === 'DEBT') {
        await api.post(`/orders/${targetOrderId}/pay`, { method: 'DEBT', amount: payTargetTotal });
      } else {
        await api.post(`/orders/${targetOrderId}/pay`, { method, amount: Math.min(payTargetTotal, paidAmt) });
      }

      const rec = buildReceipt(targetOrderCode, paidAmt, method);
      setLastReceipt(rec);
      if (autoPrint) printReceipt(rec);
      announcePayment(payTargetTotal);
      alertPaymentReceived({
        orderId: targetOrderId,
        orderCode: targetOrderCode,
        amount: payTargetTotal,
        method,
        tableName,
        bankAccountNo: getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      toast.success(`Thanh toán thành công đơn ${targetOrderCode}`, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      resetCart();
    } catch (e) {
      const axErr = e as { message?: string; response?: unknown };
      if (!axErr.response && method !== 'VIETQR') {
        await saveOffline(method, paidAmt);
      } else {
        toast.error(errMsg(e));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const confirmQrManually = async () => {
    if (!qrOrder) return;
    setSubmitting(true);
    const payAmt = qrOrder.qr.amount || grandTotalWithExisting;
    try {
      await api.post(`/orders/${qrOrder.id}/pay`, { method: 'VIETQR', amount: payAmt });
      const rec = buildReceipt(qrOrder.code, payAmt, 'VIETQR');
      setLastReceipt(rec);
      if (autoPrint) printReceipt(rec);
      announcePayment(payAmt);
      alertPaymentReceived({
        orderId: qrOrder.id,
        orderCode: qrOrder.code,
        amount: payAmt,
        method: 'VIETQR',
        tableName,
        bankAccountNo: qrOrder.qr.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      toast.success(`Đã nhận ${money(payAmt)} chuyển khoản VietQR — đơn ${qrOrder.code}`, { skipNotif: true });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      resetCart();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSubmitting(false);
    }
  };

  const payTargetTotal = grandTotalWithExisting;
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

  return (
    <div className="grid min-h-[calc(100vh-6rem)] grid-cols-1 gap-4 pb-16 lg:h-[calc(100vh-5.5rem)] lg:grid-cols-12 lg:pb-0">
      {/* Left: Product catalog */}
      <div className="flex min-h-0 flex-col lg:col-span-7 xl:col-span-8">
        {scanMode && (
          <div className="mb-2 flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
            <span>📷 <b>Chế độ Quét mã vạch đang bật</b> — Quét barcode hoặc gõ mã (VD: 8936100100011) rồi nhấn Enter</span>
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

        <form onSubmit={handleBarcodeSubmit} className="mb-3 flex gap-2">
          <input
            ref={searchRef}
            className="input flex-1"
            placeholder="Quét mã vạch (Enter) hoặc tìm tên món / SKU..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <button type="submit" className="btn-outline whitespace-nowrap">📷 Quét / Tìm</button>
          {lastReceipt && (
            <button
              type="button"
              className="btn-outline whitespace-nowrap"
              onClick={() => printReceipt(lastReceipt)}
              title="In lại hoá đơn vừa bán"
            >
              🖨️ In lại
            </button>
          )}
        </form>

        {/* Category pills */}
        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              !catId ? 'bg-brand-500 text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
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
                catId === c.id ? 'bg-brand-500 text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
              }`}
              onClick={() => setCatId(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* Product grid */}
        <div className="grid flex-1 grid-cols-2 content-start gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
          {filteredProducts.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleProductClick(p)}
              className="group relative flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-brand-400 hover:shadow active:scale-[0.98]"
            >
              <div>
                {p.imageUrl ? (
                  <img src={p.imageUrl} alt={p.name} className="mb-2 h-24 w-full rounded-lg object-cover" />
                ) : (
                  <div className="mb-2 flex h-14 w-full items-center justify-center rounded-lg bg-gradient-to-br from-brand-50 to-orange-50 text-2xl">
                    {p.isTimed ? '⏱️' : p.categoryId === 'cat-drink' ? '🍺' : p.categoryId === 'cat-hotpot' ? '🍲' : p.categoryId === 'cat-side' ? '🥗' : '🥩'}
                  </div>
                )}
                <div className="line-clamp-2 text-sm font-semibold text-slate-800 group-hover:text-brand-700">{p.name}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {p.sku && <span className="text-[10px] text-slate-400">{p.sku}</span>}
                  {p.isTimed && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                      Tính giờ
                    </span>
                  )}
                  {!!p.modifiers?.length && (
                    <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-medium text-brand-700">
                      +Topping
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="font-bold text-brand-600">{money(p.price)}</span>
                <span className="text-[11px] text-slate-400">/{p.unit || 'Đĩa'}</span>
              </div>
            </button>
          ))}
          {!filteredProducts.length && (
            <div className="col-span-full py-12 text-center text-sm text-slate-400">
              Không tìm thấy món nào
            </div>
          )}
        </div>
      </div>

      {/* Right: Cart & Checkout */}
      <div className="card flex min-h-0 flex-col p-3 lg:col-span-5 xl:col-span-4">
        <div className="mb-2 flex items-center justify-between gap-2 border-b pb-2">
          <h2 className="font-bold text-slate-800">
            Đơn hàng ({cart.reduce((s, i) => s + (i.isTimed ? 1 : i.qty), 0)})
          </h2>
          <div className="flex items-center gap-2">
            <select
              className="input w-36 py-1 text-xs font-semibold text-slate-700"
              value={selectedTableId}
              onChange={(e) => setSelectedTableId(e.target.value)}
              title="Chọn bàn / phòng phục vụ"
            >
              <option value="">🛍️ Mang về</option>
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.status === 'OCCUPIED' ? '🔴 ' : '🟢 '}
                  {t.name} ({t.area})
                </option>
              ))}
            </select>
            {cart.length > 0 && (
              <button type="button" className="whitespace-nowrap text-xs text-red-600 hover:underline" onClick={() => setCart([])}>
                Xoá
              </button>
            )}
          </div>
        </div>

        {/* Existing Table Order Banner */}
        {existingTableOrder && (
          <div className="mb-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs">
            <div className="flex items-center justify-between font-bold text-amber-900">
              <span>🍽️ {selectedTable?.name} • #{existingTableOrder.code}</span>
              <span className="text-brand-700">{money(existingTableOrder.total)}</span>
            </div>
            <div className="mt-0.5 text-amber-700">
              Đang có {existingTableOrder.items.length} món đã gọi. Món mới thêm sẽ gộp vào đơn này!
            </div>
          </div>
        )}

        {/* Customer & Promo */}
        <div className="mb-2 grid grid-cols-2 gap-2">
          <select className="input py-1.5 text-xs" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Khách lẻ</option>
            {(customers || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.phone ? `(${c.phone})` : ''}
              </option>
            ))}
          </select>
          <select className="input py-1.5 text-xs" value={promoId} onChange={(e) => setPromoId(e.target.value)}>
            <option value="">-- Khuyến mãi --</option>
            {(promotions || []).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        {/* Cart items */}
        <div className="flex-1 space-y-2 overflow-y-auto pr-1">
          {!cart.length && (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center text-sm text-slate-400">
              <div>Chọn món bên trái để thêm vào đơn</div>
              {existingTableOrder && (
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-brand-600 hover:underline"
                  onClick={() => openPayModal('CASH')}
                >
                  Hoặc thanh toán ngay đơn #{existingTableOrder.code} ({money(existingTableOrder.total)})
                </button>
              )}
            </div>
          )}
          {cart.map((item, idx) => (
            <div key={item.key} className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-800">
                    {item.product.name}
                    {item.isTimed && (
                      <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                        ⏱️ {item.durationMinutes || Math.round(item.qty * 60)}p {item.timerRunning ? '• Đang chạy' : ''}
                      </span>
                    )}
                  </div>
                  {!!item.modifiers.length && (
                    <div className="mt-0.5 text-[11px] text-brand-700">
                      + {item.modifiers.map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name)).join(', ')}
                    </div>
                  )}
                  {item.note && (
                    <div className="mt-0.5 text-[11px] italic text-slate-500">📝 {item.note}</div>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="rounded border bg-white px-1.5 py-0.5 text-xs text-slate-600 hover:border-brand-400 hover:text-brand-600"
                    onClick={() => openEditCartItem(item)}
                    title={item.isTimed ? 'Chỉnh giờ / làm tròn' : 'Chọn topping & ghi chú bếp'}
                  >
                    {item.isTimed ? '⏱️' : '📝'}
                  </button>
                  <button
                    type="button"
                    className="text-slate-400 hover:text-red-600"
                    onClick={() => setCart((c) => c.filter((_, i) => i !== idx))}
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2">
                {item.isTimed ? (
                  <button
                    type="button"
                    className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800"
                    onClick={() => openEditCartItem(item)}
                  >
                    {item.qty} giờ (Làm tròn {item.roundMinutes || 15}p)
                  </button>
                ) : (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="h-6 w-6 rounded border bg-white text-center font-bold hover:bg-slate-100"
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
                      type="number"
                      min={1}
                      className="w-11 rounded border bg-white py-0.5 text-center text-xs font-semibold"
                      value={item.qty}
                      onChange={(e) =>
                        setCart((c) =>
                          c.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="h-6 w-6 rounded border bg-white text-center font-bold hover:bg-slate-100"
                      onClick={() => setCart((c) => c.map((x, i) => (i === idx ? { ...x, qty: x.qty + 1 } : x)))}
                    >
                      +
                    </button>
                  </div>
                )}
                <span className="text-xs text-slate-500">{money(itemUnitPrice(item))}</span>
                <span className="w-24 text-right font-bold text-slate-900">
                  {money(itemLineTotal(item))}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Totals & Action Buttons */}
        <div className="mt-2 space-y-1.5 border-t pt-2 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Món mới thêm</span>
            <span>{money(subtotal)}</span>
          </div>
          {existingTableOrder && (
            <div className="flex justify-between text-amber-700">
              <span>Đã gọi trước ({selectedTable?.name})</span>
              <span>{money(existingTableOrder.total)}</span>
            </div>
          )}
          {promoDiscount > 0 && (
            <div className="flex justify-between text-emerald-600">
              <span>KM ({selectedPromo?.name})</span>
              <span>-{money(promoDiscount)}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span>Giảm thêm</span>
            <input
              type="number"
              min={0}
              className="input w-28 py-1 text-right text-xs"
              value={manualDiscount}
              onChange={(e) => setManualDiscount(Math.max(0, Number(e.target.value)))}
            />
          </div>
          <div className="flex justify-between pt-1 text-lg font-extrabold text-slate-900">
            <span>TỔNG CỘNG</span>
            <span className="text-brand-600">{money(grandTotalWithExisting)}</span>
          </div>
          <input
            className="input py-1.5 text-xs"
            placeholder="Ghi chú chung cho bếp / thu ngân..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          {/* Primary mSeller Actions: Save & Send Kitchen OR Pay Now */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              className="btn bg-amber-500 py-2.5 text-sm font-bold text-white hover:bg-amber-600"
              disabled={!cart.length || submitting}
              onClick={handleSaveAndSendKitchen}
            >
              🍳 Lưu &amp; Gửi bếp
            </button>
            <button
              type="button"
              className="btn-primary py-2.5 text-sm font-bold"
              disabled={(!cart.length && !existingTableOrder) || submitting}
              onClick={() => openPayModal('CASH')}
            >
              💳 Thanh toán ngay
            </button>
          </div>
          <button
            type="button"
            className="btn w-full bg-indigo-600 py-2 text-sm font-bold text-white hover:bg-indigo-700"
            disabled={(!cart.length && !existingTableOrder) || submitting}
            onClick={() => openPayModal('VIETQR')}
          >
            📱 Quét VietQR (Động / Tĩnh) — MB Bank
          </button>
        </div>
      </div>

      {/* Modifier / Topping & Kitchen Note Modal */}
      <Modal
        open={!!modModal}
        onClose={() => setModModal(null)}
        title={modModal ? `📝 Tùy chọn & Ghi chú — ${modModal.product.name}` : ''}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setModModal(null)}>Huỷ</button>
            <button type="button" className="btn-primary" onClick={confirmModifierModal}>
              {modModal?.editKey ? 'Cập nhật món' : 'Thêm vào đơn'}
            </button>
          </>
        }
      >
        {modModal && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3 text-sm">
              <span>Giá gốc: <b>{money(modModal.product.price)}</b></span>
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
                        <span>{picked ? '✓ ' : ''}{mod.name}</span>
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

      {/* Timed Service Modal */}
      <Modal
        open={!!timedModal}
        onClose={() => setTimedModal(null)}
        title={timedModal ? `⏱️ Dịch vụ tính giờ — ${timedModal.product.name}` : ''}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setTimedModal(null)}>Huỷ</button>
            <button type="button" className="btn-primary" onClick={confirmTimedModal}>
              {timedModal?.editKey ? 'Cập nhật thời gian' : 'Bắt đầu / Thêm vào đơn'}
            </button>
          </>
        }
      >
        {timedModal && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl bg-amber-50 p-3 border border-amber-200">
              <div>
                <div className="text-sm font-bold text-amber-900">{timedModal.product.name}</div>
                <div className="text-xs text-amber-700">Đơn giá: <b>{money(timedModal.product.price)} / giờ</b></div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-amber-800 border">
                <input
                  type="checkbox"
                  className="accent-brand-500"
                  checked={timedModal.timerRunning}
                  onChange={(e) => setTimedModal((t) => (t ? { ...t, timerRunning: e.target.checked } : null))}
                />
                Bật đồng hồ bấm giờ
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Thời lượng sử dụng (phút)</label>
                <input
                  type="number"
                  min={1}
                  className="input font-bold"
                  value={timedModal.durationMinutes}
                  onChange={(e) =>
                    setTimedModal((t) => (t ? { ...t, durationMinutes: Math.max(1, Number(e.target.value)) } : null))
                  }
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {[30, 60, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="btn-outline px-2 py-0.5 text-[11px]"
                      onClick={() => setTimedModal((t) => (t ? { ...t, durationMinutes: m } : null))}
                    >
                      {m}p
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="label">Làm tròn thời gian</label>
                <select
                  className="input"
                  value={timedModal.roundMinutes}
                  onChange={(e) =>
                    setTimedModal((t) =>
                      t ? { ...t, roundMinutes: Number(e.target.value) as 15 | 30 | 60 } : null,
                    )
                  }
                >
                  <option value={15}>Làm tròn 15 phút</option>
                  <option value={30}>Làm tròn 30 phút</option>
                  <option value={60}>Làm tròn 60 phút</option>
                </select>
              </div>
            </div>

            <div>
              <label className="label">Ghi chú phòng</label>
              <input
                className="input"
                placeholder="VD: Thêm đá, bật điều hòa 22 độ..."
                value={timedModal.note}
                onChange={(e) => setTimedModal((t) => (t ? { ...t, note: e.target.value } : null))}
              />
            </div>

            <div className="rounded-xl bg-brand-50 p-3 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Thời gian sau làm tròn:</span>
                <b>
                  {Math.round(roundTimedHours(timedModal.durationMinutes, timedModal.roundMinutes) * 60)} phút (
                  {roundTimedHours(timedModal.durationMinutes, timedModal.roundMinutes)} giờ)
                </b>
              </div>
              <div className="mt-1 flex justify-between text-base font-extrabold text-brand-600">
                <span>Thành tiền phòng:</span>
                <span>
                  {money(
                    Math.round(
                      roundTimedHours(timedModal.durationMinutes, timedModal.roundMinutes) * timedModal.product.price,
                    ),
                  )}
                </span>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => !submitting && setPayOpen(false)}
        title={qrOrder ? `Quét mã VietQR — Đơn ${qrOrder.code}` : `Thanh toán (${tableName})`}
        width="max-w-lg"
      >
        {qrOrder ? (
          <VietQrPanel
            orderCode={qrOrder.code}
            amount={payTargetTotal}
            qr={qrOrder.qr}
            submitting={submitting}
            onBack={() => setQrOrder(null)}
            onConfirmPaid={confirmQrManually}
          />
        ) : (
          <div className="space-y-4">
            {/* Method tabs */}
            <div className="grid grid-cols-4 gap-2">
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

            <div className="flex items-center justify-between rounded-xl bg-brand-50 p-3 border border-brand-200">
              <span className="text-sm font-medium text-slate-700">Tổng thanh toán</span>
              <span className="text-2xl font-extrabold text-brand-600">{money(payTargetTotal)}</span>
            </div>

            {method === 'CASH' && (
              <div className="space-y-3">
                <div>
                  <label className="label">Khách đưa (VND)</label>
                  <input
                    type="number"
                    className="input text-lg font-bold"
                    value={cashGiven}
                    onChange={(e) => setCashGiven(Number(e.target.value))}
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

            {method === 'VIETQR' && (
              <div className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-800">
                Hỗ trợ cả <b>VietQR Động</b> (tự điền số tiền + nội dung <b>QT&lt;mã đơn&gt;</b>) và <b>VietQR Tĩnh</b> (MB Bank <b>6522082003 — BUI VAN DAT</b>). Khi nhận tiền, Loa Heo Vàng tự động phát tiếng <b>TING!</b> và đọc số tiền!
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

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-outline" onClick={() => setPayOpen(false)}>Huỷ</button>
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
    </div>
  );
}
