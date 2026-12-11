export function netPan(net) {
  return net === 'flight' ? 0.9 : -0.9;
}

export class NetCue {
  constructor() {
    this.context = null;
    this.noise = null;
    this.log = [];
    this.supported =
      typeof globalThis.AudioContext !== 'undefined' ||
      typeof globalThis.webkitAudioContext !== 'undefined';
  }

  ensure() {
    if (!this.supported) return null;
    if (!this.context) {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      this.context = new Context();
      this.noise = this.makeNoise(this.context);
    }
    if (this.context.state === 'suspended') {
      this.context.resume().catch(() => {});
    }
    return this.context;
  }

  makeNoise(context) {
    const length = Math.floor(context.sampleRate * 0.035);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      const envelope = Math.exp(-index / (context.sampleRate * 0.008));
      data[index] = (Math.random() * 2 - 1) * envelope;
    }
    return buffer;
  }

  unlock() {
    const context = this.ensure();
    if (context?.state === 'suspended') {
      context.resume().catch(() => {});
    }
  }

  async play(net) {
    const pan = netPan(net);
    this.log.push({ net, pan });
    if (this.log.length > 100) this.log.shift();
    const context = this.ensure();
    if (!context) return;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.8;
    const gain = context.createGain();
    gain.gain.value = 0.16;
    source.connect(filter).connect(gain);
    if (typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(context.destination);
    } else {
      gain.connect(context.destination);
    }
    source.start();
    await new Promise((resolve) => {
      globalThis.setTimeout(resolve, 70);
    });
  }
}
