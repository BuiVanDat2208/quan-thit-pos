import { io, Socket } from 'socket.io-client';
import { getApiRoot } from './api';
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
  cashTotal?: number;
  vietqrTotal?: number;
  cardTotal?: number;
  ordersCount?: number;
  totalPending?: number;
  occupiedTables?: number;
  activeTakeawayCount?: number;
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

export interface DataChangedEvent {
  entity?: string;
  resource?: string;
  action?: 'created' | 'updated' | 'deleted' | 'reset' | string;
  id?: string;
  storeId?: string;
  tenantId?: string;
  actorId?: string;
  actorName?: string;
  at?: string;
}

export interface OnlineDeviceInfo {
  socketId?: string;
  id?: string;
  userId?: string;
  name?: string;
  userName?: string;
  phone?: string;
  email?: string;
  role?: 'OWNER' | 'MANAGER' | 'CASHIER' | string;
  deviceName?: string;
  device?: string;
  userAgent?: string;
  connectedAt?: string;
}

export interface DevicesOnlineEvent {
  storeId?: string;
  tenantId?: string;
  count?: number;
  total?: number;
  devices?: OnlineDeviceInfo[];
  users?: OnlineDeviceInfo[];
  at?: string;
}

export interface UserPermissionsUpdatedEvent {
  userId?: string;
  id?: string;
  role?: 'OWNER' | 'MANAGER' | 'CASHIER' | string;
  active?: boolean;
  isActive?: boolean;
  deleted?: boolean;
  storeIds?: string[];
  reason?: string;
  at?: string;
}

let socket: Socket | null = null;
let currentKey = '';

export function connectSocket(token: string, storeId: string): Socket {
  const root = getApiRoot().replace(/\/api\/v1$/, '');
  const key = `${root}|${token}|${storeId}`;
  if (socket && currentKey === key) return socket;
  socket?.disconnect();
  currentKey = key;
  socket = io(`${root}/realtime`, {
    auth: { token, storeId },
    query: { storeId },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    autoConnect: true,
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
