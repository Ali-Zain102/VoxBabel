// VoxBabel — TTS Audio Playback
// Plays synthesized translated audio received from the backend using Web Audio API.

export class TTSAudioPlayer {
  constructor() {
    this.audioCtx = null;
    this.isEnabled = true;
    this.queue = [];
    this.isPlaying = false;
  }

  _getAudioContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  unlock() {
    try {
      this._getAudioContext();
    } catch {
      // ignore
    }
  }

  setEnabled(enabled) {
    this.isEnabled = enabled;
    if (!enabled) {
      this.stop();
    }
  }

  stop() {
    this.queue = [];
    this.isPlaying = false;
  }

  /**
   * Queue and play base64-encoded WAV/PCM audio.
   * @param {string} base64Audio
   */
  async playBase64Audio(base64Audio) {
    if (!this.isEnabled || !base64Audio) return;

    try {
      const binaryString = window.atob(base64Audio);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      const ctx = this._getAudioContext();
      const audioBuffer = await ctx.decodeAudioData(bytes.buffer);

      this.queue.push(audioBuffer);
      if (!this.isPlaying) {
        this._playNext();
      }
    } catch (err) {
      console.debug('Could not decode/play TTS audio:', err);
    }
  }

  _playNext() {
    if (this.queue.length === 0 || !this.isEnabled) {
      this.isPlaying = false;
      return;
    }

    this.isPlaying = true;
    const buffer = this.queue.shift();
    const ctx = this._getAudioContext();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    source.onended = () => {
      this._playNext();
    };

    source.start(0);
  }
}

export const globalTTSPlayer = new TTSAudioPlayer();
