const PREFERRED_VOICE_PATTERNS = [
  /daniel/i,
  /alex/i,
  /google uk english male/i,
  /google us english/i,
  /microsoft (guy|david)/i,
  /samantha/i,
  /english/i,
];

export class SpeechEngine {
  constructor(settings, { onVoicesChanged } = {}) {
    this.settings = settings;
    this.onVoicesChanged = onVoicesChanged ?? (() => {});
    this.supported =
      typeof globalThis.speechSynthesis !== 'undefined' &&
      typeof globalThis.SpeechSynthesisUtterance !== 'undefined';
    this.voices = [];
    this.activeToken = 0;
    this.pendingResolve = null;
    this.voicesLoaded = false;
    this.resolveVoices = null;
    this.voicesReady = new Promise((resolve) => {
      this.resolveVoices = resolve;
    });
    globalThis.setTimeout(() => this.resolveVoices?.(), 1200);

    if (this.supported) {
      this.refreshVoices();
      const handler = () => this.refreshVoices();
      if (typeof globalThis.speechSynthesis.addEventListener === 'function') {
        globalThis.speechSynthesis.addEventListener('voiceschanged', handler);
      } else {
        globalThis.speechSynthesis.onvoiceschanged = handler;
      }
    }
  }

  refreshVoices() {
    if (!this.supported) return;
    const all = globalThis.speechSynthesis.getVoices() ?? [];
    const english = all.filter((voice) => /^en([-_]|$)/i.test(voice.lang));
    english.sort((a, b) => {
      const score = (voice) => {
        const index = PREFERRED_VOICE_PATTERNS.findIndex((pattern) => pattern.test(voice.name));
        return index < 0 ? 99 : index;
      };
      return score(a) - score(b) || a.name.localeCompare(b.name);
    });
    this.voices = english;
    if (english.length) {
      this.voicesLoaded = true;
      this.resolveVoices?.();
    }
    this.onVoicesChanged(english);
  }

  englishVoices() {
    return this.voices;
  }

  selectedVoice(net = 'c2') {
    if (!this.voices.length) return null;
    const preferredUri =
      net === 'flight' ? this.settings.flightVoiceURI : this.settings.voiceURI;
    const byUri = this.voices.find((voice) => voice.voiceURI === preferredUri);
    if (byUri) return byUri;
    if (net === 'flight') {
      const c2Voice = this.selectedVoice('c2');
      return (
        this.voices.find((voice) => voice.voiceURI !== c2Voice?.voiceURI) ??
        c2Voice ??
        this.voices[0]
      );
    }
    return this.voices[0];
  }

  cancel() {
    this.activeToken += 1;
    if (this.pendingResolve) {
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      resolve();
    }
    if (this.supported) {
      globalThis.speechSynthesis.cancel();
    }
  }

  async speak(value, handlers = {}, net = 'c2') {
    const textValue = String(value ?? '').trim();
    if (!this.supported || !textValue) {
      handlers.onStart?.();
      handlers.onEnd?.();
      return;
    }
    const token = ++this.activeToken;
    this.pendingResolve?.();
    await this.voicesReady;
    if (token !== this.activeToken) return;
    return new Promise((resolve) => {
      let settled = false;
      let started = false;
      let startTimer = null;
      let endTimer = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (startTimer) clearTimeout(startTimer);
        if (endTimer) clearTimeout(endTimer);
        if (this.pendingResolve === finish) this.pendingResolve = null;
        handlers.onEnd?.();
        resolve();
      };
      this.pendingResolve = finish;
      const utterance = new SpeechSynthesisUtterance(textValue);
      const voice = this.selectedVoice(net);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? 'en-US';
      utterance.rate = this.settings.rate ?? 0.9;
      utterance.pitch = 0.86;
      utterance.volume = 1;
      utterance.onstart = () => {
        if (token !== this.activeToken) return;
        started = true;
        if (startTimer) clearTimeout(startTimer);
        endTimer = setTimeout(finish, 40000);
        handlers.onStart?.();
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      startTimer = setTimeout(() => {
        if (started || settled) return;
        try {
          globalThis.speechSynthesis.cancel();
        } catch {
          // Ignore cancellation problems.
        }
        finish();
      }, 2500);
      try {
        globalThis.speechSynthesis.speak(utterance);
      } catch {
        finish();
      }
    });
  }

  test() {
    this.cancel();
    return this.speak('GAMBLER, radio check.', {}, 'c2').then(() =>
      this.speak('HORNET one one, radio check.', {}, 'flight'),
    );
  }
}
