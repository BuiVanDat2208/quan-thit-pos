import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, listOf } from '../lib/api';
import { fmt, money, numInputDisplay, parseNumericText } from '../lib/format';
import { isOpenTakeaway, getLocalDefaultBankAccountNo, LocalDiningTable, LocalOrder } from '../lib/localDb';
import { alertPaymentReceived, alertTableEvent } from '../lib/notify';
import { broadcastLocalEvent } from '../lib/realtimeBus';
import { PaymentReceived } from '../lib/socket';
import { announcePayment } from '../lib/speech';
import { useAuth, useSettings } from '../store/auth';
import Modal from '../components/Modal';
import PaidBillModal, { PaidBillData } from '../components/PaidBillModal';
import { printReceipt, ReceiptData } from '../components/Receipt';
import VietQrPanel, { VietQrInfo } from '../components/VietQrPanel';
import { toast } from '../components/Toast';

interface EnrichedTable extends LocalDiningTable {
  status: 'EMPTY' | 'OCCUPIED';
  activeOrder?: LocalOrder | null;
}

type PayMethod = 'CASH' | 'VIETQR' | 'CARD' | 'DEBT';

function formatElapsed(since?: string | null, nowMs = Date.now()): string {
  if (!since) return '0p';
  const mins = Math.max(1, Math.floor((nowMs - new Date(since).getTime()) / 60000));
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}g ${String(m).padStart(2, '0')}p`;
}

export default function Tables() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { storeId, user, standaloneMode } = useAuth();
  const { autoPrint } = useSettings();

  const [viewTab, setViewTab] = useState<'tables' | 'takeaway'>(
    searchParams.get('tab') === 'takeaway' ? 'takeaway' : 'tables',
  );
  const [nowMs, setNowMs] = useState(Date.now());
  const [activeTableId, setActiveTableId] = useState<string | null>(searchParams.get('tableId'));

  // Payment modal for a takeaway order
  const [takeawayPayOrder, setTakeawayPayOrder] = useState<LocalOrder | null>(null);
  const [takeawayPayMethod, setTakeawayPayMethod] = useState<PayMethod>('CASH');
  const [takeawayCashGiven, setTakeawayCashGiven] = useState(0);
  const [takeawayDiscountType, setTakeawayDiscountType] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [takeawayDiscountVal, setTakeawayDiscountVal] = useState(0);
  const [takeawaySurcharge, setTakeawaySurcharge] = useState(0);
  const [takeawaySurchargeNote, setTakeawaySurchargeNote] = useState('');
  const [takeawayQrInfo, setTakeawayQrInfo] = useState<VietQrInfo | null>(null);
  const [takeawayPaying, setTakeawayPaying] = useState(false);

  // View Takeaway Order Detail modal (tap card to see all items + add items)
  const [detailTakeawayOrder, setDetailTakeawayOrder] = useState<LocalOrder | null>(null);

  // Edit Takeaway Recipient Info modal
  const [editRecipientOrder, setEditRecipientOrder] = useState<LocalOrder | null>(null);
  const [recipientForm, setRecipientForm] = useState({
    recipientName: '',
    recipientPhone: '',
    pickupNote: '',
    packagingNote: '',
  });
  const [savingRecipient, setSavingRecipient] = useState(false);

  // Add Outdoor Table modal
  const [addOpen, setAddOpen] = useState(false);
  const [newTable, setNewTable] = useState({
    name: '',
    seats: 4,
  });

  // Sub-modals for occupied table actions
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSelectedIds, setMergeSelectedIds] = useState<string[]>([]);

  const [splitOpen, setSplitOpen] = useState(false);
  const [splitTargetId, setSplitTargetId] = useState('');
  const [splitQtyMap, setSplitQtyMap] = useState<Record<string, number>>({});

  // Payment modal directly on table
  const [payOpen, setPayOpen] = useState(false);
  const [payOrderSnapshot, setPayOrderSnapshot] = useState<{
    order: LocalOrder;
    tableName: string;
  } | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod>('CASH');
  const [cashGiven, setCashGiven] = useState(0);
  const [tableDiscountType, setTableDiscountType] = useState<'AMOUNT' | 'PERCENT'>('AMOUNT');
  const [tableDiscountVal, setTableDiscountVal] = useState(0);
  const [tableSurcharge, setTableSurcharge] = useState(0);
  const [tableSurchargeNote, setTableSurchargeNote] = useState('');
  const [qrInfo, setQrInfo] = useState<VietQrInfo | null>(null);
  const [paying, setPaying] = useState(false);

  // Paid Bill Success Modal (for table & takeaway VietQR / Cash / Card payments)
  const [paidBill, setPaidBill] = useState<PaidBillData | null>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const { data: tablesData, isLoading } = useQuery({
    queryKey: ['tables', storeId],
    refetchInterval: standaloneMode ? false : 5000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const res = (await api.get('/tables')).data;
      return listOf<EnrichedTable>(res);
    },
  });

  const { data: takeawayData, isLoading: takeawayLoading } = useQuery({
    queryKey: ['takeaway-orders', storeId],
    refetchInterval: standaloneMode ? false : 5000,
    refetchOnWindowFocus: 'always',
    queryFn: async () => listOf<LocalOrder>((await api.get('/orders/takeaway')).data).filter(isOpenTakeaway),
  });

  // A payment on another device can complete while this sheet is open.
  useEffect(() => {
    if (!takeawayPayOrder || !takeawayData || takeawayPaying) return;
    const current = takeawayData.find(o => o.id === takeawayPayOrder.id);
    if (!current || current.total !== takeawayPayOrder.total || current.paid !== takeawayPayOrder.paid) {
      setTakeawayPayOrder(null);
      setTakeawayQrInfo(null);
      toast.info('Đơn đã thay đổi trên thiết bị khác. Danh sách đã cập nhật.');
    }
  }, [takeawayData, takeawayPayOrder, takeawayPaying]);

  const tables = tablesData || [];
  const takeawayOrders = takeawayData || [];

  const selectedTable = useMemo(
    () => tables.find((t) => t.id === activeTableId) || null,
    [tables, activeTableId],
  );

  // Sync ?tableId and ?tab query params if opened from Dashboard / Layout
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'takeaway') {
      setViewTab('takeaway');
    } else if (tabParam === 'tables') {
      setViewTab('tables');
    }
    const qId = searchParams.get('tableId');
    if (qId && tables.some((t) => t.id === qId)) {
      setViewTab('tables');
      setActiveTableId(qId);
    }
  }, [searchParams, tables]);

  const closePanel = () => {
    setActiveTableId(null);
    if (searchParams.has('tableId')) {
      searchParams.delete('tableId');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const occupiedCount = tables.filter((t) => t.status === 'OCCUPIED').length;
  const emptyTables = tables.filter((t) => t.status === 'EMPTY');
  const otherOccupiedTables = tables.filter((t) => t.status === 'OCCUPIED' && t.id !== selectedTable?.id);

  // Mutations
  const createTableMut = useMutation({
    mutationFn: async () => {
      return (
        await api.post('/tables', {
          name: newTable.name.trim(),
          area: 'Ngoài sân',
          seats: Number(newTable.seats || 4),
          isTimedRoom: false,
        })
      ).data;
    },
    onSuccess: (created: EnrichedTable) => {
      const createdName = created?.name || newTable.name.trim();
      const createdSeats = created?.seats || Number(newTable.seats || 4);
      alertTableEvent({
        kind: 'created',
        tableId: created?.id,
        tableName: createdName,
        area: 'Ngoài sân',
        seats: createdSeats,
      });
      broadcastLocalEvent('table.created', {
        storeId: storeId || undefined,
        tableId: created?.id,
        tableName: createdName,
        area: 'Ngoài sân',
        seats: createdSeats,
        at: new Date().toISOString(),
      });
      setAddOpen(false);
      setNewTable({ name: '', seats: 4 });
      qc.invalidateQueries({ queryKey: ['tables'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const kitchenMut = useMutation({
    mutationFn: async (tbl: EnrichedTable) => (await api.post(`/tables/${tbl.id}/kitchen`, {})).data,
    onSuccess: (_data, tbl) => {
      toast.success(`🍳 Đã gửi bếp cho ${tbl.name}`);
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const transferMut = useMutation({
    mutationFn: async () =>
      (await api.post(`/tables/${selectedTable?.id}/transfer`, { targetTableId: transferTargetId })).data,
    onSuccess: () => {
      toast.success('🔀 Đã chuyển bàn thành công');
      setTransferOpen(false);
      setActiveTableId(transferTargetId);
      setTransferTargetId('');
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const mergeMut = useMutation({
    mutationFn: async () =>
      (await api.post(`/tables/${selectedTable?.id}/merge`, { sourceTableIds: mergeSelectedIds })).data,
    onSuccess: () => {
      toast.success('🔗 Đã gộp bàn thành công');
      setMergeOpen(false);
      setMergeSelectedIds([]);
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const splitMut = useMutation({
    mutationFn: async () => {
      const ord = selectedTable?.activeOrder;
      if (!ord) throw new Error('Không có đơn hàng');
      const items = ord.items
        .map((it) => ({
          orderItemId: it.id,
          productId: it.productId,
          qty: Number(splitQtyMap[it.id] || 0),
        }))
        .filter((x) => x.qty > 0);
      if (!items.length) throw new Error('Vui lòng chọn số lượng món cần tách');
      return (
        await api.post(`/tables/${selectedTable?.id}/split`, {
          targetTableId: splitTargetId || undefined,
          items,
        })
      ).data;
    },
    onSuccess: () => {
      toast.success('✂️ Đã tách bàn / chia bill thành công');
      setSplitOpen(false);
      setSplitQtyMap({});
      setSplitTargetId('');
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handlePrintProvisional = (tbl: EnrichedTable) => {
    const ord = tbl.activeOrder;
    if (!ord) return;
    printReceipt({
      code: ord.code,
      createdAt: ord.createdAt,
      cashier: user?.name || user?.email,
      tableName: tbl.name,
      customerName: ord.customer?.name,
      items: ord.items.map((it) => ({
        name: it.productName || it.product?.name || it.name || 'Món ăn',
        qty: it.qty,
        price: it.price,
        discount: it.discount,
        modifiers: it.modifiers,
        note: it.note,
      })),
      subtotal: ord.subtotal,
      discount: ord.discount,
      total: ord.total,
      paid: ord.paid,
      isProvisional: true,
    });
  };

  const updateOrderItemsMut = useMutation({
    mutationFn: async ({
      orderId,
      items,
    }: {
      orderId: string;
      items: LocalOrder['items'];
    }) => {
      const res = await api.patch(`/orders/${orderId}`, {
        items: items.map((it) => ({
          id: it.id,
          productId: it.productId,
          productName: it.productName || it.product?.name || it.name || 'Món ăn',
          qty: it.qty,
          price: it.price,
          discount: it.discount || 0,
          note: it.note || '',
          modifiers: it.modifiers || [],
          sentToKitchen: Boolean(it.sentToKitchen),
        })),
      });
      return res.data as LocalOrder;
    },
    onSuccess: (updated) => {
      // Cập nhật cache ngay lập tức để tổng tiền & danh sách món đổi mượt mà không bị trễ
      qc.setQueryData<EnrichedTable[]>(['tables'], (prev) =>
        prev
          ? prev.map((t) => {
              if (t.activeOrder?.id !== updated.id && t.activeOrderId !== updated.id) return t;
              if (!updated.items?.length || updated.status === 'CANCELLED') {
                return { ...t, status: 'EMPTY', activeOrderId: null, activeOrder: null };
              }
              return { ...t, activeOrder: updated };
            })
          : prev,
      );
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      if (detailTakeawayOrder && detailTakeawayOrder.id === updated.id) {
        if (!updated.items?.length || updated.status === 'CANCELLED') {
          setDetailTakeawayOrder(null);
        } else {
          setDetailTakeawayOrder(updated);
        }
      }
      if (selectedTable?.activeOrder?.id === updated.id) {
        if (!updated.items?.length || updated.status === 'CANCELLED') {
          setActiveTableId(null);
        }
      }
      toast.success('Đã cập nhật món & tổng tiền');
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const handleAdjustOrderItem = (
    targetOrder: LocalOrder,
    itemId: string,
    delta: number,
  ) => {
    if (updateOrderItemsMut.isPending) return;
    const nextItems = targetOrder.items
      .map((it) => (it.id === itemId ? { ...it, qty: it.qty + delta } : it))
      .filter((it) => it.qty > 0);
    updateOrderItemsMut.mutate({ orderId: targetOrder.id, items: nextItems });
  };

  const openPaymentModal = (tbl: EnrichedTable) => {
    const ord = tbl.activeOrder;
    if (!ord) return;
    setPayOrderSnapshot({ order: ord, tableName: tbl.name });
    setPayMethod('CASH');
    const initType = ord.discountType === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
    setTableDiscountType(initType);
    setTableDiscountVal(initType === 'PERCENT' ? Number(ord.discountPercent || 0) : Number(ord.discount || 0));
    setTableSurcharge(Number(ord.surcharge || 0));
    setTableSurchargeNote(String(ord.surchargeNote || ''));
    setCashGiven(Math.max(0, ord.total - ord.paid));
    setQrInfo(null);
    setPayOpen(true);
  };

  const computeDiscountedRemain = (
    ord: LocalOrder | null | undefined,
    mode: 'AMOUNT' | 'PERCENT',
    val: number,
    surchargeAmt = 0,
  ) => {
    if (!ord) return { discountAmt: 0, surcharge: 0, finalTotal: 0, remain: 0 };
    const sub = Number(ord.subtotal || ord.total || 0);
    const discountAmt =
      mode === 'PERCENT'
        ? Math.min(sub, Math.round((sub * Math.min(100, Math.max(0, val))) / 100))
        : Math.min(sub, Math.max(0, Math.round(val)));
    const surcharge = Math.max(0, Math.round(Number(surchargeAmt || 0)));
    const finalTotal = Math.max(0, sub - discountAmt + surcharge);
    const remain = Math.max(0, finalTotal - Number(ord.paid || 0));
    return { discountAmt, surcharge, finalTotal, remain };
  };

  const startVietQr = async () => {
    const ord = selectedTable?.activeOrder;
    if (!ord) return;
    const { discountAmt, surcharge, remain } = computeDiscountedRemain(ord, tableDiscountType, tableDiscountVal, tableSurcharge);
    setPaying(true);
    try {
      const qr = (
        await api.post(`/orders/${ord.id}/vietqr`, {
          discountType: tableDiscountType,
          discountPercent: tableDiscountType === 'PERCENT' ? tableDiscountVal : undefined,
          discount: discountAmt,
          surcharge,
          surchargeNote: tableSurchargeNote.trim() || undefined,
          amount: remain,
        })
      ).data as VietQrInfo;
      setQrInfo(qr);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setPaying(false);
    }
  };

  const buildOrderReceipt = (
    ord: LocalOrder,
    placeLabel: string,
    method: PayMethod,
    remain: number,
    cashGivenAmt: number,
    isTakeaway: boolean,
  ): ReceiptData => ({
    code: ord.code,
    createdAt: ord.createdAt || new Date().toISOString(),
    cashier: user?.name || user?.email,
    tableName: placeLabel,
    orderType: isTakeaway ? 'TAKEAWAY' : 'DINE_IN',
    takeawayCode: isTakeaway ? ord.takeawayCode : undefined,
    recipientName: isTakeaway ? ord.recipientName : undefined,
    recipientPhone: isTakeaway ? ord.recipientPhone : undefined,
    pickupNote: isTakeaway ? ord.pickupNote : undefined,
    packagingNote: isTakeaway ? ord.packagingNote : undefined,
    customerName: ord.customer?.name,
    items: ord.items.map((it) => ({
      name: it.productName || it.product?.name || it.name || 'Món ăn',
      qty: it.qty,
      price: it.price,
      discount: it.discount,
      modifiers: it.modifiers,
      note: it.note,
    })),
    subtotal: ord.subtotal,
    discount: ord.discount,
    surcharge: ord.surcharge,
    surchargeNote: ord.surchargeNote,
    total: ord.total,
    paid: method === 'CASH' ? Math.max(remain, cashGivenAmt) : remain,
    change: method === 'CASH' ? Math.max(0, cashGivenAmt - remain) : 0,
    method,
  });

  const finishTablePayment = async (methodOverride?: PayMethod) => {
    const tbl = selectedTable;
    const ord = tbl?.activeOrder;
    if (!tbl || !ord) return;
    const m = methodOverride || payMethod;
    const { discountAmt, surcharge, finalTotal, remain } = computeDiscountedRemain(ord, tableDiscountType, tableDiscountVal, tableSurcharge);
    if (paying) return;
    if (m === 'CASH' && cashGiven < remain) return toast.error('Tiền khách đưa chưa đủ.');
    setPaying(true);
    try {
      const result = await api.post<LocalOrder>(`/orders/${ord.id}/pay`, {
        settle: true,
        expectedTotal: m === "VIETQR" ? undefined : ord.total,
        method: m,
        amount: remain,
        discountType: tableDiscountType,
        discountPercent: tableDiscountType === 'PERCENT' ? tableDiscountVal : undefined,
        discount: discountAmt,
        surcharge,
        surchargeNote: tableSurchargeNote.trim() || undefined,
      });
      if (result.data.status !== 'PAID') throw new Error('Bàn chưa được thanh toán hết.');
      const rec = buildOrderReceipt({ ...ord, discount: discountAmt, surcharge, surchargeNote: tableSurchargeNote.trim() || undefined, total: finalTotal }, tbl.name, m, remain, cashGiven, false);
      const itemCount = ord.items.reduce((s, it) => s + Number(it.qty || 1), 0);
      announcePayment(remain, undefined, false, ord.id);
      alertPaymentReceived({
        orderId: ord.id,
        orderCode: ord.code,
        amount: remain,
        method: m,
        tableName: tbl.name,
        bankAccountNo: qrInfo?.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      if (autoPrint) {
        printReceipt(rec);
      }
      const billData: PaidBillData | null =
        m !== 'DEBT'
          ? {
              orderCode: ord.code,
              orderType: 'DINE_IN',
              tableName: tbl.name,
              amount: remain,
              paid: rec.paid,
              change: rec.change,
              method: m,
              bankName: qrInfo?.bankAccount?.bankName,
              accountNo: qrInfo?.bankAccount?.accountNo,
              accountName: qrInfo?.bankAccount?.accountName,
              paidAt: new Date().toISOString(),
              itemCount,
              cashier: user?.name || user?.phone || user?.email,
              receipt: rec,
            }
          : null;
      setPayOpen(false);
      setQrInfo(null);
      closePanel();
      qc.invalidateQueries({ queryKey: ['tables'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      if (billData) setPaidBill(billData);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setPaying(false);
    }
  };

  const takeawayKitchenMut = useMutation({
    mutationFn: async (ord: LocalOrder) => (await api.post(`/orders/${ord.id}/kitchen`, {})).data,
    onSuccess: (_data, ord) => {
      toast.success(`🍳 Đã gửi bếp đơn Mang về #${ord.takeawayCode || ord.code}`);
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const openEditRecipientModal = (ord: LocalOrder) => {
    setEditRecipientOrder(ord);
    setRecipientForm({
      recipientName: ord.recipientName || '',
      recipientPhone: ord.recipientPhone || '',
      pickupNote: ord.pickupNote || '',
      packagingNote: ord.packagingNote || '',
    });
  };

  const handleSaveRecipient = async (e: FormEvent) => {
    e.preventDefault();
    if (!editRecipientOrder) return;
    setSavingRecipient(true);
    try {
      await api.patch(`/orders/${editRecipientOrder.id}`, {
        recipientName: recipientForm.recipientName.trim(),
        recipientPhone: recipientForm.recipientPhone.trim(),
        pickupNote: recipientForm.pickupNote.trim(),
        packagingNote: recipientForm.packagingNote.trim(),
      });
      toast.success('✅ Đã cập nhật thông tin người nhận');
      setEditRecipientOrder(null);
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setSavingRecipient(false);
    }
  };

  const openTakeawayPayModal = (ord: LocalOrder) => {
    setTakeawayPayOrder(ord);
    setTakeawayPayMethod('CASH');
    const initType = ord.discountType === 'PERCENT' ? 'PERCENT' : 'AMOUNT';
    setTakeawayDiscountType(initType);
    setTakeawayDiscountVal(initType === 'PERCENT' ? Number(ord.discountPercent || 0) : Number(ord.discount || 0));
    setTakeawaySurcharge(Number(ord.surcharge || 0));
    setTakeawaySurchargeNote(String(ord.surchargeNote || ''));
    setTakeawayCashGiven(Math.max(0, ord.total - Number(ord.paid || 0)));
    setTakeawayQrInfo(null);
  };

  const startTakeawayVietQr = async () => {
    if (!takeawayPayOrder) return;
    const { discountAmt, surcharge, remain } = computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, takeawayDiscountVal, takeawaySurcharge);
    if (takeawayPaying) return;
    if (remain <= 0) return toast.error('Không còn tiền cần chuyển khoản.');
    setTakeawayPaying(true);
    try {
      const qr = (
        await api.post(`/orders/${takeawayPayOrder.id}/vietqr`, {
          discountType: takeawayDiscountType,
          discountPercent: takeawayDiscountType === 'PERCENT' ? takeawayDiscountVal : undefined,
          discount: discountAmt,
          surcharge,
          surchargeNote: takeawaySurchargeNote.trim() || undefined,
          amount: remain,
        })
      ).data as VietQrInfo;
      setTakeawayQrInfo(qr);
    } catch (e) {
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      toast.error(errMsg(e));
    } finally {
      setTakeawayPaying(false);
    }
  };

  const finishTakeawayPayment = async (methodOverride?: PayMethod) => {
    const ord = takeawayPayOrder;
    if (!ord) return;
    const m = methodOverride || takeawayPayMethod;
    const { discountAmt, surcharge, finalTotal, remain } = computeDiscountedRemain(ord, takeawayDiscountType, takeawayDiscountVal, takeawaySurcharge);
    const placeLabel = `Mang về #${ord.takeawayCode || ord.code}`;
    if (takeawayPaying) return;
    if (m === 'CASH' && takeawayCashGiven < remain) return toast.error('Tiền khách đưa chưa đủ.');
    if (m === 'DEBT' && !ord.customerId) return toast.error('Cần chọn khách hàng để ghi nợ.');
    setTakeawayPaying(true);
    try {
      const result = await api.post<LocalOrder>(`/orders/${ord.id}/pay`, {
        expectedTotal: m === "VIETQR" ? undefined : ord.total,
        method: m,
        amount: remain,
        discountType: takeawayDiscountType,
        discountPercent: takeawayDiscountType === 'PERCENT' ? takeawayDiscountVal : undefined,
        discount: discountAmt,
        surcharge,
        surchargeNote: takeawaySurchargeNote.trim() || undefined,
      });
      if (result.data.status !== 'PAID') throw new Error('Đơn chưa được thanh toán hết.');
      // Clear the confirmed ticket before printing or playing an alert, even offline.
      const queryKey = ['takeaway-orders', storeId];
      void qc.cancelQueries({ queryKey, exact: true }, { revert: false });
      qc.setQueryData<LocalOrder[]>(queryKey, rows => rows?.filter(row => row.id !== ord.id));
      setTakeawayPayOrder(null);
      setTakeawayQrInfo(null);
      const rec = buildOrderReceipt({ ...ord, discount: discountAmt, surcharge, surchargeNote: takeawaySurchargeNote.trim() || undefined, total: finalTotal }, placeLabel, m, remain, takeawayCashGiven, true);
      const itemCount = ord.items.reduce((s, it) => s + Number(it.qty || 1), 0);
      announcePayment(remain, undefined, false, ord.id);
      alertPaymentReceived({
        orderId: ord.id,
        orderCode: ord.code,
        amount: remain,
        method: m,
        tableName: placeLabel,
        bankAccountNo: takeawayQrInfo?.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
        actorName: user?.name || user?.phone,
      });
      if (autoPrint) {
        printReceipt(rec);
      }
      const billData: PaidBillData | null =
        m !== 'DEBT'
          ? {
              orderCode: ord.code,
              orderType: 'TAKEAWAY',
              takeawayCode: ord.takeawayCode || ord.code,
              amount: remain,
              paid: rec.paid,
              change: rec.change,
              method: m,
              bankName: takeawayQrInfo?.bankAccount?.bankName,
              accountNo: takeawayQrInfo?.bankAccount?.accountNo,
              accountName: takeawayQrInfo?.bankAccount?.accountName,
              paidAt: new Date().toISOString(),
              itemCount,
              cashier: user?.name || user?.phone || user?.email,
              recipientName: ord.recipientName || ord.customer?.name,
              receipt: rec,
            }
          : null;
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['shift-current'] });
      qc.invalidateQueries({ queryKey: ['report-summary'] });
      qc.invalidateQueries({ queryKey: ['reports'] });
      if (billData) setPaidBill(billData);
    } catch (e) {
      qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
      toast.error(errMsg(e));
    } finally {
      setTakeawayPaying(false);
    }
  };

  // Auto-complete Table VietQR when Socket.IO / Webhook / 2s polling payment.received arrives
  // Dùng payOrderSnapshot để dù table.updated giải phóng bàn trước 1ms thì modal QR vẫn đóng & hiện PaidBillModal 100%!
  useEffect(() => {
    const ord = selectedTable?.activeOrder || payOrderSnapshot?.order || null;
    const tableNameLabel = selectedTable?.name || payOrderSnapshot?.tableName || 'Bàn';
    if (!payOpen || !qrInfo || !ord) return;
    const onPay = (ev: Event) => {
      const p = (ev as CustomEvent<PaymentReceived>).detail;
      if (p.orderId ? p.orderId === ord.id : p.orderCode === ord.code) {
        if (!(p.amount > 0) || (p.method && p.method !== 'VIETQR')) return;
        const remain = p.amount;
        const rec = buildOrderReceipt(ord, tableNameLabel, 'VIETQR', remain, remain, false);
        const itemCount = ord.items.reduce((s, it) => s + Number(it.qty || 1), 0);
        if (!p._announcedByLayout) {
          announcePayment(remain, p.speechText, false, ord.id);
          alertPaymentReceived({
            orderId: ord.id,
            orderCode: ord.code,
            amount: remain,
            method: 'VIETQR',
            tableName: tableNameLabel,
            bankAccountNo: p.bankAccountNo || qrInfo.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
            actorName: p.createdByName || user?.name || user?.phone,
          });
        }
        if (autoPrint) printReceipt(rec);
        const billData: PaidBillData = {
          orderCode: ord.code,
          orderType: 'DINE_IN',
          tableName: tableNameLabel,
          amount: remain,
          paid: remain,
          method: 'VIETQR',
          bankName: qrInfo.bankAccount?.bankName,
          accountNo: qrInfo.bankAccount?.accountNo,
          accountName: qrInfo.bankAccount?.accountName,
          paidAt: p.at || new Date().toISOString(),
          itemCount,
          cashier: user?.name || user?.phone || user?.email,
          receipt: rec,
        };
        setPayOpen(false);
        setQrInfo(null);
        setPayOrderSnapshot(null);
        closePanel();
        qc.invalidateQueries({ queryKey: ['tables'] });
        qc.invalidateQueries({ queryKey: ['orders'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        qc.invalidateQueries({ queryKey: ['shift-current'] });
        qc.invalidateQueries({ queryKey: ['report-summary'] });
        qc.invalidateQueries({ queryKey: ['reports'] });
        setPaidBill(billData);
      }
    };
    window.addEventListener('payment.received', onPay);
    return () => window.removeEventListener('payment.received', onPay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payOpen, qrInfo, selectedTable, payOrderSnapshot, autoPrint]);

  // Auto-complete Takeaway VietQR when Socket.IO / Webhook payment.received arrives
  useEffect(() => {
    const ord = takeawayPayOrder;
    if (!ord || !takeawayQrInfo) return;
    const onPay = (ev: Event) => {
      const p = (ev as CustomEvent<PaymentReceived>).detail;
      if (p.orderId ? p.orderId === ord.id : p.orderCode === ord.code) {
        if (!(p.amount > 0) || (p.method && p.method !== 'VIETQR')) return;
        const remain = p.amount;
        const mvCode = p.takeawayCode || ord.takeawayCode || ord.code;
        const placeLabel = `Mang về #${mvCode}`;
        const rec = buildOrderReceipt(ord, placeLabel, 'VIETQR', remain, remain, true);
        const itemCount = ord.items.reduce((s, it) => s + Number(it.qty || 1), 0);
        if (!p._announcedByLayout) {
          announcePayment(remain, p.speechText, false, ord.id);
          alertPaymentReceived({
            orderId: ord.id,
            orderCode: ord.code,
            amount: remain,
            method: 'VIETQR',
            tableName: placeLabel,
            bankAccountNo: p.bankAccountNo || takeawayQrInfo.bankAccount?.accountNo || getLocalDefaultBankAccountNo(),
            actorName: p.createdByName || user?.name || user?.phone,
          });
        }
        if (autoPrint) printReceipt(rec);
        const billData: PaidBillData = {
          orderCode: ord.code,
          orderType: 'TAKEAWAY',
          takeawayCode: mvCode,
          amount: remain,
          paid: remain,
          method: 'VIETQR',
          bankName: takeawayQrInfo.bankAccount?.bankName,
          accountNo: takeawayQrInfo.bankAccount?.accountNo,
          accountName: takeawayQrInfo.bankAccount?.accountName,
          paidAt: p.at || new Date().toISOString(),
          itemCount,
          cashier: user?.name || user?.phone || user?.email,
          recipientName: ord.recipientName || ord.customer?.name,
          receipt: rec,
        };
        setTakeawayPayOrder(null);
        setTakeawayQrInfo(null);
        qc.invalidateQueries({ queryKey: ['takeaway-orders'] });
        qc.invalidateQueries({ queryKey: ['orders'] });
        qc.invalidateQueries({ queryKey: ['inventory'] });
        qc.invalidateQueries({ queryKey: ['shift-current'] });
        qc.invalidateQueries({ queryKey: ['report-summary'] });
        qc.invalidateQueries({ queryKey: ['reports'] });
        setPaidBill(billData);
      }
    };
    window.addEventListener('payment.received', onPay);
    return () => window.removeEventListener('payment.received', onPay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeawayPayOrder, takeawayQrInfo, autoPrint]);

  const handleAddTableSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!newTable.name.trim()) return toast.error('Vui lòng nhập tên bàn ngoài sân');
    createTableMut.mutate();
  };

  const order = selectedTable?.activeOrder || null;
  const tableDisc = computeDiscountedRemain(order, tableDiscountType, tableDiscountVal, tableSurcharge);
  const remainingAmt = tableDisc.remain;
  const takeawayDisc = computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, takeawayDiscountVal, takeawaySurcharge);
  const takeawayRemainAmt = takeawayDisc.remain;

  return (
    <div className="space-y-4 pb-16 md:pb-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Sơ đồ bàn &amp; mang về</h1>
          <p className="text-xs text-slate-500">
            Đang phục vụ: <b className="text-brand-600">{occupiedCount}</b> / {tables.length} bàn ngoài sân • Trống:{' '}
            <b className="text-emerald-600">{Math.max(0, tables.length - occupiedCount)}</b> • Mang về chờ lấy:{' '}
            <b className="text-amber-600">{takeawayOrders.length}</b>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn bg-amber-100 font-bold text-amber-950 hover:bg-amber-200"
            onClick={() => nav('/pos?mode=takeaway')}
          >
            + Đơn mang về
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setNewTable({ name: `Bàn ${String(tables.length + 1).padStart(2, '0')}`, seats: 4 });
              setAddOpen(true);
            }}
          >
            + Thêm bàn
          </button>
        </div>
      </div>

      {/* Clean 2-Tab View Switcher: 🌿 Ngoài sân vs 🛍️ Đơn Mang về */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => {
            setViewTab('tables');
            searchParams.delete('tab');
            setSearchParams(searchParams, { replace: true });
          }}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            viewTab === 'tables'
              ? 'bg-brand-600 text-white shadow-sm'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span>🌿 Ngoài sân</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              viewTab === 'tables' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {occupiedCount}/{tables.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewTab('takeaway');
            searchParams.set('tab', 'takeaway');
            setSearchParams(searchParams, { replace: true });
          }}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
            viewTab === 'takeaway'
              ? 'bg-amber-500 text-white shadow-sm'
              : 'border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
          }`}
        >
          <span>🛍️ Đơn Mang về</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${
              viewTab === 'takeaway'
                ? 'bg-white text-amber-700'
                : takeawayOrders.length > 0
                  ? 'bg-brand-600 text-white'
                  : 'bg-amber-200/70 text-amber-900'
            }`}
          >
            {takeawayOrders.length}
          </span>
        </button>
      </div>

      {viewTab === 'takeaway' ? (
        /* Dedicated Takeaway Orders View */
        <div className="space-y-3">
          {takeawayLoading ? (
            <div className="card py-12 text-center text-sm text-slate-400">Đang tải danh sách đơn mang về...</div>
          ) : takeawayOrders.length === 0 ? (
            <div className="card flex flex-col items-center justify-center py-12 text-center">
              <div className="text-4xl">🛍️</div>
              <div className="mt-2 text-base font-bold text-slate-800">Chưa có đơn Mang về nào đang chờ lấy</div>
              <p className="mt-1 text-xs text-slate-500">
                Tạo nhanh đơn mang về để in phiếu bếp, theo dõi đóng gói và thanh toán khi khách đến nhận.
              </p>
              <button
                type="button"
                onClick={() => nav('/pos?mode=takeaway')}
                className="btn-primary mt-4 px-5 py-2.5 text-sm font-bold"
              >
                🛍️ + Tạo đơn Mang về ngay
              </button>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {takeawayOrders.map((ord) => {
                const mvCode = ord.takeawayCode || ord.code;
                const itemCount = ord.items.reduce((s, i) => s + Number(i.qty || 1), 0);
                return (
                  <div
                    key={ord.id}
                    onClick={() => setDetailTakeawayOrder(ord)}
                    className="flex cursor-pointer flex-col justify-between rounded-2xl border-2 border-amber-300 bg-white p-4 shadow-sm transition hover:border-brand-400 hover:shadow-md"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-brand-600 px-2.5 py-0.5 font-mono text-sm font-extrabold text-white shadow-sm">
                              #{mvCode}
                            </span>
                            <span className="font-mono text-xs text-slate-400">#{ord.code}</span>
                          </div>
                          <div className="mt-1.5 text-sm font-bold text-slate-900">
                            👤 {ord.recipientName || ord.customer?.name || 'Khách mang về'}
                            {(ord.recipientPhone || ord.customer?.phone) && (
                              <span className="ml-1.5 font-mono text-xs font-semibold text-brand-700">
                                {ord.recipientPhone || ord.customer?.phone}
                              </span>
                            )}
                          </div>
                          {ord.pickupNote && (
                            <div className="mt-0.5 text-xs text-slate-600">🕒 {ord.pickupNote}</div>
                          )}
                        </div>
                        <div className="text-right">
                          <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                            ⏱️ {formatElapsed(ord.createdAt, nowMs)}
                          </span>
                          <div className="mt-1 text-[11px] font-medium">
                            {ord.kitchenSentAt ? (
                              <span className="text-emerald-700">🍳 Đã báo bếp</span>
                            ) : (
                              <span className="text-amber-700">⏳ Chưa báo bếp</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {ord.packagingNote && (
                        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                          <b>📦 Đóng gói:</b> {ord.packagingNote}
                        </div>
                      )}
                      {ord.note && (
                        <div className="mt-1.5 text-xs italic text-slate-500">📝 {ord.note}</div>
                      )}

                      <div className="mt-2.5 max-h-40 space-y-1.5 overflow-y-auto border-t border-slate-100 pt-2 text-xs">
                        {ord.items.map((it) => {
                          const modExtra = (it.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
                          return (
                            <div key={it.id} className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="font-bold text-slate-800">
                                  {it.qty}x {it.productName || it.product?.name || it.name || 'Món ăn'}
                                </span>
                                {!!it.modifiers?.length && (
                                  <div className="text-[11px] text-slate-500">
                                    + {it.modifiers.map((m) => m.name).join(', ')}
                                  </div>
                                )}
                                {it.note && <div className="italic text-brand-700">★ {it.note}</div>}
                              </div>
                              <span className="whitespace-nowrap font-semibold text-slate-700">
                                {money(it.total ?? Math.round(it.qty * (it.price + modExtra) - (it.discount || 0)))}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="mt-3 border-t border-slate-100 pt-2.5">
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="text-xs text-slate-500">{fmt(itemCount)} món</span>
                        <span className="text-lg font-extrabold text-brand-600">{money(ord.total)}</span>
                      </div>
                      <div
                        className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 [&>button]:min-h-11"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="btn-outline px-2 py-2 text-xs font-bold"
                          onClick={() => openEditRecipientModal(ord)}
                        >
                          ✏️ Người nhận
                        </button>
                        <button
                          type="button"
                          className="btn-outline px-2 py-2 text-xs font-bold"
                          onClick={() => nav(`/pos?mode=takeaway&orderId=${ord.id}`)}
                        >
                          Thêm món
                        </button>
                        <button
                          type="button"
                          className="btn bg-amber-100 px-2 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200"
                          disabled={takeawayKitchenMut.isPending}
                          onClick={() => takeawayKitchenMut.mutate(ord)}
                        >
                          Gửi bếp
                        </button>
                        <button
                          type="button"
                          className="btn bg-emerald-600 px-2 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                          onClick={() => openTakeawayPayModal(ord)}
                        >
                          Giao &amp; thu
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full border border-emerald-400 bg-emerald-100" /> Bàn trống (Chạm để gọi món nướng)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full bg-brand-600" /> Đang phục vụ (Chạm để gọi thêm, gửi bếp &amp; thanh toán)
            </span>
          </div>

          {/* Visual Outdoor Table Grid */}
          {isLoading ? (
            <div className="card py-12 text-center text-sm text-slate-400">Đang tải sơ đồ bàn ngoài sân...</div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {tables.map((t) => {
                const occupied = t.status === 'OCCUPIED' && !!t.activeOrder;
                const ord = t.activeOrder;
                const itemCount = ord ? ord.items.reduce((s, i) => s + Number(i.qty || 1), 0) : 0;

                return (
                  <div key={t.id} className="flex min-w-0 flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!occupied) {
                        nav(`/pos?tableId=${t.id}`);
                      } else {
                        setActiveTableId(t.id);
                      }
                    }}
                    className={`group relative flex w-full flex-1 flex-col justify-between rounded-2xl border-2 p-3.5 text-left transition active:scale-[0.98] ${
                      occupied
                        ? 'border-brand-500 bg-gradient-to-br from-brand-50 via-white to-orange-50 shadow-md hover:shadow-lg'
                        : 'border-slate-200 bg-white shadow-sm hover:border-emerald-400 hover:bg-emerald-50/30'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-base font-extrabold text-slate-900">{t.name}</div>
                          <div className="text-[11px] text-slate-500">
                            🌿 Ngoài sân • {t.seats} ghế
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            occupied ? 'bg-brand-600 text-white' : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {occupied ? 'Có khách' : 'Trống'}
                        </span>
                      </div>
                    </div>

                    {occupied && ord ? (
                      <div className="mt-3 space-y-1 border-t border-brand-200/70 pt-2">
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span className="font-mono font-semibold text-brand-700">#{ord.code}</span>
                          <span>⏱️ {formatElapsed(t.occupiedSince || ord.createdAt, nowMs)}</span>
                        </div>
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>{fmt(itemCount)} món</span>
                          <span className={ord.kitchenSentAt ? 'text-emerald-700' : 'text-amber-700 font-medium'}>
                            {ord.kitchenSentAt ? '🍳 Đã báo bếp' : '⏳ Chưa báo bếp'}
                          </span>
                        </div>
                        <div className="pt-0.5 text-right text-base font-extrabold text-brand-600">
                          {money(ord.total)}
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-2 text-xs text-emerald-700">
                        <span className="font-medium">Sẵn sàng phục vụ</span>
                        <span className="font-bold group-hover:translate-x-0.5 transition">Gọi món →</span>
                      </div>
                    )}
                  </button>
                  {occupied && ord && (
                    <button type="button" aria-label={`Thêm món cho ${t.name}`}
                      className="btn-primary min-h-11 w-full text-sm"
                      onClick={() => nav(`/pos?tableId=${encodeURIComponent(t.id)}&orderId=${encodeURIComponent(ord.id)}`)}>
                      + Thêm món
                    </button>
                  )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Occupied Table Action Panel */}
      <Modal
        open={!!selectedTable && !!order}
        onClose={closePanel}
        title={selectedTable ? `${selectedTable.name} (${selectedTable.area}) — #${order?.code || ''}` : ''}
        width="max-w-2xl"
      >
        {selectedTable && order && (
          <div className="space-y-4">
            {/* Table status strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50 p-3 text-sm border border-brand-200">
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-800">
                  ⏱️ Đã ngồi: <b className="text-brand-700">{formatElapsed(selectedTable.occupiedSince || order.createdAt, nowMs)}</b>
                  <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-800">
                    🌿 Ngoài sân • {selectedTable.seats} ghế
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  Nhân viên: {order.createdByName || order.user?.name || '—'} •{' '}
                  {order.kitchenSentAt ? '🍳 Đã gửi bếp' : '⏳ Có món chưa gửi bếp'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Tạm tính</div>
                <div className="text-2xl font-extrabold text-brand-600">{money(order.total)}</div>
              </div>
            </div>

            {/* Action Grid (All 7 mSeller table operations) */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                className="btn-primary py-2.5 text-xs"
                onClick={() => nav(`/pos?tableId=${selectedTable.id}&orderId=${order.id}`)}
              >
                ➕ Gọi thêm món
              </button>
              <button
                type="button"
                className="btn bg-amber-500 py-2.5 text-xs text-white hover:bg-amber-600"
                disabled={kitchenMut.isPending}
                onClick={() => kitchenMut.mutate(selectedTable)}
              >
                🍳 Gửi bếp / In bếp
              </button>
              <button
                type="button"
                className="btn-outline py-2.5 text-xs"
                onClick={() => handlePrintProvisional(selectedTable)}
              >
                🧾 In tạm tính
              </button>
              <button
                type="button"
                className="btn bg-emerald-600 py-2.5 text-xs text-white hover:bg-emerald-700"
                onClick={() => openPaymentModal(selectedTable)}
              >
                💳 Thanh toán
              </button>
              <button
                type="button"
                className="btn-outline py-2 text-xs"
                onClick={() => {
                  setTransferTargetId(emptyTables[0]?.id || '');
                  setTransferOpen(true);
                }}
              >
                🔀 Chuyển bàn
              </button>
              <button
                type="button"
                className="btn-outline py-2 text-xs"
                onClick={() => {
                  setMergeSelectedIds([]);
                  setMergeOpen(true);
                }}
              >
                🔗 Gộp bàn
              </button>
              <button
                type="button"
                className="btn-outline py-2 text-xs col-span-2"
                onClick={() => {
                  const init: Record<string, number> = {};
                  order.items.forEach((it) => (init[it.id] = 0));
                  setSplitQtyMap(init);
                  setSplitTargetId('');
                  setSplitOpen(true);
                }}
              >
                ✂️ Tách bàn / Chia bill
              </button>
            </div>

            {/* Order Items List */}
            <div className="rounded-xl border border-slate-200 overflow-hidden">
              <div className="bg-slate-50 px-3 py-2 text-xs font-bold uppercase text-slate-500">
                Danh sách món đã gọi ({order.items.length})
              </div>
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                {order.items.map((it) => {
                  const modExtra = (it.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
                  const lineTotal = Math.round(it.qty * (it.price + modExtra) - (it.discount || 0));
                  return (
                    <div key={it.id} className="flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-800">
                          <span className="truncate">{it.productName || it.product?.name || it.name || 'Món ăn'}</span>
                          {it.isTimed && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                              ⏱️ {it.durationMinutes || Math.round(it.qty * 60)}p
                            </span>
                          )}
                          {it.sentToKitchen ? (
                            <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">✓ Đã gọi</span>
                          ) : (
                            <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">• Mới</span>
                          )}
                        </div>
                        {!!it.modifiers?.length && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            + {it.modifiers.map((m) => (m.price > 0 ? `${m.name} (+${money(m.price)})` : m.name)).join(', ')}
                          </div>
                        )}
                        {it.note && <div className="mt-0.5 text-xs italic text-brand-700">Ghi chú: {it.note}</div>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="whitespace-nowrap text-right tabular-nums">
                          <div className="text-[11px] text-slate-500">
                            {it.qty} × {money(it.price + modExtra)}
                          </div>
                          <div className="text-sm font-bold text-slate-900">{money(lineTotal)}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={updateOrderItemsMut.isPending}
                            title="Giảm 1 phần"
                            onClick={() => handleAdjustOrderItem(order, it.id, -1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-100 active:scale-95"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            disabled={updateOrderItemsMut.isPending}
                            title="Xóa món này"
                            onClick={() => handleAdjustOrderItem(order, it.id, -it.qty)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-xs font-bold text-red-600 shadow-sm transition hover:bg-red-100 active:scale-95"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Transfer Table Modal */}
      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title={`🔀 Chuyển bàn từ ${selectedTable?.name || ''}`}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setTransferOpen(false)}>Huỷ</button>
            <button
              type="button"
              className="btn-primary"
              disabled={!transferTargetId || transferMut.isPending}
              onClick={() => transferMut.mutate()}
            >
              Xác nhận chuyển bàn
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Chọn bàn trống muốn chuyển toàn bộ món của <b>{selectedTable?.name}</b> sang:</p>
          {emptyTables.length === 0 ? (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Hiện không còn bàn trống nào!</div>
          ) : (
            <select className="input" value={transferTargetId} onChange={(e) => setTransferTargetId(e.target.value)}>
              {emptyTables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.area} • {t.seats} ghế)
                </option>
              ))}
            </select>
          )}
        </div>
      </Modal>

      {/* Merge Tables Modal */}
      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title={`🔗 Gộp bàn vào ${selectedTable?.name || ''}`}
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setMergeOpen(false)}>Huỷ</button>
            <button
              type="button"
              className="btn-primary"
              disabled={!mergeSelectedIds.length || mergeMut.isPending}
              onClick={() => mergeMut.mutate()}
            >
              Gộp {mergeSelectedIds.length} bàn thành 1 bill
            </button>
          </>
        }
      >
        <div className="space-y-2.5">
          <p className="text-sm text-slate-600">Chọn các bàn đang có khách để gộp chung vào <b>{selectedTable?.name}</b>:</p>
          {otherOccupiedTables.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">
              Không có bàn nào khác đang phục vụ để gộp.
            </div>
          ) : (
            <div className="space-y-2">
              {otherOccupiedTables.map((t) => {
                const checked = mergeSelectedIds.includes(t.id);
                return (
                  <label
                    key={t.id}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 transition ${
                      checked ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-brand-500"
                        checked={checked}
                        onChange={() =>
                          setMergeSelectedIds((prev) =>
                            checked ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                          )
                        }
                      />
                      <div>
                        <div className="font-bold text-slate-800">{t.name}</div>
                        <div className="text-xs text-slate-500">
                          {t.area} • #{t.activeOrder?.code}
                        </div>
                      </div>
                    </div>
                    <b className="text-brand-600">{money(t.activeOrder?.total || 0)}</b>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {/* Split Table / Bill Modal */}
      <Modal
        open={splitOpen}
        onClose={() => setSplitOpen(false)}
        title={`✂️ Tách bàn / Chia bill — ${selectedTable?.name || ''}`}
        width="max-w-lg"
        footer={
          <>
            <button type="button" className="btn-outline" onClick={() => setSplitOpen(false)}>Huỷ</button>
            <button
              type="button"
              className="btn-primary"
              disabled={splitMut.isPending}
              onClick={() => splitMut.mutate()}
            >
              Xác nhận tách bill
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">Tách sang bàn đích (hoặc tách thành bill riêng)</label>
            <select className="input" value={splitTargetId} onChange={(e) => setSplitTargetId(e.target.value)}>
              <option value="">Tách thành bill riêng (không gán bàn)</option>
              {emptyTables.map((t) => (
                <option key={t.id} value={t.id}>
                  Chuyển sang {t.name} ({t.area})
                </option>
              ))}
            </select>
          </div>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {(order?.items || []).map((it) => {
              const cur = splitQtyMap[it.id] || 0;
              return (
                <div key={it.id} className="flex items-center justify-between rounded-lg border p-2.5 text-sm">
                  <div>
                    <div className="font-medium text-slate-800">{it.productName || it.product?.name || it.name || 'Món ăn'}</div>
                    <div className="text-xs text-slate-500">Hiện có: {it.qty} • {money(it.price)}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="h-7 w-7 rounded border bg-white font-bold hover:bg-slate-100"
                      onClick={() => setSplitQtyMap((m) => ({ ...m, [it.id]: Math.max(0, (m[it.id] || 0) - 1) }))}
                    >
                      −
                    </button>
                    <span className="w-8 text-center font-bold">{cur}</span>
                    <button
                      type="button"
                      className="h-7 w-7 rounded border bg-white font-bold hover:bg-slate-100"
                      onClick={() => setSplitQtyMap((m) => ({ ...m, [it.id]: Math.min(it.qty, (m[it.id] || 0) + 1) }))}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>

      {/* Table Payment Modal */}
      <Modal
        open={payOpen && !!(order || payOrderSnapshot?.order)}
        onClose={() => {
          if (!paying) {
            setPayOpen(false);
            setPayOrderSnapshot(null);
          }
        }}
        title={
          qrInfo
            ? `VietQR — ${selectedTable?.name || payOrderSnapshot?.tableName || ''} (#${(order || payOrderSnapshot?.order)?.code || ''})`
            : `💳 Thanh toán ${selectedTable?.name || payOrderSnapshot?.tableName || ''}`
        }
        width="max-w-lg"
        preventBackdropClose={Boolean(qrInfo)}
      >
        {(order || payOrderSnapshot?.order) && (
          qrInfo ? (
            <VietQrPanel
              orderId={(order || payOrderSnapshot?.order)!.id}
              orderCode={(order || payOrderSnapshot?.order)!.code}
              amount={qrInfo.amount || remainingAmt}
              qr={qrInfo}
              submitting={paying}
              onBack={() => setQrInfo(null)}
              onConfirmPaid={() => finishTablePayment('VIETQR')}
            />
          ) : selectedTable && order ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
                {([
                  ['CASH', '💵 Tiền mặt'],
                  ['VIETQR', '📱 VietQR'],
                  ['CARD', '💳 Thẻ'],
                  ['DEBT', '📝 Công nợ'],
                ] as [PayMethod, string][]).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPayMethod(m)}
                    className={`rounded-lg border py-2 text-xs font-semibold transition ${
                      payMethod === m ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Giảm giá (% hoặc đ) trực tiếp khi thanh toán bàn */}
              {order.dailyPercent ? <p className="rounded-xl bg-emerald-50 p-3 font-bold text-emerald-900">Khuyến mại {order.dailyPercent}% · −{money(order.discount)}</p> :
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Giảm giá</span>
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTableDiscountType('PERCENT');
                          setTableDiscountVal((v) => Math.min(100, v));
                        }}
                        className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${
                          tableDiscountType === 'PERCENT' ? 'bg-brand-600 text-white' : 'text-slate-600'
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTableDiscountType('AMOUNT');
                          setTableDiscountVal(0);
                        }}
                        className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${
                          tableDiscountType === 'AMOUNT' ? 'bg-brand-600 text-white' : 'text-slate-600'
                        }`}
                      >
                        đ
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="input w-24 py-1 text-right text-xs font-bold"
                      placeholder="0"
                      value={numInputDisplay(tableDiscountVal)}
                      onChange={(e) => {
                        const max = tableDiscountType === 'PERCENT' ? 100 : undefined;
                        const nextVal = parseNumericText(e.target.value, { min: 0, max });
                        setTableDiscountVal(nextVal);
                        const nextRemain = computeDiscountedRemain(order, tableDiscountType, nextVal).remain;
                        setCashGiven(nextRemain);
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex flex-wrap gap-1">
                    {tableDiscountType === 'PERCENT'
                      ? [5, 10, 15, 20].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              setTableDiscountVal(pct);
                              setCashGiven(computeDiscountedRemain(order, 'PERCENT', pct).remain);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              tableDiscountVal === pct ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {pct}%
                          </button>
                        ))
                      : [10000, 20000, 50000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => {
                              setTableDiscountVal(amt);
                              setCashGiven(computeDiscountedRemain(order, 'AMOUNT', amt).remain);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              tableDiscountVal === amt ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {amt / 1000}k
                          </button>
                        ))}
                  </div>
                  {tableDisc.discountAmt > 0 && (
                    <span className="text-xs font-bold text-emerald-700">−{money(tableDisc.discountAmt)}</span>
                  )}
                </div>
              </div>}

              {/* Phụ thu (Mua thêm đồ / Đá / Khăn...) khi thanh toán bàn */}
              <div className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/40 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-900">➕ Phụ thu (Mua thêm / Phí khác)</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      className="input w-24 py-1 text-right text-xs font-bold text-amber-900"
                      placeholder="0"
                      value={numInputDisplay(tableSurcharge)}
                      onChange={(e) => {
                        const nextS = parseNumericText(e.target.value, { min: 0 });
                        setTableSurcharge(nextS);
                        setCashGiven(computeDiscountedRemain(order, tableDiscountType, tableDiscountVal, nextS).remain);
                      }}
                    />
                    {tableSurcharge > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setTableSurcharge(0);
                          setTableSurchargeNote('');
                          setCashGiven(computeDiscountedRemain(order, tableDiscountType, tableDiscountVal, 0).remain);
                        }}
                        className="rounded px-1.5 py-0.5 text-xs font-bold text-slate-400 hover:text-red-600"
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
                        onClick={() => {
                          const nextS = tableSurcharge + amt;
                          setTableSurcharge(nextS);
                          setCashGiven(computeDiscountedRemain(order, tableDiscountType, tableDiscountVal, nextS).remain);
                        }}
                        className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                      >
                        +{amt / 1000}k
                      </button>
                    ))}
                  </div>
                  {tableSurcharge > 0 && <span className="text-xs font-bold text-amber-800">+{money(tableSurcharge)}</span>}
                </div>
                {tableSurcharge > 0 && (
                  <input
                    className="input bg-white py-1 text-xs"
                    placeholder="Lý do phụ thu (VD: Mua thêm đồ, Đá / Khăn...)"
                    value={tableSurchargeNote}
                    onChange={(e) => setTableSurchargeNote(e.target.value)}
                  />
                )}
              </div>

              <div className="flex items-center justify-between rounded-xl bg-brand-50 p-3 border border-brand-200">
                <span className="text-sm font-medium text-slate-700">Khách cần thanh toán</span>
                <span className="text-2xl font-extrabold text-brand-600">{money(remainingAmt)}</span>
              </div>

              {payMethod === 'CASH' && (
                <div className="space-y-2.5">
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
                  <div className="flex justify-between rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
                    <span>Tiền thừa trả khách:</span>
                    <span>{money(Math.max(0, cashGiven - remainingAmt))}</span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button type="button" className="btn-outline" onClick={() => setPayOpen(false)}>Huỷ</button>
                {payMethod === 'VIETQR' ? (
                  <button type="button" className="btn-primary px-5" disabled={paying} onClick={startVietQr}>
                    {paying ? 'Đang tạo QR...' : '📱 Hiển thị mã VietQR'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn bg-emerald-600 px-5 text-white hover:bg-emerald-700"
                    disabled={paying}
                    onClick={() => finishTablePayment(payMethod)}
                  >
                    {paying ? 'Đang xử lý...' : '✅ Hoàn tất & Giải phóng bàn'}
                  </button>
                )}
              </div>
            </div>
          ) : null
        )}
      </Modal>

      {/* Takeaway Payment / Handover Modal */}
      <Modal
        open={!!takeawayPayOrder}
        onClose={() => !takeawayPaying && setTakeawayPayOrder(null)}
        title={
          takeawayPayOrder
            ? takeawayQrInfo
              ? `VietQR — Mang về #${takeawayPayOrder.takeawayCode || takeawayPayOrder.code}`
              : `💳 Thanh toán / Giao khách — Mang về #${takeawayPayOrder.takeawayCode || takeawayPayOrder.code}`
            : ''
        }
        width="max-w-lg"
        preventBackdropClose={Boolean(takeawayQrInfo)}
      >
        {takeawayPayOrder &&
          (takeawayQrInfo ? (
            <VietQrPanel
              orderId={takeawayPayOrder.id}
              orderCode={takeawayPayOrder.code}
              amount={takeawayRemainAmt}
              qr={takeawayQrInfo}
              submitting={takeawayPaying}
              onBack={() => setTakeawayQrInfo(null)}
              onConfirmPaid={() => finishTakeawayPayment('VIETQR')}
            />
          ) : (
            <div className="space-y-4">
              {(takeawayPayOrder.recipientName || takeawayPayOrder.packagingNote) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  {takeawayPayOrder.recipientName && (
                    <div>
                      👤 <b>{takeawayPayOrder.recipientName}</b>
                      {takeawayPayOrder.recipientPhone ? ` • ${takeawayPayOrder.recipientPhone}` : ''}
                    </div>
                  )}
                  {takeawayPayOrder.packagingNote && <div className="mt-0.5">📦 {takeawayPayOrder.packagingNote}</div>}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
                {([
                  ['CASH', '💵 Tiền mặt'],
                  ['VIETQR', '📱 VietQR'],
                  ['CARD', '💳 Thẻ'],
                  ['DEBT', '📝 Công nợ'],
                ] as [PayMethod, string][]).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTakeawayPayMethod(m)}
                    className={`rounded-lg border py-2 text-xs font-semibold transition ${
                      takeawayPayMethod === m
                        ? 'border-brand-500 bg-brand-50 text-brand-700'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Giảm giá (% hoặc đ) trực tiếp khi thanh toán Mang về */}
              {takeawayPayOrder.dailyPercent ? <p className="rounded-xl bg-emerald-50 p-3 font-bold text-emerald-900">Khuyến mại {takeawayPayOrder.dailyPercent}% · −{money(takeawayPayOrder.discount)}</p> :
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Giảm giá</span>
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTakeawayDiscountType('PERCENT');
                          const pct = Math.min(100, takeawayDiscountVal);
                          setTakeawayDiscountVal(pct);
                          setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, 'PERCENT', pct).remain);
                        }}
                        className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${
                          takeawayDiscountType === 'PERCENT' ? 'bg-brand-600 text-white' : 'text-slate-600'
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTakeawayDiscountType('AMOUNT');
                          setTakeawayDiscountVal(0);
                          setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, 'AMOUNT', 0).remain);
                        }}
                        className={`rounded-md px-2.5 py-0.5 text-xs font-bold ${
                          takeawayDiscountType === 'AMOUNT' ? 'bg-brand-600 text-white' : 'text-slate-600'
                        }`}
                      >
                        đ
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="input w-24 py-1 text-right text-xs font-bold"
                      placeholder="0"
                      value={numInputDisplay(takeawayDiscountVal)}
                      onChange={(e) => {
                        const max = takeawayDiscountType === 'PERCENT' ? 100 : undefined;
                        const nextVal = parseNumericText(e.target.value, { min: 0, max });
                        setTakeawayDiscountVal(nextVal);
                        setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, nextVal).remain);
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex flex-wrap gap-1">
                    {takeawayDiscountType === 'PERCENT'
                      ? [5, 10, 15, 20].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => {
                              setTakeawayDiscountVal(pct);
                              setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, 'PERCENT', pct).remain);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              takeawayDiscountVal === pct ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {pct}%
                          </button>
                        ))
                      : [10000, 20000, 50000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => {
                              setTakeawayDiscountVal(amt);
                              setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, 'AMOUNT', amt).remain);
                            }}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              takeawayDiscountVal === amt ? 'bg-brand-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {amt / 1000}k
                          </button>
                        ))}
                  </div>
                  {takeawayDisc.discountAmt > 0 && (
                    <span className="text-xs font-bold text-emerald-700">−{money(takeawayDisc.discountAmt)}</span>
                  )}
                </div>
              </div>}

              {/* Phụ thu (Mua thêm đồ / Đóng hộp / Ship...) khi thanh toán Mang về */}
              <div className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/40 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-900">➕ Phụ thu (Mua thêm / Ship / Hộp)</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      className="input w-24 py-1 text-right text-xs font-bold text-amber-900"
                      placeholder="0"
                      value={numInputDisplay(takeawaySurcharge)}
                      onChange={(e) => {
                        const nextS = parseNumericText(e.target.value, { min: 0 });
                        setTakeawaySurcharge(nextS);
                        setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, takeawayDiscountVal, nextS).remain);
                      }}
                    />
                    {takeawaySurcharge > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setTakeawaySurcharge(0);
                          setTakeawaySurchargeNote('');
                          setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, takeawayDiscountVal, 0).remain);
                        }}
                        className="rounded px-1.5 py-0.5 text-xs font-bold text-slate-400 hover:text-red-600"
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
                        onClick={() => {
                          const nextS = takeawaySurcharge + amt;
                          setTakeawaySurcharge(nextS);
                          setTakeawayCashGiven(computeDiscountedRemain(takeawayPayOrder, takeawayDiscountType, takeawayDiscountVal, nextS).remain);
                        }}
                        className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                      >
                        +{amt / 1000}k
                      </button>
                    ))}
                  </div>
                  {takeawaySurcharge > 0 && <span className="text-xs font-bold text-amber-800">+{money(takeawaySurcharge)}</span>}
                </div>
                {takeawaySurcharge > 0 && (
                  <input
                    className="input bg-white py-1 text-xs"
                    placeholder="Lý do phụ thu (VD: Mua thêm đồ, Đóng hộp, Ship...)"
                    value={takeawaySurchargeNote}
                    onChange={(e) => setTakeawaySurchargeNote(e.target.value)}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
                <span className="text-sm font-medium text-slate-700">Khách cần thanh toán</span>
                <span className="text-2xl font-extrabold text-brand-600">
                  {money(takeawayRemainAmt)}
                </span>
              </div>

              {takeawayPayMethod === 'CASH' && (
                <div className="space-y-2.5">
                  <div>
                    <label className="label">Khách đưa (VND)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="input text-lg font-bold"
                      placeholder="0"
                      value={numInputDisplay(takeawayCashGiven)}
                      onChange={(e) => setTakeawayCashGiven(parseNumericText(e.target.value, { min: 0 }))}
                    />
                  </div>
                  <div className="flex justify-between rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
                    <span>Tiền thừa trả khách:</span>
                    <span>
                      {money(Math.max(0, takeawayCashGiven - takeawayRemainAmt))}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button type="button" className="btn-outline" onClick={() => setTakeawayPayOrder(null)}>
                  Huỷ
                </button>
                {takeawayPayMethod === 'VIETQR' ? (
                  <button
                    type="button"
                    className="btn-primary px-5"
                    disabled={takeawayPaying || takeawayRemainAmt <= 0}
                    onClick={startTakeawayVietQr}
                  >
                    {takeawayPaying ? 'Đang tạo QR...' : '📱 Hiển thị mã VietQR'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn bg-emerald-600 px-5 text-white hover:bg-emerald-700"
                    disabled={takeawayPaying}
                    onClick={() => finishTakeawayPayment(takeawayPayMethod)}
                  >
                    {takeawayPaying ? 'Đang xử lý...' : '✅ Thanh toán & Giao khách'}
                  </button>
                )}
              </div>
            </div>
          ))}
      </Modal>

      {/* Add Outdoor Table Modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="+ Thêm bàn">
        <form onSubmit={handleAddTableSubmit} className="space-y-3">
          <div>
            <label className="label">Tên bàn ngoài sân *</label>
            <input
              className="input"
              required
              autoFocus
              placeholder="VD: Bàn 16, Bàn 17..."
              value={newTable.name}
              onChange={(e) => setNewTable({ ...newTable, name: e.target.value })}
            />
          </div>
          <div>
            <label className="label">Số ghế ngồi</label>
            <input
              type="text"
              inputMode="numeric"
              className="input"
              placeholder="4"
              value={numInputDisplay(newTable.seats)}
              onChange={(e) => setNewTable({ ...newTable, seats: parseNumericText(e.target.value, { min: 0 }) })}
            />
          </div>
          <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            🌿 Bàn mới sẽ được thêm trực tiếp vào khu vực <b>Ngoài sân</b>.
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" className="btn-outline" onClick={() => setAddOpen(false)}>Huỷ</button>
            <button type="submit" className="btn-primary" disabled={createTableMut.isPending}>
              Lưu bàn ngoài sân
            </button>
          </div>
        </form>
      </Modal>

      {/* Takeaway Order Detail Modal (Tap card to view all items + Add items) */}
      <Modal
        open={!!detailTakeawayOrder}
        onClose={() => setDetailTakeawayOrder(null)}
        title={
          detailTakeawayOrder
            ? `🛍️ Chi tiết Mang về #${detailTakeawayOrder.takeawayCode || detailTakeawayOrder.code}`
            : ''
        }
        width="max-w-lg"
      >
        {detailTakeawayOrder && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
              <div className="space-y-0.5">
                <div className="text-sm font-bold text-slate-900">
                  👤 {detailTakeawayOrder.recipientName || detailTakeawayOrder.customer?.name || 'Chưa có thông tin người nhận'}
                  {(detailTakeawayOrder.recipientPhone || detailTakeawayOrder.customer?.phone) && (
                    <span className="ml-1.5 font-mono text-xs text-brand-700">
                      • {detailTakeawayOrder.recipientPhone || detailTakeawayOrder.customer?.phone}
                    </span>
                  )}
                </div>
                {detailTakeawayOrder.pickupNote && (
                  <div className="text-slate-600">🕒 {detailTakeawayOrder.pickupNote}</div>
                )}
                {detailTakeawayOrder.packagingNote && (
                  <div className="font-semibold text-amber-900">📦 {detailTakeawayOrder.packagingNote}</div>
                )}
              </div>
              <button
                type="button"
                className="btn-outline px-2.5 py-1.5 text-xs font-bold"
                onClick={() => {
                  const target = detailTakeawayOrder;
                  setDetailTakeawayOrder(null);
                  openEditRecipientModal(target);
                }}
              >
                ✏️ Sửa người nhận
              </button>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200">
              <div className="flex items-center justify-between bg-slate-50 px-3 py-2 text-xs font-bold uppercase text-slate-600">
                <span>Danh sách món ({detailTakeawayOrder.items.reduce((s, i) => s + Number(i.qty || 1), 0)} phần)</span>
                <span className="text-brand-600">{money(detailTakeawayOrder.total)}</span>
              </div>
              <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                {detailTakeawayOrder.items.map((it) => {
                  const modExtra = (it.modifiers || []).reduce((s, m) => s + Number(m.price || 0), 0);
                  const lineTotal = it.total ?? Math.round(it.qty * (it.price + modExtra) - (it.discount || 0));
                  return (
                    <div key={it.id} className="flex items-center justify-between gap-2.5 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-bold text-slate-800">
                          {it.qty}× {it.productName || it.product?.name || it.name || 'Món ăn'}
                        </div>
                        {!!it.modifiers?.length && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            + {it.modifiers.map((m) => m.name).join(', ')}
                          </div>
                        )}
                        {it.note && <div className="mt-0.5 text-xs italic text-brand-700">★ {it.note}</div>}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="whitespace-nowrap text-sm font-bold text-slate-900 tabular-nums">{money(lineTotal)}</div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={updateOrderItemsMut.isPending}
                            title="Giảm 1 phần"
                            onClick={() => handleAdjustOrderItem(detailTakeawayOrder, it.id, -1)}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-100 active:scale-95"
                          >
                            −
                          </button>
                          <button
                            type="button"
                            disabled={updateOrderItemsMut.isPending}
                            title="Xóa món này"
                            onClick={() =>
                              handleAdjustOrderItem(detailTakeawayOrder, it.id, -it.qty)
                            }
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-xs font-bold text-red-600 shadow-sm transition hover:bg-red-100 active:scale-95"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                className="btn-primary py-2.5 text-xs font-bold"
                onClick={() => {
                  const id = detailTakeawayOrder.id;
                  setDetailTakeawayOrder(null);
                  nav(`/pos?mode=takeaway&orderId=${id}`);
                }}
              >
                ➕ Thêm món
              </button>
              <button
                type="button"
                className="btn bg-amber-100 py-2.5 text-xs font-bold text-amber-950 hover:bg-amber-200"
                disabled={takeawayKitchenMut.isPending}
                onClick={() => {
                  takeawayKitchenMut.mutate(detailTakeawayOrder);
                  setDetailTakeawayOrder(null);
                }}
              >
                🍳 Gửi bếp
              </button>
              <button
                type="button"
                className="btn bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
                onClick={() => {
                  const target = detailTakeawayOrder;
                  setDetailTakeawayOrder(null);
                  openTakeawayPayModal(target);
                }}
              >
                💳 Giao &amp; thu
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Takeaway Recipient Modal */}
      <Modal
        open={!!editRecipientOrder}
        onClose={() => !savingRecipient && setEditRecipientOrder(null)}
        title={
          editRecipientOrder
            ? `✏️ Thông tin người nhận — Mang về #${editRecipientOrder.takeawayCode || editRecipientOrder.code}`
            : ''
        }
        width="max-w-md"
      >
        <form onSubmit={handleSaveRecipient} className="space-y-3">
          <div>
            <label className="label">Tên người nhận</label>
            <input
              className="input"
              autoFocus
              placeholder="VD: Anh Minh, Chị Lan..."
              value={recipientForm.recipientName}
              onChange={(e) => setRecipientForm((f) => ({ ...f, recipientName: e.target.value }))}
            />
          </div>
          <div>
            <label className="label">Số điện thoại người nhận</label>
            <input
              className="input"
              inputMode="tel"
              placeholder="VD: 0912345678"
              value={recipientForm.recipientPhone}
              onChange={(e) => setRecipientForm((f) => ({ ...f, recipientPhone: e.target.value }))}
            />
          </div>
          <div>
            <label className="label">Giờ lấy / Địa chỉ giao (tùy chọn)</label>
            <input
              className="input"
              placeholder="VD: 18h30 qua lấy hoặc giao tòa HH02..."
              value={recipientForm.pickupNote}
              onChange={(e) => setRecipientForm((f) => ({ ...f, pickupNote: e.target.value }))}
            />
          </div>
          <div>
            <label className="label">Ghi chú đóng gói (tùy chọn)</label>
            <input
              className="input"
              placeholder="VD: Đóng hộp riêng, nhiều rau, ít cay..."
              value={recipientForm.packagingNote}
              onChange={(e) => setRecipientForm((f) => ({ ...f, packagingNote: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn-outline"
              disabled={savingRecipient}
              onClick={() => setEditRecipientOrder(null)}
            >
              Huỷ
            </button>
            <button type="submit" className="btn-primary" disabled={savingRecipient}>
              {savingRecipient ? 'Đang lưu...' : '💾 Lưu thông tin'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Paid Bill Success Modal */}
      <PaidBillModal bill={paidBill} onClose={() => setPaidBill(null)} />
    </div>
  );
}
