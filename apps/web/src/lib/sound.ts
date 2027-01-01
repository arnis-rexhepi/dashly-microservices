/**
 * A short two-tone chime made with the Web Audio API, so the kitchen hears new
 * orders without shipping an audio file. Browsers only allow sound after the
 * person interacted with the page, so `unlock` is called from the toggle's click.
 */
let context: AudioContext | null = null;

export function unlockSound(): void {
  if (typeof window === 'undefined') return;
  context ??= new AudioContext();
  void context.resume();
}

export function playChime(): void {
  if (!context || context.state !== 'running') return;
  const start = context.currentTime;
  [880, 1320].forEach((frequency, index) => {
    const oscillator = context!.createOscillator();
    const gain = context!.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    const at = start + index * 0.18;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
    oscillator.connect(gain).connect(context!.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.4);
  });
}
