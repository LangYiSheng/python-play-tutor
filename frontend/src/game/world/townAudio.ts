/**
 * Zero-dependency Web Audio API retro SFX synthesizer for gentle outdoor town
 * ambience feedback (wind-chime crystal, wishing well splash, petting, doors,
 * campfire crackle, startled bird flap).
 *
 * Strictly obeys session.audioEnabled and preferences.musicVolume; silently
 * no-ops when muted, zero volume, or Web Audio is unavailable.
 */

export class TownSfx {
  private enabled = false;
  private volume = 0.15;
  private ctx: AudioContext | null = null;

  setEnabled(value: boolean) {
    this.enabled = value;
  }

  setVolume(value: number) {
    this.volume = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.15;
  }

  destroy() {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  private ensure(): AudioContext | null {
    if (!this.enabled || this.volume <= 0.001) return null;
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!ctor) return null;
      try {
        this.ctx = new ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    startOffset: number,
    duration: number,
    type: OscillatorType = "triangle",
    gainPeak = 0.08,
    endFreq: number | null = null,
  ) {
    const ctx = this.ensure();
    if (!ctx) return;
    const scaledPeak = Math.max(0.0002, gainPeak * Math.min(1.6, this.volume * 2.2));
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(scaledPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playChime() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => this.tone(f, i * 0.065, 0.45, "sine", 0.055));
  }

  playSplash() {
    this.tone(420, 0, 0.09, "sine", 0.06, 860);
    this.tone(640, 0.07, 0.14, "sine", 0.05, 1180);
    this.tone(520, 0.14, 0.18, "triangle", 0.04, 340);
  }

  playPet() {
    this.tone(440, 0, 0.11, "sine", 0.05, 587.33);
    this.tone(587.33, 0.09, 0.16, "sine", 0.055, 740);
  }

  playDoor(opening = true) {
    if (opening) {
      this.tone(240, 0, 0.07, "triangle", 0.035, 310);
    } else {
      this.tone(280, 0, 0.06, "triangle", 0.025, 200);
    }
  }

  playCampfire() {
    this.tone(180, 0, 0.07, "sawtooth", 0.025, 95);
    this.tone(340, 0.05, 0.09, "triangle", 0.03, 520);
  }

  playBirdFlap() {
    this.tone(680, 0, 0.06, "sine", 0.025, 980);
    this.tone(760, 0.07, 0.07, "sine", 0.02, 1120);
  }

  playUi() {
    this.tone(540, 0, 0.045, "triangle", 0.03, 620);
  }
}
