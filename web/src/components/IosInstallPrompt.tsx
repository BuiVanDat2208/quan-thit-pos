import { useEffect, useState } from 'react';

const DISMISS_KEY = 'quanthit_ios_install_prompt_dismissed';

function shouldShowIosPrompt(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (localStorage.getItem(DISMISS_KEY) === '1') return false;
  } catch {
    /* ignore storage errors */
  }

  const ua = window.navigator.userAgent || '';
  const isIosDevice = /iPhone|iPad|iPod/i.test(ua);
  if (!isIosDevice) return false;

  const nav = window.navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    nav.standalone === true ||
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches);

  return !isStandalone;
}

export default function IosInstallPrompt() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(shouldShowIosPrompt());
  }, []);

  if (!visible) return null;

  const handleDismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore storage errors */
    }
  };

  return (
    <div className="fixed inset-x-3 bottom-[4.5rem] z-40 md:bottom-4 md:left-auto md:right-4 md:max-w-md">
      <div className="flex items-start gap-3 rounded-2xl border border-brand-200 bg-white/95 p-3 shadow-2xl ring-1 ring-black/5 backdrop-blur-md">
        <img
          src={`${import.meta.env.BASE_URL}logo.jpg`}
          alt="Quán Thịt"
          className="h-11 w-11 shrink-0 rounded-xl bg-white p-0.5 object-contain shadow-sm ring-1 ring-slate-200"
        />
        <div className="min-w-0 flex-1 text-xs leading-relaxed text-slate-700">
          <div className="font-bold text-slate-900">Cài Quán Thịt POS trên iPhone</div>
          <p className="mt-0.5">
            📱 Cài Quán Thịt lên màn hình chính iPhone: bấm biểu tượng <b>Chia sẻ (⎋)</b> → Chọn{' '}
            <b>&apos;Thêm vào màn hình chính&apos;</b> để dùng full màn hình &amp; tự cập nhật!
          </p>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Đóng hướng dẫn cài đặt iPhone"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-500 transition hover:bg-slate-200 hover:text-slate-800"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
