import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getApiRoot } from '../lib/api';

const ANDROID_APK_URL =
  'https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/QuanThit-POS-Android.apk';
const IOS_IPA_URL =
  'https://github.com/BuiVanDat2208/quan-thit-pos/releases/download/latest/QuanThit-POS-iOS.ipa';

function detectPlatform(): 'ios' | 'android' | 'desktop' {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export default function Download() {
  const platform = useMemo(() => detectPlatform(), []);
  const [downloadedProfile, setDownloadedProfile] = useState(false);
  const [copied, setCopied] = useState(false);

  const apiRoot = getApiRoot();
  const origin = apiRoot || (typeof window !== 'undefined' ? window.location.origin : 'https://quan-thit-pos.onrender.com');
  const mobileConfigUrl = `${origin}/api/v1/ios/QuanThit-iPhone.mobileconfig`;
  const shareLink = `${origin}/download`;

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-700 via-brand-600 to-slate-100 px-4 py-8 pt-safe pb-safe">
      <div className="mx-auto max-w-md space-y-4">
        {/* Hero Brand Card */}
        <div className="rounded-3xl bg-white p-6 text-center shadow-xl">
          <div className="mx-auto mb-3 h-24 w-24 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-md">
            <img
              src={`${import.meta.env.BASE_URL}logo.jpg`}
              alt="Quán Thịt"
              className="h-full w-full object-contain"
            />
          </div>
          <h1 className="text-2xl font-extrabold text-brand-700">QUÁN THỊT POS</h1>
          <p className="mt-0.5 text-xs font-medium text-slate-500">
            Bán nhanh • Thu chuẩn • Quản gọn • Đồng bộ nhiều máy 24/7
          </p>

          <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200">
            <span>●</span>
            <span>
              {platform === 'ios'
                ? 'Đã nhận diện: iPhone / iPad (iOS)'
                : platform === 'android'
                ? 'Đã nhận diện: Điện thoại Android'
                : 'Hỗ trợ iPhone (iOS), Android & Máy tính'}
            </span>
          </div>

          {/* Primary iPhone 1-Tap Installer (.mobileconfig) */}
          <div className="mt-5 space-y-2.5 text-left">
            <div
              className={`rounded-2xl border-2 p-4 ${
                platform === 'ios'
                  ? 'border-brand-600 bg-brand-50/40'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900">🍎 Tải App cho iPhone / iPad</div>
                <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-bold text-white">
                  MIỄN PHÍ • KHÔNG HẾT HẠN
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Tải hồ sơ cài đặt chính chủ Apple (.mobileconfig) — cài biểu tượng <b>Quán Thịt</b> thẳng ra màn hình chính iPhone, chạy toàn màn hình, đồng bộ 100% với máy Android & tự động cập nhật!
              </p>
              <a
                href={mobileConfigUrl}
                onClick={() => setDownloadedProfile(true)}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-sm font-bold text-white shadow-md hover:bg-brand-700 active:scale-[0.99]"
              >
                <span>⬇️ Tải & Cài App Quán Thịt cho iPhone</span>
              </a>

              {/* 3-step Apple Profile Install Guide */}
              <div
                className={`mt-3 rounded-xl p-3 text-xs ${
                  downloadedProfile
                    ? 'border border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border border-slate-200 bg-white text-slate-700'
                }`}
              >
                <div className="font-bold mb-1.5">
                  {downloadedProfile
                    ? '✅ Đã bắt đầu tải hồ sơ! Làm 3 bước nhanh sau (10 giây):'
                    : '📋 Hướng dẫn cài nhanh trên iPhone (mở bằng Safari):'}
                </div>
                <ol className="list-decimal space-y-1 pl-4 leading-relaxed">
                  <li>
                    Bấm <b>Cho phép (Allow)</b> khi iPhone hỏi tải hồ sơ cấu hình → bấm <b>Đóng</b>.
                  </li>
                  <li>
                    Mở ứng dụng <b>Cài đặt (Settings)</b> trên iPhone → chọn dòng <b>Đã tải về hồ sơ</b> ở ngay phía trên cùng.
                  </li>
                  <li>
                    Bấm <b>Cài đặt (Install)</b> (góc phải trên) → nhập mật khẩu mở máy → bấm <b>Xong</b>. Biểu tượng <b>Quán Thịt</b> sẽ xuất hiện ngay ngoài màn hình chính!
                  </li>
                </ol>
              </div>
            </div>

            {/* Android APK Card */}
            <div
              className={`rounded-2xl border-2 p-4 ${
                platform === 'android'
                  ? 'border-emerald-600 bg-emerald-50/40'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900">🤖 Tải App cho Android (.APK)</div>
                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                  TỰ CẬP NHẬT OTA
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                File cài đặt gốc <b>QuanThit-POS-Android.apk</b> — hỗ trợ thông báo nổi, Loa Heo Vàng, in Bluetooth & tự tải cập nhật ngầm khi tắt màn hình.
              </p>
              <a
                href={ANDROID_APK_URL}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-md hover:bg-emerald-700 active:scale-[0.99]"
              >
                <span>⬇️ Tải file QuanThit-POS-Android.apk</span>
              </a>
            </div>

            {/* Native iOS IPA (for Sideloadly / AltStore / TrollStore / ESign) */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-800">📦 File gốc iOS Flutter (.IPA)</div>
                <span className="text-[10px] font-medium text-slate-500">Sideloadly / AltStore / ESign</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                Dành cho người dùng có công cụ ký cài .IPA (Sideloadly, AltStore, TrollStore hoặc chứng chỉ ESign).
              </p>
              <a
                href={IOS_IPA_URL}
                className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <span>📥 Tải QuanThit-POS-iOS.ipa</span>
              </a>
            </div>
          </div>

          {/* Share & Open directly */}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={copyShareLink}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copied ? '✅ Đã copy link gửi nhân viên!' : '🔗 Copy link tải gửi nhân viên'}
            </button>
            <Link
              to="/login"
              className="flex-1 rounded-xl bg-slate-900 px-3 py-2.5 text-center text-xs font-semibold text-white hover:bg-slate-800"
            >
              Đăng nhập ngay →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
