import { HeadsUpCategory, useHeadsUpStore } from '../lib/notify';

function formatHHmm(iso: string): string {
  try {
    const d = new Date(iso);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return 'Vừa xong';
  }
}

const CATEGORY_ACCENT: Record<HeadsUpCategory, { dot: string; tag: string; emoji: string }> = {
  payment: { dot: 'bg-emerald-400', tag: 'text-emerald-300', emoji: '💰' },
  order: { dot: 'bg-amber-400', tag: 'text-amber-300', emoji: '🧾' },
  table: { dot: 'bg-sky-400', tag: 'text-sky-300', emoji: '🍽️' },
  staff: { dot: 'bg-violet-400', tag: 'text-violet-300', emoji: '👤' },
  info: { dot: 'bg-orange-400', tag: 'text-orange-300', emoji: '🔔' },
};

export default function HeadsUpBanner() {
  const alerts = useHeadsUpStore((s) => s.alerts);
  const dismiss = useHeadsUpStore((s) => s.dismiss);
  const toggleExpand = useHeadsUpStore((s) => s.toggleExpand);

  if (!alerts.length) return null;

  return (
    <div
      className="pt-safe pointer-events-none fixed inset-x-0 top-3 z-[120] flex flex-col items-center gap-2 px-3"
      role="status"
      aria-live="polite"
    >
      {alerts.map((a) => {
        const accent = CATEGORY_ACCENT[a.category] || CATEGORY_ACCENT.info;
        return (
          <div
            key={a.id}
            onClick={() => dismiss(a.id)}
            title="Chạm để đóng thông báo"
            className="animate-headsup pointer-events-auto w-full max-w-[430px] cursor-pointer select-none rounded-[26px] bg-[#16181e]/95 px-3.5 py-2.5 text-white shadow-[0_16px_42px_rgba(0,0,0,0.45)] ring-1 ring-white/15 backdrop-blur-xl transition-transform hover:scale-[1.01] active:scale-[0.99]"
          >
            <div className="flex items-start gap-3">
              {/* Left: Official Quán Thịt circular app icon (VietinBank iPay style) */}
              <div className="relative mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white p-0.5 shadow-md ring-2 ring-white/25">
                <img
                  src={`${import.meta.env.BASE_URL}logo.jpg`}
                  alt="Quán Thịt"
                  className="h-full w-full rounded-full object-contain"
                />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#16181e] ${accent.dot}`}
                />
              </div>

              {/* Center: Title + timestamp + 2-line detail */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] leading-tight text-zinc-400">
                  <span className="font-bold tracking-tight text-zinc-100">{a.appName}</span>
                  <span>•</span>
                  <span className="tabular-nums">{formatHHmm(a.timestamp)}</span>
                </div>
                <div className="mt-0.5 line-clamp-1 text-[13.5px] font-bold leading-snug text-white">
                  {a.title}
                </div>
                <div
                  className={`mt-0.5 text-[12px] leading-snug text-zinc-300 ${
                    a.expanded ? 'whitespace-normal break-words' : 'line-clamp-2'
                  }`}
                >
                  {a.body}
                </div>

                {a.expanded && (
                  <div className="mt-2 space-y-1 border-t border-white/10 pt-2 text-[11.5px] text-zinc-300">
                    {a.extraDetail && <div className={accent.tag}>{accent.emoji} {a.extraDetail}</div>}
                    <div className="flex items-center justify-between pt-0.5 text-[11px] text-zinc-400">
                      <span>Chạm vào thẻ để ẩn thông báo</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          dismiss(a.id);
                        }}
                        className="rounded-full bg-white/10 px-2.5 py-0.5 font-semibold text-white hover:bg-white/20"
                      >
                        Đóng
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Expand / Collapse Chevron */}
              <button
                type="button"
                aria-label={a.expanded ? 'Thu gọn thông báo' : 'Mở rộng thông báo'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(a.id);
                }}
                className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-200 transition hover:bg-white/20"
              >
                <svg
                  className={`h-4 w-4 transition-transform duration-200 ${a.expanded ? 'rotate-180' : ''}`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
