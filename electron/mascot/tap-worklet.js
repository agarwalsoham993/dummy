// Runs on the audio thread: packs the microphone into 100 ms blocks of 16 kHz mono 16-bit samples (3200 bytes), the
// format pii/listen.py reads. The context itself runs at 16 kHz, so the browser does the resampling.
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this.buf[this.n++] = s < 0 ? s * 32768 : s * 32767;
      if (this.n === 1600) { this.port.postMessage(this.buf.buffer.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("tap", Tap);
