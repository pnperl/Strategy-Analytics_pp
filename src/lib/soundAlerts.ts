// Web Audio synthesizer & browser Notification alerts for TradeDesk

export type SoundPreset = 'classic' | 'bell' | 'pulse' | 'radar' | 'chime' | 'off';
export type AlertKind = 'entry' | 'profit' | 'loss' | 'anomaly';

export interface SoundSettings {
  preset: SoundPreset;
  volume: number; // 0..100
  desktopNotifications: boolean;
}

const STORAGE_KEY = 'td_sound_settings_v1';

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  preset: 'chime',
  volume: 55,
  desktopNotifications: false,
};

export function loadSoundSettings(): SoundSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SOUND_SETTINGS;
    const p = JSON.parse(raw) as Partial<SoundSettings>;
    return {
      preset: ['classic', 'bell', 'pulse', 'radar', 'chime', 'off'].includes(String(p.preset))
        ? (p.preset as SoundPreset)
        : 'chime',
      volume: Number.isFinite(p.volume) ? Math.max(0, Math.min(100, Number(p.volume))) : 55,
      desktopNotifications: Boolean(p.desktopNotifications),
    };
  } catch {
    return DEFAULT_SOUND_SETTINGS;
  }
}

export function saveSoundSettings(s: SoundSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!sharedCtx) sharedCtx = new AudioCtor();
    if (sharedCtx.state === 'suspended') {
      sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0005, gainPeak), ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.03);
}

export function playAlertSound(kind: AlertKind, settings: SoundSettings): void {
  if (settings.preset === 'off' || settings.volume <= 0) return;
  const ctx = getCtx();
  if (!ctx) return;
  const vol = (settings.volume / 100) * 0.22;

  const baseFreqs: Record<AlertKind, number[]> = {
    entry: [523.25, 659.25],
    profit: [587.33, 783.99, 1046.5],
    loss: [440, 329.63],
    anomaly: [740, 740, 987.77],
  };

  const seq = baseFreqs[kind];
  if (settings.preset === 'bell') {
    seq.forEach((f, i) => playTone(ctx, f * 1.15, i * 0.14, 0.42, vol * 0.85, 'triangle'));
  } else if (settings.preset === 'pulse') {
    seq.forEach((f, i) => playTone(ctx, f, i * 0.09, 0.11, vol * 0.9, 'square'));
  } else if (settings.preset === 'radar') {
    playTone(ctx, seq[0] * 1.4, 0, 0.28, vol * 0.9, 'sine');
    playTone(ctx, seq[seq.length - 1] * 1.2, 0.16, 0.34, vol * 0.65, 'sine');
  } else if (settings.preset === 'classic') {
    seq.forEach((f, i) => playTone(ctx, f, i * 0.12, 0.18, vol, 'sawtooth'));
  } else {
    // chime
    seq.forEach((f, i) => playTone(ctx, f, i * 0.11, 0.32, vol, 'sine'));
  }
}

export async function requestDesktopNotificationPermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try {
    const res = await Notification.requestPermission();
    return res === 'granted';
  } catch {
    return false;
  }
}

export function triggerAlert(
  kind: AlertKind,
  title: string,
  body: string,
  settings: SoundSettings
): void {
  playAlertSound(kind, settings);
  if (
    settings.desktopNotifications &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted'
  ) {
    try {
      new Notification(title, { body });
    } catch {
      // ignore iframe restrictions
    }
  }
}
