import { FormEvent, useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import { playNotificationChime } from '../lib/realtimeBus';

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

interface CameraScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}

const SUPPORTED_FORMATS = [
  'ean_13',
  'ean_8',
  'code_128',
  'code_39',
  'upc_a',
  'upc_e',
  'qr_code',
  'itf',
];

export default function CameraScannerModal({ open, onClose, onDetected }: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const detectedOnceRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);

  useEffect(() => {
    onCloseRef.current = onClose;
    onDetectedRef.current = onDetected;
  }, [onClose, onDetected]);

  const [manualCode, setManualCode] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [detectorSupported, setDetectorSupported] = useState<boolean | null>(null);
  const [cameraError, setCameraError] = useState('');

  const stopCamera = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setManualCode('');
      setCameraError('');
      detectedOnceRef.current = false;
      return;
    }

    detectedOnceRef.current = false;
    let cancelled = false;

    const startCamera = async () => {
      setCameraError('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const isInsecureLan =
          typeof window !== 'undefined' &&
          !window.isSecureContext &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1';

        setCameraError(
          isInsecureLan
            ? 'Trình duyệt trên iPhone/Android yêu cầu kết nối HTTPS để mở Camera khi truy cập qua mạng LAN. Vui lòng dùng địa chỉ HTTPS hoặc nhập mã vạch thủ công bên dưới.'
            : 'Thiết bị hoặc trình duyệt hiện tại không hỗ trợ truy cập Camera. Vui lòng nhập mã vạch thủ công bên dưới.',
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraActive(true);

        const DetectorCtor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
          .BarcodeDetector;

        if (!DetectorCtor) {
          setDetectorSupported(false);
          return;
        }

        let detector: BarcodeDetectorLike;
        try {
          detector = new DetectorCtor({ formats: SUPPORTED_FORMATS });
        } catch {
          detector = new DetectorCtor();
        }
        setDetectorSupported(true);

        let busy = false;
        timerRef.current = window.setInterval(async () => {
          if (busy || detectedOnceRef.current || !videoRef.current) return;
          if (videoRef.current.readyState < 2) return;
          busy = true;
          try {
            const barcodes = await detector.detect(videoRef.current);
            const raw = barcodes.find((b) => b.rawValue?.trim())?.rawValue?.trim();
            if (raw && !detectedOnceRef.current) {
              detectedOnceRef.current = true;
              playNotificationChime();
              if (navigator.vibrate) navigator.vibrate(60);
              stopCamera();
              onDetectedRef.current(raw);
              onCloseRef.current();
            }
          } catch {
            /* ignore per-frame detection errors */
          } finally {
            busy = false;
          }
        }, 250);
      } catch (err) {
        if (cancelled) return;
        const e = err as { name?: string; message?: string };
        if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
          setCameraError(
            'Bạn chưa cấp quyền Camera cho trình duyệt. Vui lòng cho phép quyền Camera trong Cài đặt Safari/Chrome hoặc nhập mã thủ công bên dưới.',
          );
        } else if (e?.name === 'NotFoundError' || e?.name === 'DevicesNotFoundError') {
          setCameraError('Không tìm thấy camera sau trên thiết bị. Vui lòng nhập mã vạch thủ công bên dưới.');
        } else {
          setCameraError(
            `Không thể mở Camera (${e?.message || 'kiểm tra kết nối HTTPS trên mạng LAN'}). Bạn có thể nhập mã vạch thủ công bên dưới.`,
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open]);

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) {
      manualInputRef.current?.focus();
      return;
    }
    stopCamera();
    onDetected(cleaned);
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title="📷 Quét mã vạch / QR sản phẩm" width="max-w-md">
      <div className="space-y-3">
        {/* Live Camera Viewfinder */}
        <div className="relative overflow-hidden rounded-xl bg-stone-950">
          {cameraError ? (
            <div className="flex min-h-[200px] flex-col items-center justify-center p-5 text-center text-xs text-amber-200">
              <div className="mb-2 text-3xl">📷</div>
              <p className="leading-relaxed">{cameraError}</p>
            </div>
          ) : (
            <div className="relative aspect-[4/3] w-full bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
              {/* Scanning reticle overlay */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-40 w-64 rounded-2xl border-2 border-brand-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                  <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-red-500 shadow-[0_0_8px_#ef4444]" />
                </div>
              </div>
              <div className="absolute inset-x-0 bottom-2 flex justify-center px-3">
                <span className="rounded-full bg-black/70 px-3 py-1 text-[11px] font-medium text-white backdrop-blur">
                  {!cameraActive
                    ? 'Đang mở camera sau...'
                    : detectorSupported === false
                      ? 'Camera đã mở — nhập mã bên dưới nếu iOS chưa tự đọc mã'
                      : 'Đưa mã vạch / QR vào khung đỏ để tự động thêm món'}
                </span>
              </div>
            </div>
          )}
        </div>

        {cameraActive && detectorSupported === false && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Trình duyệt hiện tại chưa bật API tự nhận diện mã vạch (BarcodeDetector). Bạn có thể soi mã để đọc số và nhập nhanh ngay ô bên dưới.
          </div>
        )}

        {/* Manual Barcode / SKU Fallback Input */}
        <form onSubmit={handleManualSubmit} className="space-y-2 border-t pt-3">
          <label className="label">Nhập hoặc quét mã vạch / mã SKU thủ công</label>
          <div className="flex gap-2">
            <input
              ref={manualInputRef}
              className="input flex-1 font-mono font-semibold"
              placeholder="VD: 8934588012112 hoặc BC01..."
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
            />
            <button type="submit" className="btn-primary whitespace-nowrap px-4">
              ✓ Thêm
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
