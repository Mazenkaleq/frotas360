class AudioFeedbackService {
  private audioCtx: AudioContext | null = null;

  public init() {
    if (typeof window === 'undefined') return;
    const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtxClass && !this.audioCtx) {
      this.audioCtx = new AudioCtxClass();
    }
  }

  // Gera um beep agudo garantido via Data URI WAV direto no elemento nativo de áudio
  private emitirBeepWav(frequencia: number, duracaoMs: number) {
    try {
      const sampleRate = 8000;
      const numSamples = Math.floor((sampleRate * duracaoMs) / 1000);
      const headerLength = 44;
      const buffer = new Uint8Array(headerLength + numSamples);
      
      // WAV Header
      const view = new DataView(buffer.buffer);
      view.setUint32(0, 0x52494646, false); // "RIFF"
      view.setUint32(4, 36 + numSamples, true);
      view.setUint32(8, 0x57415645, false); // "WAVE"
      view.setUint32(12, 0x666d7420, false); // "fmt "
      view.setUint16(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // Mono
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      view.setUint32(36, 0x64617461, false); // "data"
      view.setUint32(40, numSamples, true);

      // Amostras de onda senoidal
      for (let i = 0; i < numSamples; i++) {
        const t = (i / sampleRate) * 2 * Math.PI * frequencia;
        buffer[headerLength + i] = Math.floor((Math.sin(t) + 1) * 127.5);
      }

      const blob = new Blob([buffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.volume = 1.0;
      audio.play().catch(e => console.warn('[AudioFeedback] Autoplay restrito:', e));
    } catch (err) {
      console.warn('[AudioFeedback] Falha ao sintetizar som:', err);
    }
  }

  public tocarInicioCorrida(): void {
    if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.playStartBeep) {
      try {
        (window as any).NativeForegroundService.playStartBeep();
      } catch (e) {}
    }
    this.emitirBeepWav(880, 150);
    setTimeout(() => this.emitirBeepWav(1174, 200), 160);
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([150, 80, 200]);
    }
  }

  public tocarFimCorrida(): void {
    if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.playEndBeep) {
      try {
        (window as any).NativeForegroundService.playEndBeep();
      } catch (e) {}
    }
    this.emitirBeepWav(659, 250);
    setTimeout(() => this.emitirBeepWav(440, 350), 260);
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([250, 100, 300]);
    }
  }
}

export const audioFeedback = new AudioFeedbackService();
