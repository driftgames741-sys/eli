import type { RadioStation, WeatherMode } from './types';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * 100% native Web Audio API Procedural Audio & FM Radio Synth Engine (zero external MP3s):
 * - Helicopter blade chop ("thump-thump-thump") + turbine whine scaled with RPM/climb
 * - Firefighting SFX (Bambi Bucket water scooping, pouring stream, fire steam sizzle)
 * - Weather SFX (storm rain ambience + rolling thunder rumble)
 * - Aviation Radio SFX (dispatch chime, emergency alarm, clicks, touchdown, impact)
 * - 3-Station Procedural FM Radio Synthesizer: CHILLWAVE FM, SYNTH 80s, LO-FI NIGHTS
 */
export interface PartnerSoundSample {
  posX: number;
  posY: number;
  posZ: number;
  rotorRpm: number;
  speedNorm: number;
}

interface PartnerAudioChannel {
  rotorGain: GainNode;
  rotorFilter: BiquadFilterNode;
  rotorLfo: OscillatorNode;
  rotorLfoGain: GainNode;
  turbineOsc: OscillatorNode;
  turbineFilter: BiquadFilterNode;
  turbineGain: GainNode;
  panner: StereoPannerNode;
  pitchScale: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private mixCompressor: DynamicsCompressorNode | null = null;
  private rotorGain: GainNode | null = null;
  private rotorFilter: BiquadFilterNode | null = null;
  private rotorLfo: OscillatorNode | null = null;
  private rotorLfoGain: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private jetTurbineOsc: OscillatorNode | null = null;
  private jetTurbineFilter: BiquadFilterNode | null = null;
  private jetTurbineGain: GainNode | null = null;
  private jetExhaustFilter: BiquadFilterNode | null = null;
  private jetExhaustGain: GainNode | null = null;
  private jetAfterburnerFilter: BiquadFilterNode | null = null;
  private jetAfterburnerGain: GainNode | null = null;
  private readonly partnerChannels: PartnerAudioChannel[] = [];

  // Water, storm rain & howling cold blizzard wind continuous noise channels
  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private blizzardWindGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Phase 6: Soft mechanical rescue winch cable motor channel
  private winchOsc: OscillatorNode | null = null;
  private winchLfo: OscillatorNode | null = null;
  private winchGain: GainNode | null = null;

  // FM Radio synth bus & step sequencer
  private radioBus: GainNode | null = null;
  private radioStation: RadioStation = 'OFF';
  private radioTimerId: number | null = null;
  private radioStep = 0;

  private initialized = false;
  private muted = false;
  private masterVolume = 0.85;
  private radioVolume = 0.72;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.masterVolume * 0.48;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Soft dynamics compressor keeps player + Eli 1 + Eli 2 + weather clean without clipping
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 14;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.16;
      compressor.connect(master);
      this.mixCompressor = compressor;

