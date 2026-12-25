export type RealtimeEventName =
  | 'order.created'
  | 'payment.received'
  | 'order.updated'
  | 'inventory.updated'
  | 'kitchen.sent'
  | 'table.updated'
  | 'table.created'
  | 'table.opened'
  | 'staff.created'
  | 'sync.money'
  | 'notification.push';

export interface RealtimeEventPayload {
  id?: string;
  orderId?: string;
  orderCode?: string;
  orderType?: 'DINE_IN' | 'TAKEAWAY';
  takeawayCode?: string;
  recipientName?: string;
  storeId?: string;
  tableId?: string;
  tableName?: string;
  area?: string;
  seats?: number;
  total?: number;
  amount?: number;
  method?: string;
  createdByName?: string;
  createdByRole?: string;
  staffName?: string;
  staffPhone?: string;
  staffRole?: string;
  title?: string;
  message?: string;
  body?: string;
  type?: 'order' | 'payment' | 'product' | 'info' | 'error';
  category?: 'payment' | 'order' | 'table' | 'staff' | 'info';
  speechText?: string;
  bankAccountNo?: string;
  content?: string;
  todayRevenue?: number;
  todayCash?: number;
  todayVietQr?: number;
  todayCard?: number;
  todayOrderCount?: number;
  provisionalTotal?: number;
  activeTableCount?: number;
  pendingTakeawayCount?: number;
  lastPaymentAmount?: number;
  lastPaymentMethod?: string;
  lastOrderCode?: string;
  createdAt?: string;
  at?: string;
}

interface BusEnvelope {
  id: string;
  eventName: RealtimeEventName;
  payload: RealtimeEventPayload;
  timestamp: number;
}

type LocalEventHandler = (eventName: RealtimeEventName, payload: RealtimeEventPayload) => void;

const CHANNEL_NAME = 'quanthit-realtime-v1';
const STORAGE_EVENT_KEY = 'quanthit-realtime-v1-event';

let channel: BroadcastChannel | null = null;
const handlers = new Set<LocalEventHandler>();
const seenMessageIds = new Set<string>();
let storageListenerAttached = false;

function trackSeen(id: string): boolean {
  if (seenMessageIds.has(id)) return true;
  seenMessageIds.add(id);
  window.setTimeout(() => seenMessageIds.delete(id), 8000);
  return false;
}

function dispatchEnvelope(env: BusEnvelope) {
  if (!env || !env.id || !env.eventName) return;
  if (trackSeen(env.id)) return;
  handlers.forEach((fn) => {
    try {
      fn(env.eventName, env.payload || {});
    } catch {
      /* ignore subscriber errors */
    }
  });
}

function ensureChannel() {
  if (typeof window === 'undefined') return;
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent<BusEnvelope>) => {
        if (ev.data) dispatchEnvelope(ev.data);
      };
    } catch {
      channel = null;
    }
  }
  if (!storageListenerAttached) {
    storageListenerAttached = true;
    window.addEventListener('storage', (ev: StorageEvent) => {
      if (ev.key !== STORAGE_EVENT_KEY || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue) as BusEnvelope;
        dispatchEnvelope(parsed);
      } catch {
        /* ignore malformed storage events */
      }
    });
  }
}

export function broadcastLocalEvent(eventName: RealtimeEventName, payload: RealtimeEventPayload): void {
  if (typeof window === 'undefined') return;
  ensureChannel();
  const env: BusEnvelope = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    eventName,
    payload,
    timestamp: Date.now(),
  };
  trackSeen(env.id);

  if (channel) {
    try {
      channel.postMessage(env);
    } catch {
      /* fallback to localStorage below */
    }
  }

  try {
    localStorage.setItem(STORAGE_EVENT_KEY, JSON.stringify(env));
  } catch {
    /* ignore quota errors */
  }
}

export function subscribeLocalEvent(handler: LocalEventHandler): () => void {
  ensureChannel();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

let sharedAudioCtx: AudioContext | null = null;
let webAudioUnlocked = false;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio on iOS Safari by resuming the shared AudioContext
 * and playing a 1-sample silent buffer inside a user gesture handler.
 */
export function unlockWebAudioContext(): boolean {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    if (!webAudioUnlocked) {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      webAudioUnlocked = ctx.state === 'running';
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function playNotificationChime(): void {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const tones = [
      { freq: 880, start: 0, duration: 0.14, peak: 0.14 },
      { freq: 1318.5, start: 0.12, duration: 0.26, peak: 0.16 },
    ];

    tones.forEach(({ freq, start, duration, peak }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);

      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(peak, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + duration + 0.02);
    });
  } catch {
    /* ignore autoplay or audio context errors */
  }
}
