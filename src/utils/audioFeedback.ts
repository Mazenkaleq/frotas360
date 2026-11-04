/**
 * Emissor de alertas sonoros e táteis nativos via Web Audio API e Navigator Vibrate
 * Não requer arquivos externos (.mp3) evitando falhas 404 ou restrições offline.
 */
class AudioFeedbackService {
  private audioCtx: AudioContext | null = null;

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        this.audioCtx = new AudioCtxClass();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  /**
   * Som de Início ("Pode Ir"):
   * Dois bipes curtos ascendentes (880 Hz -> 1174 Hz) indicando liberação imediata.
   */
  public tocarInicioCorrida(): void {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now); // Nota Lá (A5)
      gain1.gain.setValueAtTime(0.2, now);
      gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

      osc1.connect(gain1);
      gain1.connect(ctx.destination);

      osc1.start(now);
      osc1.stop(now + 0.12);

      // Segundo bipe mais agudo
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();

      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1174.66, now + 0.15); // Nota Ré (D6)
      gain2.gain.setValueAtTime(0.25, now + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.30);

      osc2.connect(gain2);
      gain2.connect(ctx.destination);

      osc2.start(now + 0.15);
      osc2.stop(now + 0.30);

      // Vibração háptica de 150ms
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([100, 50, 150]);
      }
    } catch (e) {
      console.warn('[AudioFeedback] Não foi possível reproduzir som de início:', e);
    }
  }

  /**
   * Som de Término ("Corrida Concluída"):
   * Tom suave descendente (659 Hz -> 440 Hz) indicando encerramento da viagem.
   */
  public tocarFimCorrida(): void {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(659.25, now); // Nota Mi (E5)
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.35); // Nota Lá (A4)

      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.35);

      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([200, 100, 200]);
      }
    } catch (e) {
      console.warn('[AudioFeedback] Não foi possível reproduzir som de término:', e);
    }
  }
}

export const audioFeedback = new AudioFeedbackService();

