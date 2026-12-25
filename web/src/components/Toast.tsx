import { create } from 'zustand';
import { NotificationType, useNotifications } from '../store/notifications';

interface Toast { id: number; text: string; type: 'success' | 'error' | 'info' }
interface ToastOpts { skipNotif?: boolean }
interface S { toasts: Toast[]; push: (text: string, type?: Toast['type'], opts?: ToastOpts) => void }

function inferNotificationMeta(text: string, toastType: Toast['type']): { title: string; type: NotificationType } {
  if (toastType === 'error') return { title: 'Lỗi hệ thống', type: 'error' };
  const lower = text.toLowerCase();
  if (
    lower.includes('vietqr') ||
    lower.includes('thanh toán') ||
    lower.includes('đã nhận') ||
    lower.includes('công nợ') ||
    lower.includes('chuyển khoản')
  ) {
    return { title: 'Thanh toán', type: 'payment' };
  }
  if (lower.includes('đơn') || lower.includes('ca làm') || lower.includes('chốt ca') || lower.includes('mở ca')) {
    return { title: 'Đơn hàng & Ca', type: 'order' };
  }
  if (lower.includes('sản phẩm') || lower.includes('kho') || lower.includes('nhập') || lower.includes('danh mục')) {
    return { title: 'Sản phẩm & Kho', type: 'product' };
  }
  return { title: toastType === 'success' ? 'Thành công' : 'Thông báo', type: 'info' };
}

export const useToast = create<S>((set) => ({
  toasts: [],
  push: (text, type = 'info', opts) => {
    const id = Date.now() + Math.random();
    set((s) => ({ toasts: [...s.toasts, { id, text, type }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3500);
    if (!opts?.skipNotif) {
      const meta = inferNotificationMeta(text, type);
      useNotifications.getState().add({ title: meta.title, message: text, type: meta.type });
    }
  },
}));

export const toast = {
  success: (t: string, opts?: ToastOpts) => useToast.getState().push(t, 'success', opts),
  error: (t: string, opts?: ToastOpts) => useToast.getState().push(t, 'error', opts),
  info: (t: string, opts?: ToastOpts) => useToast.getState().push(t, 'info', opts),
};

export function Toaster() {
  const toasts = useToast((s) => s.toasts);
  return (
    <div className="fixed right-4 top-4 z-[100] space-y-2">
      {toasts.map((t) => (
        <div key={t.id} className={`rounded-lg px-4 py-2 text-sm text-white shadow-lg ${t.type === 'success' ? 'bg-green-600' : t.type === 'error' ? 'bg-red-600' : 'bg-slate-800'}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
