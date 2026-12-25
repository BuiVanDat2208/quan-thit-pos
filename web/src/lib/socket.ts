import { io, Socket } from 'socket.io-client';
import { API_ROOT, IS_STATIC_HOST } from './api';
import type { NotificationType } from '../store/notifications';

export interface PaymentReceived {
  orderId: string;
  orderCode: string;
  amount: number;
  bankAccountNo?: string;
  content?: string;
  tableName?: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  takeawayCode?: string;
  method?: string;
  createdByName?: string;
  at?: string;
  speechText?: string;
  _announcedByLayout?: boolean;
}

export interface OrderCreatedEvent {
  orderId?: string;
  orderCode?: string;
  storeId?: string;
  tableName?: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  takeawayCode?: string;
  recipientName?: string;
  total?: number;
  amount?: number;
  createdByName?: string;
  createdByRole?: string;
  message?: string;
  at?: string;
}

export interface SyncMoneyEvent {
  storeId?: string;
  todayRevenue?: number;
  todayCash?: number;
  todayVietQr?: number;
  todayCard?: number;
  todayOrderCount?: number;
  provisionalTotal?: number;
  activeTableCount?: number;
  pendingTakeawayCount?: number;
  revenue?: number;
  cash?: number;
  vietqr?: number;
  card?: number;
  orderCount?: number;
  lastPaymentAmount?: number;
  lastPaymentMethod?: string;
  lastOrderCode?: string;
  updatedAt?: string;
  at?: string;
}

export interface NotificationPushEvent {
  id?: string;
  title?: string;
  message?: string;
  body?: string;
  type?: NotificationType;
  category?: 'payment' | 'order' | 'table' | 'staff' | 'info';
  amount?: number;
  method?: string;
  orderId?: string;
  orderCode?: string;
  tableName?: string;
  actorName?: string;
  speechText?: string;
  createdAt?: string;
  at?: string;
}

let socket: Socket | null = null;
let currentKey = '';

export function connectSocket(token: string, storeId: string): Socket {
  const key = `${token}|${storeId}`;
  if (socket && currentKey === key) return socket;
  socket?.disconnect();
  currentKey = key;
  socket = io(`${API_ROOT}/realtime`, {
    auth: { token, storeId },
    query: { storeId },
    transports: ['websocket', 'polling'],
    reconnection: !IS_STATIC_HOST,
    autoConnect: !IS_STATIC_HOST,
  });
  socket.on('connect', () => {
    socket?.emit('join', { storeId });
    socket?.emit('join.store', { storeId });
  });
  return socket;
}

export function getSocket() {
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
  currentKey = '';
}
