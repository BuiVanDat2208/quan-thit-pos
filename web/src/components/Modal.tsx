import { ReactNode, useEffect } from 'react';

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onMouseDown={preventBackdropClose ? undefined : onClose}
    >
      <div
        className={`w-full ${width} max-h-[92vh] overflow-auto rounded-2xl bg-white shadow-2xl`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {!hideHeader && (
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
            <button
              type="button"
              className="text-2xl leading-none text-slate-400 hover:text-slate-700"
              onClick={onClose}
              aria-label="Đóng"
            >
              ×
            </button>
          </div>
        )}
        <div className={hideHeader ? 'p-0' : 'p-4'}>{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
