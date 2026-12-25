import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type NotificationType = 'order' | 'payment' | 'product' | 'info' | 'error';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  read: boolean;
  createdAt: string;
}

interface NotificationState {
  items: AppNotification[];
  add: (input: { title: string; message: string; type?: NotificationType }) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  clear: () => void;
}

export const useNotifications = create<NotificationState>()(
  persist(
    (set) => ({
      items: [],
      add: ({ title, message, type = 'info' }) => {
        const entry: AppNotification = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title,
          message,
          type,
          read: false,
          createdAt: new Date().toISOString(),
        };
        set((s) => ({
          items: [entry, ...s.items].slice(0, 100),
        }));
      },
      markRead: (id) =>
        set((s) => ({
          items: s.items.map((n) => (n.id === id ? { ...n, read: true } : n)),
        })),
      markAllRead: () =>
        set((s) => ({
          items: s.items.map((n) => ({ ...n, read: true })),
        })),
      clear: () => set({ items: [] }),
    }),
    { name: 'quanthit-notifications' },
  ),
);
