class ArtemioPCM extends globalThis.AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(1600);
    this.position = 0;
  }

  process(inputs) {
    const input = inputs[0][0];
    if (!input) return true;
    for (const sample of input) {
      this.samples[this.position++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      if (this.position === this.samples.length) {
        this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
        this.samples = new Int16Array(1600);
        this.position = 0;
      }
    }
    return true;
  }
}

globalThis.registerProcessor('artemio-pcm', ArtemioPCM);
