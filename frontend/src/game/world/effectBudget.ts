/** Hysteresis avoids quality oscillation when the scene is just above 30 fps. */
export class EffectBudget {
  private elapsed = 0;
  private frames = 0;
  private smoothIntervals = 0;
  private limited = false;

  sample(delta: number) {
    if (delta <= 0 || delta > 250) return this.limited;
    this.elapsed += delta;
    this.frames++;
    if (this.elapsed >= 1500) {
      const average = this.elapsed / this.frames;
      this.smoothIntervals = average < 19 ? this.smoothIntervals + 1 : 0;
      if (average > 26) this.limited = true;
      else if (this.smoothIntervals >= 3) this.limited = false;
      this.elapsed = 0;
      this.frames = 0;
    }
    return this.limited;
  }
}
