import { useSettings } from '../store/auth';
import { numberToVietnameseWords } from './format';
import { getSharedAudioContext, unlockWebAudioContext } from './realtimeBus';

let viVoice: SpeechSynthesisVoice | null = null;
let audioUnlockArmed = false;
let speechPrimed = false;
const recentSpeechKeys = new Set<string>();

function pickVoice() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const voices = window.speechSynthesis.getVoices();
  viVoice =
    voices.find((v) => v.lang?.toLowerCase() === 'vi-vn') ||
    voices.find((v) => v.lang?.toLowerCase().startsWith('vi')) ||
    null;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  pickVoice();
  window.speechSynthesis.onvoiceschanged = pickVoice;
}

/**
 * Unlocks both Web Audio (shared AudioContext) and Web SpeechSynthesis on iOS Safari.
 * Must be invoked inside a user gesture (touchstart / touchend / click).
 */
export function unlockIosAudio(): boolean {
  const ctxRunning = unlockWebAudioContext();

  if (!speechPrimed && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      pickVoice();
      const primer = new SpeechSynthesisUtterance(' ');
      primer.lang = 'vi-VN';
      primer.volume = 0;
      primer.rate = 2;
      window.speechSynthesis.speak(primer);
      speechPrimed = true;
    } catch {
      /* ignore speech unlock errors */
    }
  }

  return ctxRunning && speechPrimed;
}

/**
 * Registers a one-time global touchstart/touchend/click unlock listener so
 * Loa Heo Vàng ("TING! Nhận thành công ... đồng") and notification chimes
 * always work loudly on iPhone Safari & iOS PWA.
 */
export function initIosAudioUnlock(): void {
  if (typeof window === 'undefined' || audioUnlockArmed) return;
  audioUnlockArmed = true;

  const events: Array<keyof WindowEventMap> = ['touchstart', 'touchend', 'click'];

  const cleanup = () => {
    events.forEach((ev) => window.removeEventListener(ev, onFirstGesture, true));
  };

  const onFirstGesture = () => {
    const fullyUnlocked = unlockIosAudio();
    if (fullyUnlocked) {
      cleanup();
    }
  };

  events.forEach((ev) => window.addEventListener(ev, onFirstGesture, { capture: true, passive: true }));
}

// Auto-arm on module load in browser environments
if (typeof window !== 'undefined') {
  initIosAudioUnlock();
}

/**
 * Plays a crisp, bright "TING!" cashier bell chime (like Loa Heo Vàng)
 * using Web Audio API harmonics — works 100% offline.
 */
export function playTingChime(volume = 1): void {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = Math.min(1, Math.max(0.05, volume));

    // Bright metallic bell harmonics: fundamental + overtone + shimmer
    const partials = [
      { freq: 1567.98, gain: 0.24 * vol, dur: 0.55, delay: 0 }, // G6
      { freq: 2093.0, gain: 0.28 * vol, dur: 0.65, delay: 0.08 }, // C7
      { freq: 3135.96, gain: 0.12 * vol, dur: 0.45, delay: 0.08 }, // G7 shimmer
    ];

    partials.forEach(({ freq, gain, dur, delay }) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);

      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), now + delay + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.03);
    });
  } catch {
    /* ignore audio context restrictions */
  }
}

export function speak(text: string, force = false) {
  const { speakerEnabled, speakerVolume, speakerRate } = useSettings.getState();
  if (!force && !speakerEnabled) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    playTingChime(speakerVolume ?? 1);
    return;
  }
  if (!viVoice) pickVoice();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'vi-VN';
  if (viVoice) u.voice = viVoice;
  u.volume = Math.min(1, Math.max(0, speakerVolume ?? 1));
  u.rate = Math.min(2, Math.max(0.5, speakerRate ?? 1));
  u.onerror = () => playTingChime(speakerVolume ?? 1);
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

/**
 * Loa Heo Vàng — Quan Thit Voice Payment Announcer:
 * Plays crisp "TING!" bell chime right before speaking "Nhận thành công <số tiền> đồng".
 */
export function announcePayment(amount: number, speechText?: string, force = false, dedupKey?: string) {
  const { speakerEnabled, speakerVolume } = useSettings.getState();
  if (!force && !speakerEnabled) return;

  if (!force && dedupKey) {
    if (recentSpeechKeys.has(dedupKey)) return;
    recentSpeechKeys.add(dedupKey);
    window.setTimeout(() => recentSpeechKeys.delete(dedupKey), 5000);
  }

  playTingChime(speakerVolume ?? 1);
  const text = speechText || `Nhận thành công ${numberToVietnameseWords(amount)} đồng`;

  window.setTimeout(() => {
    speak(text, force);
  }, 260);
}
