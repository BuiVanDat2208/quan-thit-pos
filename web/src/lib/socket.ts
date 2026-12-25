import { io, Socket } from 'socket.io-client';
import { API_ROOT } from './api';

export interface PaymentReceived {
  orderId: string;
  orderCode: string;
  amount: number;
  bankAccountNo?: string;
  content?: string;
  tableName?: string;
  method?: string;
  at?: string;
  speechText?: string;
}

export interface OrderCreatedEvent {
  orderId?: string;
  orderCode?: string;
  storeId?: string;
  tableName?: string;
  total?: number;
  amount?: number;
  createdByName?: string;
  createdByRole?: string;
  message?: string;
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
    reconnection: true,
  });
  socket.on('connect', () => socket?.emit('join', { storeId }));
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
