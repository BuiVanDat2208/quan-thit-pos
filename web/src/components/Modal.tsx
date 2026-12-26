import { ReactNode, useEffect } from 'react';
import { IconX } from './Icons';

export default function Modal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
  footer,
  preventBackdropClose = false,
  hideHeader = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  width?: string;
  footer?: ReactNode;
  preventBackdropClose?: boolean;
  hideHeader?: boolean;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !preventBackdropClose) onClose();
    };
    if (open) window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose, preventBackdropClose]);

  if (!open) return null;

  return (
    <div
      className="pos-overlay fixed inset-0 z-[80] flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onMouseDown={preventBackdropClose ? undefined : onClose}
    >
      <div
        className={`animate-sheet-up sm:animate-none pos-sheet flex min-w-0 w-full ${width} flex-col overflow-hidden rounded-t-3xl bg-white pb-safe shadow-2xl sm:rounded-2xl sm:pb-0`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Mobile iOS Drag Handle */}
        <div className="flex shrink-0 justify-center pt-2.5 pb-1 sm:hidden">
          <span className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>

        {!hideHeader && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
            <h3 className="min-w-0 break-words text-base font-bold text-slate-900 sm:text-lg">{title}</h3>
            <button
              type="button"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition hover:bg-slate-200 hover:text-slate-800 active:scale-95"
              onClick={onClose}
              aria-label="Đóng"
            >
              <IconX size={17} />
            </button>
          </div>
        )}

        <div className={`min-h-0 min-w-0 flex-auto overflow-y-auto overscroll-contain ${hideHeader ? 'p-0' : 'p-4'}`}>
          {children}
        </div>

        {footer && (
          <div className="flex shrink-0 justify-end gap-2 border-t border-slate-100 bg-white px-4 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
