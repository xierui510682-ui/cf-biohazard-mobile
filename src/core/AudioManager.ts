import type { WeaponConfig } from '@/types/game';

/**
 * 程序化 Web Audio 战斗音效合成引擎：
 * - 区分 AK-47 浑厚金属撞击、M4A1 消音脆响、沙鹰重低音巨响、加特林/RPK 密集压制连射、尼泊尔挥刀破空声
 * - 经典 CF 爆头金属清脆鸣音、连杀递进音效、近战彻底消灭终结音效、幽灵猎手英雄变身号角
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.45;

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.6;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public playWeaponSound(profile: WeaponConfig['soundProfile'], heavy = false): void {
    if (!this.ctx || !this.noiseBuffer || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;

    if (profile === 'kukri' || profile === 'bio_claw') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      const startFreq = profile === 'bio_claw' ? (heavy ? 420 : 580) : heavy ? 960 : 1550;
      filter.frequency.setValueAtTime(startFreq, now);
      filter.frequency.exponentialRampToValueAtTime(heavy ? 180 : 340, now + (heavy ? 0.24 : 0.14));
      filter.Q.value = heavy ? 2.2 : 1.5;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(this.volume * (heavy ? 0.56 : 0.38), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.26 : 0.16));
      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.27);

      if (heavy && profile === 'kukri') {
        // Metallic curved blade ring
        const ring = this.ctx.createOscillator();
        ring.type = 'triangle';
        ring.frequency.setValueAtTime(1180, now);
        ring.frequency.exponentialRampToValueAtTime(520, now + 0.22);
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(this.volume * 0.22, now);
        rg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        ring.connect(rg).connect(this.ctx.destination);
        ring.start(now);
        ring.stop(now + 0.25);
      }
      return;
    }

    // Gunpowder transient noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bandpass = this.ctx.createBiquadFilter();
    bandpass.type = 'bandpass';

    let freqStart = 1400;
    let freqEnd = 340;
    let decay = 0.12;
    let punchFreq = 180;
    let punchGain = 0.45;
    let noisePeak = 0.44;

    if (profile === 'ak47') {
      // Iconic heavy crisp CF AK-47 bark
      freqStart = 1280;
      freqEnd = 260;
      decay = 0.15;
      punchFreq = 155;
      punchGain = 0.56;
      noisePeak = 0.5;
    } else if (profile === 'm4a1') {
      // Silenced crisp M4A1 snap
      freqStart = 2150;
      freqEnd = 620;
      decay = 0.09;
      punchFreq = 230;
      punchGain = 0.3;
      noisePeak = 0.34;
    } else if (profile === 'deagle') {
      // Booming Desert Eagle hand-cannon
      freqStart = 980;
      freqEnd = 190;
      decay = 0.21;
      punchFreq = 128;
      punchGain = 0.65;
      noisePeak = 0.58;
    } else if (profile === 'gatling') {
      // Rapid mechanical rotary cannon punch
      freqStart = 1480;
      freqEnd = 380;
      decay = 0.085;
      punchFreq = 165;
      punchGain = 0.42;
      noisePeak = 0.4;
    } else if (profile === 'rpk') {
      // Heavy LMG thump
      freqStart = 1150;
      freqEnd = 240;
      decay = 0.14;
      punchFreq = 142;
      punchGain = 0.54;
      noisePeak = 0.48;
    }

    bandpass.frequency.setValueAtTime(freqStart, now);
    bandpass.frequency.exponentialRampToValueAtTime(freqEnd, now + decay);
    bandpass.Q.value = profile === 'm4a1' ? 1.3 : 0.85;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(this.volume * noisePeak, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + decay + 0.02);
    noise.connect(bandpass).connect(nGain).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + decay + 0.03);

    // Mechanical low punch
    const osc = this.ctx.createOscillator();
    osc.type = profile === 'ak47' || profile === 'rpk' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(punchFreq, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + decay * 0.78);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(this.volume * punchGain, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + decay * 0.85);
    osc.connect(oGain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + decay);
  }

  public playHit(headshot: boolean, kill: boolean): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;

    if (headshot) {
      // Classic metallic CF headshot helmet-dink!
      const freqs = [1640, 2460];
      freqs.forEach((f, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 1.18, now + 0.11);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(this.volume * (idx === 0 ? 0.35 : 0.24), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.connect(g).connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.15);
      });
    } else {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(780, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.065);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(this.volume * 0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.08);
    }

    if (kill) {
      this.playStreakChime(headshot ? 2 : 1, headshot, false);
    }
  }

  /**
   * 经典 CF 连杀 / 爆头 / 刀杀彻底消灭 合成节拍音效
   */
  public playStreakChime(streak: number, headshot: boolean, permakill: boolean): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const baseNote = 440 * Math.pow(1.06, Math.min(8, Math.max(0, streak - 1)));
    const notes = permakill
      ? [baseNote, baseNote * 1.25, baseNote * 1.5, baseNote * 2.0]
      : headshot
        ? [baseNote * 1.25, baseNote * 1.5, baseNote * 2.0]
        : [baseNote, baseNote * 1.25];

    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = now + 0.04 + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = permakill ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2600;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(this.volume * 0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      osc.connect(filter).connect(g).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  public playGhostHunterFanfare(): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const chord = [293.66, 440, 587.33, 880]; // Heroic D-power fanfare
    chord.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, t);
      filter.frequency.exponentialRampToValueAtTime(3400, t + 0.28);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(this.volume * 0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(filter).connect(g).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.56);
    });
  }

  public playReload(): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    [0, 0.14].forEach((offset, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 420 : 680, now + offset);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(this.volume * 0.11, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
  }

  public playSwitchWeapon(): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.055);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.volume * 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playFootstep(silent: boolean): void {
    if (!this.ctx || !this.noiseBuffer || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = silent ? 280 : 480;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.volume * (silent ? 0.04 : 0.14), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.07);
  }

  public playBioTransform(toMutant: boolean): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(toMutant ? 140 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(toMutant ? 58 : 540, now + 0.42);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.42);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(this.volume * 0.34, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    osc.connect(filter).connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playCountdownTick(urgent: boolean): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 980 : 660, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(this.volume * (urgent ? 0.24 : 0.14), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playSupplyPickup(): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.05;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(this.volume * 0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public playMatchEnd(victory: boolean): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const notes = victory
      ? [392, 523.25, 659.25, 783.99]
      : [330, 293.66, 261.63, 196];
    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const t = now + idx * 0.11;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(this.volume * 0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(filter).connect(g).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.44);
    });
  }

  public playDamageTaken(): void {
    if (!this.ctx || this.volume <= 0.01) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(this.volume * 0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }
}
