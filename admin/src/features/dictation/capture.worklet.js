/* global AudioWorkletProcessor, registerProcessor */
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(1600);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.offset) this.flush();
      this.port.postMessage(null);
    };
  }
  flush() {
    const pcm = this.frame.slice(0, this.offset);
    this.port.postMessage(pcm, [pcm.buffer]);
    this.offset = 0;
  }
  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (channel) for (const sample of channel) {
      this.frame[this.offset++] = Math.max(-32768, Math.min(32767, sample * 32768));
      if (this.offset === this.frame.length) this.flush();
    }
    return true;
  }
}

registerProcessor("teacher-dictation", Capture);