      // Shared pink-ish noise buffer for helicopter rotor chop & rain
      const bufferSize = ctx.sampleRate * 2;
      const pinkBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = pinkBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.045 * white) / 1.045;
        lastOut = output[i];
        output[i] *= 2.8;
      }
      this.noiseBuffer = pinkBuffer;

      // Helicopter main rotor thump channel (starts silent at 0 RPM)
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = pinkBuffer;
      noiseSrc.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 95;
      filter.Q.value = 1.45;
      this.rotorFilter = filter;

      const rotorGain = ctx.createGain();
      rotorGain.gain.value = 0;
      this.rotorGain = rotorGain;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 2.4;
      this.rotorLfo = lfo;

      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0;
      this.rotorLfoGain = lfoGain;

      lfo.connect(lfoGain);
      lfoGain.connect(rotorGain.gain);

      noiseSrc.connect(filter);
      filter.connect(rotorGain);
      rotorGain.connect(compressor);

      // Subtle turbine hum (starts silent at 0 RPM)
      const turbineOsc = ctx.createOscillator();
      turbineOsc.type = 'triangle';
      turbineOsc.frequency.value = 160;
      this.turbineOsc = turbineOsc;

      const turbineFilter = ctx.createBiquadFilter();
      turbineFilter.type = 'bandpass';
      turbineFilter.frequency.value = 460;
      turbineFilter.Q.value = 2.1;

      const turbineGain = ctx.createGain();
      turbineGain.gain.value = 0;
      this.turbineGain = turbineGain;

      turbineOsc.connect(turbineFilter);
      turbineFilter.connect(turbineGain);
      turbineGain.connect(compressor);

      // Pre-allocated Fighter Jet propulsion channels (turbine whine + jet exhaust roar + afterburner rumble)
      const jetTurbineOsc = ctx.createOscillator();
      jetTurbineOsc.type = 'sawtooth';
      jetTurbineOsc.frequency.value = 340;
      this.jetTurbineOsc = jetTurbineOsc;

      const jetTurbineFilter = ctx.createBiquadFilter();
      jetTurbineFilter.type = 'bandpass';
      jetTurbineFilter.frequency.value = 980;
      jetTurbineFilter.Q.value = 2.4;
      this.jetTurbineFilter = jetTurbineFilter;

      const jetTurbineGain = ctx.createGain();
      jetTurbineGain.gain.value = 0;
      this.jetTurbineGain = jetTurbineGain;

      jetTurbineOsc.connect(jetTurbineFilter);
      jetTurbineFilter.connect(jetTurbineGain);
      jetTurbineGain.connect(compressor);
      jetTurbineOsc.start();

      const jetExhaustSrc = ctx.createBufferSource();
      jetExhaustSrc.buffer = pinkBuffer;
      jetExhaustSrc.loop = true;

      const jetExhaustFilter = ctx.createBiquadFilter();
      jetExhaustFilter.type = 'bandpass';
      jetExhaustFilter.frequency.value = 320;
      jetExhaustFilter.Q.value = 0.72;
      this.jetExhaustFilter = jetExhaustFilter;

      const jetExhaustGain = ctx.createGain();
      jetExhaustGain.gain.value = 0;
      this.jetExhaustGain = jetExhaustGain;

      jetExhaustSrc.connect(jetExhaustFilter);
      jetExhaustFilter.connect(jetExhaustGain);
      jetExhaustGain.connect(compressor);
      jetExhaustSrc.start();

      const jetAbSrc = ctx.createBufferSource();
      jetAbSrc.buffer = pinkBuffer;
      jetAbSrc.loop = true;

      const jetAfterburnerFilter = ctx.createBiquadFilter();
      jetAfterburnerFilter.type = 'lowpass';
      jetAfterburnerFilter.frequency.value = 140;
      jetAfterburnerFilter.Q.value = 1.15;
      this.jetAfterburnerFilter = jetAfterburnerFilter;

      const jetAfterburnerGain = ctx.createGain();
      jetAfterburnerGain.gain.value = 0;
      this.jetAfterburnerGain = jetAfterburnerGain;

      jetAbSrc.connect(jetAfterburnerFilter);
      jetAfterburnerFilter.connect(jetAfterburnerGain);
      jetAfterburnerGain.connect(compressor);
      jetAbSrc.start();

      // 2 Pre-allocated Spatial Partner Helicopter Channels (Eli 1 Mako & Eli 2 Heavy CH-47 Chinook)
      this.partnerChannels.length = 0;
      const pitchScales = [0.96, 0.68];
      for (let i = 0; i < 2; i++) {
        const pitchScale = pitchScales[i];
        const pNoise = ctx.createBufferSource();
        pNoise.buffer = pinkBuffer;
        pNoise.loop = true;

        const pFilter = ctx.createBiquadFilter();
        pFilter.type = 'lowpass';
        pFilter.frequency.value = 100;
        pFilter.Q.value = 1.35;

        const pRotorGain = ctx.createGain();
        pRotorGain.gain.value = 0;

        const pLfo = ctx.createOscillator();
        pLfo.type = 'sine';
        pLfo.frequency.value = 2.4 * pitchScale;

        const pLfoGain = ctx.createGain();
        pLfoGain.gain.value = 0;

        const pTurbineOsc = ctx.createOscillator();
        pTurbineOsc.type = 'triangle';
        pTurbineOsc.frequency.value = 175 * pitchScale;

        const pTurbineFilter = ctx.createBiquadFilter();
        pTurbineFilter.type = 'bandpass';
        pTurbineFilter.frequency.value = 480 * pitchScale;
        pTurbineFilter.Q.value = 2.0;

        const pTurbineGain = ctx.createGain();
        pTurbineGain.gain.value = 0;

        const panner = ctx.createStereoPanner();
        panner.pan.value = 0;

        pLfo.connect(pLfoGain);
        pLfoGain.connect(pRotorGain.gain);

        pNoise.connect(pFilter);
        pFilter.connect(pRotorGain);
        pRotorGain.connect(panner);

        pTurbineOsc.connect(pTurbineFilter);
        pTurbineFilter.connect(pTurbineGain);
        pTurbineGain.connect(panner);

        panner.connect(compressor);

        pNoise.start();
        pLfo.start();
        pTurbineOsc.start();

        this.partnerChannels.push({
          rotorGain: pRotorGain,
          rotorFilter: pFilter,
          rotorLfo: pLfo,
          rotorLfoGain: pLfoGain,
          turbineOsc: pTurbineOsc,
          turbineFilter: pTurbineFilter,
          turbineGain: pTurbineGain,
          panner,
          pitchScale,
        });
      }

      // White noise channel for Bambi Bucket water stream & fire steam sizzle
      const whiteBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const wData = whiteBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        wData[i] = Math.random() * 2 - 1;
      }

      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = whiteBuffer;
      waterSrc.loop = true;

      const waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'bandpass';
      waterFilter.frequency.value = 950;
      waterFilter.Q.value = 0.9;
      this.waterFilter = waterFilter;

      const waterGain = ctx.createGain();
      waterGain.gain.value = 0.0;
      this.waterGain = waterGain;

      waterSrc.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(master);

      // Continuous Storm Rain ambient noise channel
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = whiteBuffer;
      rainSrc.loop = true;

      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1450;
      rainFilter.Q.value = 0.55;

      const rainGain = ctx.createGain();
      rainGain.gain.value = 0.0;
      this.rainGain = rainGain;

      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(master);

      // Continuous Howling Cold Arctic Wind channel for Blizzard & high Alpine peaks
      const windHowlSrc = ctx.createBufferSource();
      windHowlSrc.buffer = pinkBuffer;
      windHowlSrc.loop = true;

      const windHowlFilter = ctx.createBiquadFilter();
      windHowlFilter.type = 'bandpass';
      windHowlFilter.frequency.value = 390;
      windHowlFilter.Q.value = 5.4;

      const windHowlLfo = ctx.createOscillator();
      windHowlLfo.type = 'sine';
      windHowlLfo.frequency.value = 0.14;

      const windHowlLfoDepth = ctx.createGain();
      windHowlLfoDepth.gain.value = 165;
      windHowlLfo.connect(windHowlLfoDepth);
      windHowlLfoDepth.connect(windHowlFilter.frequency);

      const windBedFilter = ctx.createBiquadFilter();
      windBedFilter.type = 'lowpass';
      windBedFilter.frequency.value = 240;
      windBedFilter.Q.value = 1.1;

      const windHowlSubGain = ctx.createGain();
      windHowlSubGain.gain.value = 0.72;
      const windBedSubGain = ctx.createGain();
      windBedSubGain.gain.value = 0.42;

      const blizzardWindGain = ctx.createGain();
      blizzardWindGain.gain.value = 0.0;
      this.blizzardWindGain = blizzardWindGain;

      windHowlSrc.connect(windHowlFilter);
      windHowlFilter.connect(windHowlSubGain);
      windHowlSubGain.connect(blizzardWindGain);

      windHowlSrc.connect(windBedFilter);
      windBedFilter.connect(windBedSubGain);
      windBedSubGain.connect(blizzardWindGain);

      blizzardWindGain.connect(master);

      // Phase 6: Soft mechanical rescue winch motor (filtered electric hoist whir)
      const winchOsc = ctx.createOscillator();
      winchOsc.type = 'sawtooth';
      winchOsc.frequency.value = 220;
      this.winchOsc = winchOsc;

      const winchFilter = ctx.createBiquadFilter();
      winchFilter.type = 'bandpass';
      winchFilter.frequency.value = 460;
      winchFilter.Q.value = 2.6;

      const winchGain = ctx.createGain();
      winchGain.gain.value = 0.0;
      this.winchGain = winchGain;

      const winchLfo = ctx.createOscillator();
      winchLfo.type = 'sine';
      winchLfo.frequency.value = 15;
      this.winchLfo = winchLfo;

      const winchLfoDepth = ctx.createGain();
      winchLfoDepth.gain.value = 18;
      winchLfo.connect(winchLfoDepth);
      winchLfoDepth.connect(winchOsc.frequency);

      winchOsc.connect(winchFilter);
      winchFilter.connect(winchGain);
      winchGain.connect(master);

      // FM Radio synth stereo bus
      const radioBus = ctx.createGain();
      radioBus.gain.value = this.radioVolume * 0.34;
      radioBus.connect(compressor);
      this.radioBus = radioBus;

      noiseSrc.start();
      lfo.start();
      turbineOsc.start();
      waterSrc.start();
      rainSrc.start();
      windHowlSrc.start();
      windHowlLfo.start();
      winchOsc.start();
      winchLfo.start();

      this.initialized = true;

      // Start FM Radio scheduler if a station was already selected before unlock
      if (this.radioStation !== 'OFF') {
        this.restartRadioLoop();
      }
    } catch {
      // Gracefully ignore restricted audio contexts
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume * 0.45,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterVolume > 0 && this.muted) {
      this.muted = false;
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.masterVolume * 0.45,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public getRadioVolume(): number {
    return this.radioVolume;
  }

  public setRadioVolume(vol: number): void {
    this.radioVolume = Math.max(0, Math.min(1, vol));
    if (this.radioBus && this.ctx) {
      this.radioBus.gain.setTargetAtTime(this.radioVolume * 0.34, this.ctx.currentTime, 0.04);
    }
  }

  public getRadioStation(): RadioStation {
    return this.radioStation;
  }

  public setRadioStation(station: RadioStation): void {
    this.radioStation = station;
    this.radioStep = 0;
    if (this.radioTimerId !== null) {
      window.clearInterval(this.radioTimerId);
      this.radioTimerId = null;
    }
    if (station !== 'OFF' && this.initialized) {
      this.restartRadioLoop();
    }
  }

  private restartRadioLoop(): void {
    if (this.radioTimerId !== null) {
      window.clearInterval(this.radioTimerId);
      this.radioTimerId = null;
    }
    if (this.radioStation === 'OFF' || !this.ctx || !this.radioBus) return;

    // 8th-note step intervals matched to each station's vibe
    const stepMs =
      this.radioStation === 'SYNTH_80S'
        ? 268 // ~112 BPM
        : this.radioStation === 'CHILLWAVE'
          ? 325 // ~92 BPM
          : 390; // ~77 BPM Lo-Fi Nights

    this.triggerRadioStep();
    this.radioTimerId = window.setInterval(() => {
      this.triggerRadioStep();
    }, stepMs);
  }

  private triggerRadioStep(): void {
    if (!this.ctx || !this.radioBus || this.muted || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const step = this.radioStep % 32;
    const bar = Math.floor(step / 8); // 0..3 (4-bar chord progression)
    const beatInBar = step % 8; // 0..7 (8th notes)

    if (this.radioStation === 'CHILLWAVE') {
      // Warm nostalgic maj7 progression: Fmaj7 -> G6 -> Em7 -> Am7
      const chords = [
        [53, 57, 60, 64],
        [55, 59, 62, 64],
        [52, 55, 59, 62],
        [45, 52, 55, 60],
      ];
      const bassNotes = [41, 43, 40, 45];
      const arpPattern = [0, 1, 2, 3, 2, 1, 3, 2];

      if (beatInBar === 0) {
        this.playSynthChord(chords[bar], now, 2.35, 'triangle', 0.09, 980);
        this.playSynthNote(bassNotes[bar], now, 1.9, 'sine', 0.14, 340);
      }
      // Gentle dreamy pluck arpeggio
      const arpNote = chords[bar][arpPattern[beatInBar]] + 12;
      this.playSynthNote(arpNote, now, 0.28, 'sine', 0.055, 1900);

      // Soft chill kick on 0 and 4
      if (beatInBar === 0 || beatInBar === 4) {
        this.playSoftKick(now, 0.12);
      }
    } else if (this.radioStation === 'SYNTH_80S') {
      // Driving retro-arcade synthwave: Am -> F -> C -> G
      const chords = [
        [57, 60, 64],
        [53, 57, 60],
        [48, 52, 55],
        [55, 59, 62],
      ];
      const bassRoot = [45, 41, 36, 43];
      const leadSeq = [69, 72, 76, 72, 71, 69, 67, 69];

      // Iconic pulsing 8th-note synth bass
      const oct = beatInBar % 2 === 1 ? 12 : 0;
      this.playSynthNote(bassRoot[bar] + oct, now, 0.21, 'sawtooth', 0.075, 520);

      if (beatInBar === 0) {
        this.playSynthChord(chords[bar], now, 1.85, 'sawtooth', 0.055, 1150);
      }
      if (beatInBar % 2 === 0) {
        this.playSynthNote(leadSeq[(bar * 2 + beatInBar / 2) % leadSeq.length], now, 0.34, 'triangle', 0.06, 2200);
      }
      if (beatInBar === 0 || beatInBar === 4) {
        this.playSoftKick(now, 0.16);
      }
      if (beatInBar === 2 || beatInBar === 6) {
        this.playSoftSnare(now, 0.07);
      }
    } else if (this.radioStation === 'LOFI_NIGHTS') {
      // Mellow nocturnal Rhodes/electric-piano jazz chords: Dm9 -> G13 -> Cmaj9 -> A7b9
      const chords = [
        [50, 53, 57, 60, 64],
        [43, 53, 57, 59, 64],
        [48, 52, 55, 59, 62],
        [45, 52, 55, 61],
      ];
      const bassRoot = [38, 43, 36, 45];

      if (beatInBar === 0 || beatInBar === 5) {
        const dur = beatInBar === 0 ? 1.8 : 0.95;
        this.playSynthChord(chords[bar], now, dur, 'sine', 0.085, 760);
      }
      if (beatInBar === 0) {
        this.playSynthNote(bassRoot[bar], now, 2.2, 'sine', 0.13, 280);
      }
      if (beatInBar === 0 || beatInBar === 3) {
        this.playSoftKick(now, 0.11);
      }
      if (beatInBar === 2 || beatInBar === 6) {
        this.playSoftSnare(now, 0.04);
      }
    }

    this.radioStep = (this.radioStep + 1) % 32;
  }

  private playSynthChord(
    midis: number[],
    startTime: number,
    duration: number,
    type: OscillatorType,
    vol: number,
    cutoff: number
  ): void {
    if (!this.ctx || !this.radioBus) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(vol, startTime + 0.08);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    filter.connect(env);
    env.connect(this.radioBus);

    for (const m of midis) {
      const osc = this.ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(midiToFreq(m), startTime);
      osc.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.04);
    }
  }

  private playSynthNote(
    midi: number,
    startTime: number,
    duration: number,
    type: OscillatorType,
    vol: number,
    cutoff: number
  ): void {
    if (!this.ctx || !this.radioBus) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(midiToFreq(midi), startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(vol, startTime + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.radioBus);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  private playSoftKick(startTime: number, vol: number): void {
    if (!this.ctx || !this.radioBus) return;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, startTime);
    osc.frequency.exponentialRampToValueAtTime(42, startTime + 0.14);
    env.gain.setValueAtTime(vol, startTime);
    env.gain.exponentialRampToValueAtTime(0.001, startTime + 0.17);
    osc.connect(env);
    env.connect(this.radioBus);
    osc.start(startTime);
    osc.stop(startTime + 0.18);
  }

  private playSoftSnare(startTime: number, vol: number): void {
    if (!this.ctx || !this.radioBus || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1400;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(vol, startTime);
    env.gain.exponentialRampToValueAtTime(0.001, startTime + 0.11);

    src.connect(hp);
    hp.connect(env);
    env.connect(this.radioBus);
    src.start(startTime);
    src.stop(startTime + 0.12);
  }

  public playEngineStarter(starting: boolean): void {
    if (!this.initialized || !this.ctx || !this.mixCompressor || this.muted) return;
    const t = this.ctx.currentTime;

    // Electric/pneumatic starter whine + ignition whoosh (or fuel cutoff sigh)
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    if (starting) {
      osc.frequency.setValueAtTime(115, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 1.45);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.055, t + 0.22);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.55);
      osc.connect(g);
      g.connect(this.mixCompressor);
      osc.start(t);
      osc.stop(t + 1.6);

      if (this.noiseBuffer) {
        const ign = this.ctx.createBufferSource();
        ign.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(420, t + 0.35);
        bp.frequency.exponentialRampToValueAtTime(980, t + 1.1);
        bp.Q.value = 1.6;
        const ignGain = this.ctx.createGain();
        ignGain.gain.setValueAtTime(0.001, t + 0.35);
        ignGain.gain.linearRampToValueAtTime(0.08, t + 0.55);
        ignGain.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
        ign.connect(bp);
        bp.connect(ignGain);
        ignGain.connect(this.mixCompressor);
        ign.start(t + 0.35);
        ign.stop(t + 1.4);
      }
    } else {
      osc.frequency.setValueAtTime(310, t);
      osc.frequency.exponentialRampToValueAtTime(88, t + 0.95);
      g.gain.setValueAtTime(0.035, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
      osc.connect(g);
      g.connect(this.mixCompressor);
      osc.start(t);
      osc.stop(t + 1.05);
    }
  }

  public silenceJetFlightSound(): void {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (this.jetTurbineGain) this.jetTurbineGain.gain.setTargetAtTime(0, t, 0.05);
    if (this.jetExhaustGain) this.jetExhaustGain.gain.setTargetAtTime(0, t, 0.05);
    if (this.jetAfterburnerGain) this.jetAfterburnerGain.gain.setTargetAtTime(0, t, 0.05);
  }

  public updateJetFlightSound(
    rpmNorm: number,
    throttleNorm: number,
    speedNorm: number,
    afterburnerNorm: number,
    active: boolean
  ): void {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;

    // Ensure helicopter rotor chop is completely silent while flying the jet
    if (this.rotorGain) this.rotorGain.gain.setTargetAtTime(0, t, 0.04);
    if (this.rotorLfoGain) this.rotorLfoGain.gain.setTargetAtTime(0, t, 0.04);
    if (this.turbineGain) this.turbineGain.gain.setTargetAtTime(0, t, 0.04);

    if (
      !this.jetTurbineOsc ||
      !this.jetTurbineFilter ||
      !this.jetTurbineGain ||
      !this.jetExhaustFilter ||
      !this.jetExhaustGain ||
      !this.jetAfterburnerFilter ||
      !this.jetAfterburnerGain
    ) {
      return;
    }

    const rpm = Math.max(0, Math.min(1.2, rpmNorm));
    if (!active || rpm <= 0.005) {
      this.jetTurbineGain.gain.setTargetAtTime(0, t, 0.05);
      this.jetExhaustGain.gain.setTargetAtTime(0, t, 0.05);
      this.jetAfterburnerGain.gain.setTargetAtTime(0, t, 0.05);
      return;
    }

    const thr = Math.max(0, Math.min(1, throttleNorm));
    const spd = Math.max(0, Math.min(1.2, speedNorm));
    const ab = Math.max(0, Math.min(1, afterburnerNorm));
    const rpmRamp = Math.min(1, rpm / 0.35);

    this.jetTurbineOsc.frequency.setTargetAtTime(
      290 + rpm * 460 + thr * 280 + ab * 140,
      t,
      0.06
    );
    this.jetTurbineFilter.frequency.setTargetAtTime(
      760 + rpm * 850 + thr * 620,
      t,
      0.06
    );
    this.jetTurbineGain.gain.setTargetAtTime(
      (0.012 + rpm * 0.022 + thr * 0.014) * rpmRamp,
      t,
      0.06
    );

    this.jetExhaustFilter.frequency.setTargetAtTime(
      210 + rpm * 220 + thr * 460 + spd * 340 + ab * 520,
      t,
      0.07
    );
    this.jetExhaustGain.gain.setTargetAtTime(
      (0.025 + rpm * 0.055 + thr * 0.145 + spd * 0.05 + ab * 0.095) * rpmRamp,
      t,
      0.06
    );

    this.jetAfterburnerFilter.frequency.setTargetAtTime(115 + ab * 165, t, 0.06);
    this.jetAfterburnerGain.gain.setTargetAtTime(
      (ab > 0.03 ? 0.06 + ab * 0.22 : 0) * rpmRamp,
      t,
      0.06
    );
  }

  public updateFlightSound(
    rpmNorm: number,
    throttleLoad: number,
    active: boolean,
    maxPowerNorm = 0,
    isHeavyTandem = false,
    pitchScale = 1.0
  ): void {
    this.silenceJetFlightSound();
    if (
      !this.initialized ||
      !this.ctx ||
      !this.rotorLfo ||
      !this.rotorGain ||
      !this.rotorFilter ||
      !this.rotorLfoGain ||
      !this.turbineOsc ||
      !this.turbineGain
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    const clampedRpm = Math.max(0, Math.min(1.25, rpmNorm));
    const scale = isHeavyTandem ? 1.0 : Math.max(0.7, Math.min(1.4, pitchScale));
    if (clampedRpm <= 0.005 || !active) {
      this.rotorGain.gain.setTargetAtTime(0, t, 0.045);
      this.rotorLfoGain.gain.setTargetAtTime(0, t, 0.045);
      this.turbineGain.gain.setTargetAtTime(0, t, 0.045);
      this.rotorLfo.frequency.setTargetAtTime(isHeavyTandem ? 1.6 : 2.2 * scale, t, 0.08);
      this.turbineOsc.frequency.setTargetAtTime(isHeavyTandem ? 105 : 140 * scale, t, 0.08);
      return;
    }

    const power = Math.max(0, Math.min(1, maxPowerNorm));
    const rpmRamp = Math.min(1, clampedRpm / 0.35);

    const chopFreq = isHeavyTandem
      ? 1.55 + clampedRpm * 10.9 + throttleLoad * 1.7 + power * 2.1
      : (2.0 + clampedRpm * 15.8 + throttleLoad * 2.4 + power * 3.2) * scale;
    this.rotorLfo.frequency.setTargetAtTime(chopFreq, t, 0.07);

    const baseVol =
      ((isHeavyTandem ? 0.026 : 0.02) +
        clampedRpm * (isHeavyTandem ? 0.178 : 0.155) +
        throttleLoad * (isHeavyTandem ? 0.078 : 0.07) +
        power * 0.028) *
      rpmRamp;
    this.rotorGain.gain.setTargetAtTime(baseVol, t, 0.07);
    this.rotorLfoGain.gain.setTargetAtTime(
      baseVol * ((isHeavyTandem ? 0.88 : 0.82) - Math.min(0.18, clampedRpm * 0.14)),
      t,
      0.07
    );

    this.rotorFilter.frequency.setTargetAtTime(
      isHeavyTandem
        ? 72 + clampedRpm * 155 + throttleLoad * 85 + power * 70
        : (85 + clampedRpm * 215 + throttleLoad * 115 + power * 95) * (0.94 + scale * 0.06),
      t,
      0.07
    );
    this.turbineOsc.frequency.setTargetAtTime(
      isHeavyTandem
        ? 104 + clampedRpm * 245 + throttleLoad * 45 + power * 80
        : (145 + clampedRpm * 365 + throttleLoad * 65 + power * 115) * scale,
      t,
      0.07
    );
    this.turbineGain.gain.setTargetAtTime(
      ((isHeavyTandem ? 0.005 : 0.004) + clampedRpm * (isHeavyTandem ? 0.021 : 0.018) + power * 0.01) *
        rpmRamp,
      t,
      0.07
    );
  }

  public silencePartnerFlightSounds(): void {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < this.partnerChannels.length; i++) {
      const ch = this.partnerChannels[i];
      ch.rotorGain.gain.setTargetAtTime(0, t, 0.05);
      ch.rotorLfoGain.gain.setTargetAtTime(0, t, 0.05);
      ch.turbineGain.gain.setTargetAtTime(0, t, 0.05);
    }
  }

  public updatePartnerFlightSounds(
    samples: readonly PartnerSoundSample[],
    camPosX: number,
    camPosY: number,
    camPosZ: number,
    camRightX: number,
    camRightZ: number,
    active: boolean
  ): void {
    if (!this.initialized || !this.ctx || this.partnerChannels.length === 0) return;
    const t = this.ctx.currentTime;
    const maxHearDist = 860;

    for (let i = 0; i < this.partnerChannels.length; i++) {
      const ch = this.partnerChannels[i];
      const s = samples[i];
      if (!active || !s || s.rotorRpm <= 0.005) {
        ch.rotorGain.gain.setTargetAtTime(0, t, 0.05);
        ch.rotorLfoGain.gain.setTargetAtTime(0, t, 0.05);
        ch.turbineGain.gain.setTargetAtTime(0, t, 0.05);
        continue;
      }

      const dx = s.posX - camPosX;
      const dy = s.posY - camPosY;
      const dz = s.posZ - camPosZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= maxHearDist) {
        ch.rotorGain.gain.setTargetAtTime(0, t, 0.06);
        ch.rotorLfoGain.gain.setTargetAtTime(0, t, 0.06);
        ch.turbineGain.gain.setTargetAtTime(0, t, 0.06);
        continue;
      }

      // Inverse distance attenuation with smooth outer boundary fade-out
      const atten = 1 / (1 + Math.pow(dist / 68, 1.45));
      const edgeFade = Math.max(0, Math.min(1, (maxHearDist - dist) / 140));
      const rpm = Math.max(0, Math.min(1.15, s.rotorRpm));
      const rpmRamp = Math.min(1, rpm / 0.35);
      const spatialVol = atten * edgeFade * rpmRamp;

      // Stereo panning relative to camera's right vector (left/right spatial separation)
      const horizDist = Math.hypot(dx, dz);
      const rightDot = horizDist > 0.5 ? (dx * camRightX + dz * camRightZ) / horizDist : 0;
      const panReach = Math.min(1, horizDist / 24);
      const panVal = Math.max(-0.92, Math.min(0.92, rightDot * panReach));
      ch.panner.pan.setTargetAtTime(panVal, t, 0.06);

      const isChinook = i === 1;
      const load = Math.max(0, Math.min(1, s.speedNorm));
      const chopFreq = (2.1 + rpm * 15.2 + load * 2.1) * ch.pitchScale;
      ch.rotorLfo.frequency.setTargetAtTime(chopFreq, t, 0.07);

      // High frequencies gently roll off with distance; Chinook carries deeper sub-bass tandem thump
      const airCutoff = Math.max(
        isChinook ? 72 : 85,
        (isChinook ? 82 + rpm * 165 + load * 48 : 95 + rpm * 195 + load * 60) *
          (1 - (dist / maxHearDist) * 0.42)
      );
      ch.rotorFilter.frequency.setTargetAtTime(airCutoff, t, 0.07);

      const rotorAmp =
        ((isChinook ? 0.028 : 0.022) + rpm * (isChinook ? 0.168 : 0.145) + load * 0.04) * spatialVol;
      ch.rotorGain.gain.setTargetAtTime(rotorAmp, t, 0.06);
      ch.rotorLfoGain.gain.setTargetAtTime(rotorAmp * (isChinook ? 0.84 : 0.78), t, 0.06);

      ch.turbineOsc.frequency.setTargetAtTime(
        (152 + rpm * 340 + load * 48) * ch.pitchScale,
        t,
        0.07
      );
      ch.turbineFilter.frequency.setTargetAtTime(480 * ch.pitchScale, t, 0.08);
      ch.turbineGain.gain.setTargetAtTime(
        ((isChinook ? 0.005 : 0.004) + rpm * (isChinook ? 0.017 : 0.015)) * spatialVol,
        t,
        0.06
      );
    }
  }

  public updateWaterSound(mode: 'none' | 'scoop' | 'dump' | 'steam'): void {
    if (!this.initialized || !this.ctx || !this.waterGain || !this.waterFilter) return;
    const t = this.ctx.currentTime;
    if (mode === 'none') {
      this.waterGain.gain.setTargetAtTime(0, t, 0.06);
      return;
    }
    if (mode === 'scoop') {
      this.waterFilter.frequency.setTargetAtTime(520, t, 0.06);
      this.waterGain.gain.setTargetAtTime(0.15, t, 0.06);
    } else if (mode === 'dump') {
      this.waterFilter.frequency.setTargetAtTime(1150, t, 0.05);
      this.waterGain.gain.setTargetAtTime(0.21, t, 0.05);
    } else if (mode === 'steam') {
      this.waterFilter.frequency.setTargetAtTime(2400, t, 0.04);
      this.waterGain.gain.setTargetAtTime(0.24, t, 0.04);
    }
  }

  public updateWeatherSound(
    weather: WeatherMode,
    active: boolean,
    alpineSnowFactor = 0
  ): void {
    if (!this.initialized || !this.ctx || !this.rainGain) return;
    const t = this.ctx.currentTime;
    const targetRainVol = weather === 'STORM' && active ? 0.165 : 0.0;
    this.rainGain.gain.setTargetAtTime(targetRainVol, t, 0.35);

    if (this.blizzardWindGain) {
      const targetWindVol = !active
        ? 0.0
        : weather === 'BLIZZARD'
          ? 0.145
          : alpineSnowFactor > 0.2
            ? Math.min(0.042, alpineSnowFactor * 0.045)
            : 0.0;
      this.blizzardWindGain.gain.setTargetAtTime(targetWindVol, t, 0.45);
    }
  }

  public updateWinchSound(mode: 'none' | 'lowering' | 'hoisting'): void {
    if (!this.initialized || !this.ctx || !this.winchGain || !this.winchOsc || !this.winchLfo) {
      return;
    }
    const t = this.ctx.currentTime;
    if (mode === 'none') {
      this.winchGain.gain.setTargetAtTime(0.0, t, 0.07);
      return;
    }
    if (mode === 'lowering') {
      this.winchOsc.frequency.setTargetAtTime(195, t, 0.08);
      this.winchLfo.frequency.setTargetAtTime(13, t, 0.08);
      this.winchGain.gain.setTargetAtTime(0.068, t, 0.07);
    } else {
      this.winchOsc.frequency.setTargetAtTime(265, t, 0.08);
      this.winchLfo.frequency.setTargetAtTime(18, t, 0.08);
      this.winchGain.gain.setTargetAtTime(0.082, t, 0.07);
    }
  }

  public playPoliceRadioComplete(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;

    // 1. Short police radio squelch static burst
    if (this.noiseBuffer) {
      const sqSrc = this.ctx.createBufferSource();
      sqSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850;
      bp.Q.value = 3.2;
      const sqGain = this.ctx.createGain();
      sqGain.gain.setValueAtTime(0.001, t);
      sqGain.gain.linearRampToValueAtTime(0.18, t + 0.02);
      sqGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      sqSrc.connect(bp);
      bp.connect(sqGain);
      sqGain.connect(this.masterGain);
      sqSrc.start(t);
      sqSrc.stop(t + 0.18);
    }

    // 2. Classic crisp dual-tone police radio acknowledgment chirp ("10-4 suspect in custody")
    const tones = [
      { freq: 1180, start: t + 0.06, dur: 0.09 },
      { freq: 1520, start: t + 0.17, dur: 0.11 },
    ];
    for (const tone of tones) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(tone.freq, tone.start);
      g.gain.setValueAtTime(0.16, tone.start);
      g.gain.exponentialRampToValueAtTime(0.001, tone.start + tone.dur);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(tone.start);
      osc.stop(tone.start + tone.dur + 0.02);
    }

    // 3. Brief stylized patrol siren whoop
    const siren = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    siren.type = 'sawtooth';
    const sFilter = this.ctx.createBiquadFilter();
    sFilter.type = 'lowpass';
    sFilter.frequency.value = 1400;

    siren.frequency.setValueAtTime(560, t + 0.3);
    siren.frequency.exponentialRampToValueAtTime(980, t + 0.52);
    siren.frequency.exponentialRampToValueAtTime(540, t + 0.74);
    sGain.gain.setValueAtTime(0.001, t + 0.3);
    sGain.gain.linearRampToValueAtTime(0.11, t + 0.35);
    sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.78);

    siren.connect(sFilter);
    sFilter.connect(sGain);
    sGain.connect(this.masterGain);
    siren.start(t + 0.3);
    siren.stop(t + 0.8);
  }

  public playThunder(distanceNorm = 0.45): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    const d = Math.max(0, Math.min(1, distanceNorm));
    const closeness = 1 - d;

    // 1. Sharp electrical thunderclap crack for closer strikes
    if (closeness > 0.25) {
      const crackSrc = this.ctx.createBufferSource();
      crackSrc.buffer = this.noiseBuffer;
      const crackBp = this.ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime(480 + closeness * 540, t);
      crackBp.frequency.exponentialRampToValueAtTime(110, t + 0.42);
      crackBp.Q.value = 0.9;

      const crackEnv = this.ctx.createGain();
      crackEnv.gain.setValueAtTime(0.001, t);
      crackEnv.gain.linearRampToValueAtTime(0.32 + closeness * 0.34, t + 0.025);
      crackEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.52);

      crackSrc.connect(crackBp);
      crackBp.connect(crackEnv);
      crackEnv.connect(this.masterGain);
      crackSrc.start(t);
      crackSrc.stop(t + 0.55);
    }

    // 2. Deep low-pass rolling thunder rumble with secondary reverberation swell
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(170 + closeness * 130, t);
    lp.frequency.exponentialRampToValueAtTime(52, t + 3.0);
    lp.Q.value = 1.25;

    const peakVol = 0.42 + closeness * 0.32;
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(peakVol, t + 0.11 + d * 0.16);
    env.gain.exponentialRampToValueAtTime(peakVol * 0.48, t + 0.72);
    env.gain.linearRampToValueAtTime(peakVol * 0.62, t + 1.05);
    env.gain.exponentialRampToValueAtTime(0.001, t + 3.2);

    src.connect(lp);
    lp.connect(env);
    env.connect(this.masterGain);
    src.start(t);
    src.stop(t + 3.3);
  }

  public playTouchdown(soft: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(soft ? 92 : 135, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + (soft ? 0.14 : 0.24));
    gain.gain.setValueAtTime(soft ? 0.28 : 0.52, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + (soft ? 0.16 : 0.28));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  public playImpact(severity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(120 + severity * 60, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.22);
    gain.gain.setValueAtTime(Math.min(0.65, 0.22 + severity * 0.35), t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.26);
  }

  public playChime(type: 'bonus' | 'radio' | 'click' | 'alarm'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;

    if (type === 'click') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680, t);
      osc.frequency.exponentialRampToValueAtTime(420, t + 0.05);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.07);
      return;
    }

    const notes =
      type === 'bonus'
        ? [523.25, 659.25, 783.99, 1046.5]
        : type === 'alarm'
          ? [880, 660, 880]
          : [740, 987.77];

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type === 'alarm' ? 'triangle' : 'sine';
      const start = t + idx * 0.09;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(type === 'alarm' ? 0.2 : 0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  public dispose(): void {
    if (this.radioTimerId !== null) {
      window.clearInterval(this.radioTimerId);
      this.radioTimerId = null;
    }
    this.partnerChannels.length = 0;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
