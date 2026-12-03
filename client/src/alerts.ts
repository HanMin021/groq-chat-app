// Sound and desktop notifications for the pop-up alerts (see useToasts).

const SOUND_KEY = 'alertSound';
const CHIME_GAP_MS = 1500;

// The browser may refuse storage (private window); sound is then just on.
export function isSoundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Could not be saved; sound stays on.
  }
}

let audio: AudioContext | null = null;
let lastChime = 0;

// A short, soft two-note chime. Several alerts at once chime only once.
// Browsers only allow sound after the person has clicked on the page.
export function playChime() {
  if (!isSoundOn()) return;
  const now = Date.now();
  if (now - lastChime < CHIME_GAP_MS) return;
  lastChime = now;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    const start = audio.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      const t = start + i * 0.12;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(audio!.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch {
    // No sound support: the pop-up is enough.
  }
}

// 'unsupported', 'default' (not asked yet), 'granted' or 'denied'.
export function desktopAlertState(): NotificationPermission | 'unsupported' {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

// Must be called from a click: browsers ignore it otherwise.
export async function askForDesktopAlerts(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

// A Windows/macOS notification, only while the tab is in the background
// (the pop-up inside the page is enough when it is in front).
export function showDesktopAlert(title: string, body: string, onClick?: () => void) {
  if (!document.hidden || desktopAlertState() !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: title });
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker.
  }
}
