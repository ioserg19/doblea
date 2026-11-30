/* ==========================================================================
   Doble A — Live Pad Mix (Colchón Ambiental / Worship Pad)
   Pad grabado en BASE + canales de síntesis Web Audio API
   ========================================================================== */
(function () {
    'use strict';

    const STORAGE_KEY = 'doblea_padmix_settings';
    const PAD_CHANNELS = ['BASE', 'CH2', 'CH3', 'CH4'];
    const BASE_PAD_FILE = 'Pads_Venda_Heavens_Pad_Heavens_Pad_C.m4a';
    const BASE_LOOP_CROSSFADE_SECONDS = 1.25;
    const BASE_LOOP_START_MARGIN_SECONDS = 1;

    const PRESET_DEFS = [
        { id: 'pad1',   name: 'Pad 1 (Padrão)' },
        { id: 'shimmer', name: 'Pad Shimmer' },
        { id: 'analog', name: 'Analog Pad' },
        { id: 'worship', name: 'Worship Pad' },
        { id: 'strings', name: 'Warm Strings' },
        { id: 'sub',    name: 'Deep Sub Bass' }
    ];

    const DEFAULTS = {
        enabled: false,
        layersEnabled: true,
        masterVolume: 0.8,
        reverbAmount: 0.35,
        cutoff: 12000,
        fadeIn: 2.5,
        fadeOut: 2.0,
        channels: {
            BASE:   { preset: 'pad1',   volume: 0.55 },
            CH2:    { preset: 'pad1',   volume: 0.10 },
            CH3:    { preset: 'pad1',   volume: 0.10 },
            CH4:    { preset: 'pad1',   volume: 0.10 }
        },
    };

    const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

    function loadSettings() {
        const base = JSON.parse(JSON.stringify(DEFAULTS));
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    base.enabled = !!parsed.enabled;
                    base.layersEnabled = typeof parsed.layersEnabled === 'boolean' ? parsed.layersEnabled : true;
                    base.masterVolume = typeof parsed.masterVolume === 'number' ? parsed.masterVolume : DEFAULTS.masterVolume;
                    base.reverbAmount = typeof parsed.reverbAmount === 'number' ? parsed.reverbAmount : DEFAULTS.reverbAmount;
                    base.cutoff = typeof parsed.cutoff === 'number' ? parsed.cutoff : DEFAULTS.cutoff;
                    base.fadeIn = typeof parsed.fadeIn === 'number' ? parsed.fadeIn : DEFAULTS.fadeIn;
                    base.fadeOut = typeof parsed.fadeOut === 'number' ? parsed.fadeOut : DEFAULTS.fadeOut;
                    if (parsed.channels && typeof parsed.channels === 'object') {
                        Object.keys(base.channels).forEach((id) => {
                            if (parsed.channels[id]) base.channels[id] = Object.assign({}, base.channels[id], parsed.channels[id]);
                        });
                    }
                }
            }
        } catch (e) { /* usa defaults */ }
        Object.keys(base.channels).forEach((id) => {
            const maxVolume = id === 'BASE' ? 1 : 0.1;
            const volume = Number(base.channels[id].volume);
            base.channels[id].volume = Number.isFinite(volume)
                ? Math.max(0, Math.min(maxVolume, volume))
                : DEFAULTS.channels[id].volume;
        });
        return base;
    }

    class PadVoice {
        constructor(ctx, destination, presetId, freqs) {
            this.ctx = ctx;
            this.destination = destination;
            this.presetId = presetId;
            this.freqs = freqs.slice();
            this.sourceOscs = [];
            this.oscillatorGains = [];
            this.filter = null;
            this.gainNode = null;
            this.lfo = null;
            this.lfoGain = null;
            this.pad1Wave = presetId === 'pad1' && typeof ctx.createPeriodicWave === 'function'
                ? this.createPad1Wave(ctx)
                : null;

            const filter = ctx.createBiquadFilter();
            let type = 'lowpass';
            let freq = 650;
            let q = 0.8;
            let lfoFreq = 0;
            let lfoDepth = 0;

            if (presetId === 'pad1') { type = 'lowpass'; freq = 650; q = 0.8; lfoFreq = 0.06; lfoDepth = 40; }
            else if (presetId === 'shimmer') { type = 'lowpass'; freq = 2400; q = 0.7; lfoFreq = 0.04; lfoDepth = 900; }
            else if (presetId === 'analog') { type = 'lowpass'; freq = 580; q = 2.5; lfoFreq = 0; lfoDepth = 0; }
            else if (presetId === 'worship') { type = 'lowpass'; freq = 880; q = 0.9; lfoFreq = 0.12; lfoDepth = 260; }
            else if (presetId === 'strings') { type = 'lowpass'; freq = 1150; q = 0.8; lfoFreq = 0.05; lfoDepth = 120; }
            else if (presetId === 'sub') { type = 'lowpass'; freq = 280; q = 0.8; lfoFreq = 0; lfoDepth = 0; }

            filter.type = type;
            filter.frequency.value = freq;
            filter.Q.value = q;
            const gainNode = ctx.createGain();
            gainNode.gain.value = 0.9;
            filter.connect(gainNode);
            gainNode.connect(destination);
            this.filter = filter;
            this.gainNode = gainNode;

            if (lfoFreq > 0) {
                const lfo = ctx.createOscillator();
                lfo.type = 'sine';
                lfo.frequency.value = lfoFreq;
                const lfoGain = ctx.createGain();
                lfoGain.gain.value = lfoDepth;
                lfo.connect(lfoGain);
                lfoGain.connect(filter.frequency);
                this.lfo = lfo;
                this.lfoGain = lfoGain;
            }
        }
        createPad1Wave(ctx) {
            const real = new Float32Array(128);
            const imag = new Float32Array(128);
            const triangleScale = 8 / (Math.PI * Math.PI);
            imag[1] = 0.14;
            for (let harmonic = 1, sign = 1; harmonic < 32; harmonic += 2, sign *= -1) {
                const triangleAmplitude = sign * triangleScale / (harmonic * harmonic);
                const baseHarmonic = harmonic * 2;
                const octaveHarmonic = harmonic * 4;
                if (baseHarmonic < imag.length) imag[baseHarmonic] += 0.30 * triangleAmplitude;
                if (octaveHarmonic < imag.length) imag[octaveHarmonic] += 0.12 * triangleAmplitude;
            }
            return ctx.createPeriodicWave(real, imag, { disableNormalization: true });
        }

        addOsc(type, freq, vol, detune, periodicWave = null) {
            const ctx = this.ctx;
            const osc = ctx.createOscillator();
            if (periodicWave) osc.setPeriodicWave(periodicWave);
            else osc.type = type;
            osc.frequency.value = freq;
            if (detune) osc.detune.value = detune;
            const g = ctx.createGain();
            // Fade-in ultra corto (~15ms) para evitar clics de ataque
            g.gain.value = 0.0001;
            g.gain.setTargetAtTime(vol, ctx.currentTime + 0.015, 0.01);
            osc.connect(g);
            g.connect(this.filter);
            osc.start();
            this.sourceOscs.push(osc);
            this.oscillatorGains.push(g);
        }

        start() {
            const f = this.freqs;
            switch (this.presetId) {
                case 'pad1': {
                    for (let i = 0; i < f.length; i++) {
                        const base = f[i];
                        if (this.pad1Wave) {
                            this.addOsc('sine', base / 2, 1, 0, this.pad1Wave);
                        } else {
                            this.addOsc('triangle', base * 2, 0.12);
                            this.addOsc('triangle', base, 0.30);
                            this.addOsc('sine', base / 2, 0.14);
                        }
                    }
                    break;
                }
                case 'shimmer': {
                    const base = f[0] || 440;
                    [12, 19, 24, 26].forEach((semi) => this.addOsc('sine', base * Math.pow(2, semi / 12), 0.10));
                    break;
                }
                case 'analog': {
                    const base = f[0] || 440;
                    this.addOsc('sawtooth', base, 0.22, -6);
                    this.addOsc('sawtooth', base, 0.22, 6);
                    this.addOsc('sawtooth', base * 2, 0.10, -6);
                    this.addOsc('sawtooth', base * 2, 0.10, 6);
                    break;
                }
                case 'worship': {
                    const base = f[0] || 440;
                    [0.5, 1, 1.5, 2, 2.12].forEach((ratio) => this.addOsc('sine', base * ratio, 0.16));
                    break;
                }
                case 'strings': {
                    const base = f[0] || 440;
                    this.addOsc('sawtooth', base, 0.14);
                    this.addOsc('triangle', base * 1.5, 0.12);
                    this.addOsc('triangle', base * 2, 0.12);
                    this.addOsc('triangle', base * 2.5, 0.08);
                    break;
                }
                case 'sub': {
                    const base = f[0] || 440;
                    this.addOsc('sine', base / 2, 0.45);
                    this.addOsc('sine', base / 4, 0.30);
                    break;
                }
            }
        }

        stop() {
            this.sourceOscs.forEach((o) => { try { o.stop(); } catch (e) {} try { o.disconnect(); } catch (e) {} });
            this.sourceOscs = [];
            this.oscillatorGains.forEach((gain) => { try { gain.disconnect(); } catch (e) {} });
            this.oscillatorGains = [];
            if (this.lfo) { try { this.lfo.stop(); } catch (e) {} try { this.lfo.disconnect(); } catch (e) {} this.lfo = null; }
            if (this.lfoGain) { try { this.lfoGain.disconnect(); } catch (e) {} this.lfoGain = null; }
            try { this.filter.disconnect(); } catch (e) {}
            try { this.gainNode.disconnect(); } catch (e) {}
        }
    }

    class PadSynth {
        constructor() {
            this.settings = loadSettings();
            this.isPlaying = false;
            this.audioCtx = null;
            this.masterGain = null;
            this.masterCompressor = null;
            this.channelGains = {};
            this.voices = {};
            this.currentFreqs = [];
            this.stopTimeout = null;
            this.basePadAudio = null;
            this.basePadNextAudio = null;
            this.baseFadeInterval = null;
            this.baseFadeGeneration = 0;
            this.baseLoopCheckInterval = null;
            this.baseLoopFadeInterval = null;
            this.baseLoopFadeGeneration = 0;
            this.baseLoopCrossfading = false;
            this.playRequestId = 0;
        }

        getSettings() { return this.settings; }

        getMixEnabled() { return !!this.settings.enabled; }

        getAudioContext() {
            if (!this.audioCtx) {
                const AC = window.AudioContext || window.webkitAudioContext;
                this.audioCtx = new AC();
                this.masterGain = this.audioCtx.createGain();
                this.masterGain.gain.value = this.settings.masterVolume;
                // --- REVERB (ConvolverNode con IR sintético) ---
                this.reverbSend = this.audioCtx.createGain();
                this.reverbSend.gain.value = this.settings.reverbAmount || 0.35;
                this.convolver = this.audioCtx.createConvolver();
                this.convolver.buffer = this.generateReverbIR();
                this.reverbGain = this.audioCtx.createGain();
                this.reverbGain.gain.value = this.settings.reverbAmount || 0.35;
                // --- FILTRO CUTOFF MASTER (Lowpass) ---
                this.cutoffFilter = this.audioCtx.createBiquadFilter();
                this.cutoffFilter.type = 'lowpass';
                this.cutoffFilter.frequency.value = this.settings.cutoff;
                this.cutoffFilter.Q.value = 1;
                this.masterCompressor = this.audioCtx.createDynamicsCompressor();
                // Cadena: masterGain -> cutoff -> compresor -> destination
                this.masterGain.connect(this.cutoffFilter);
                this.cutoffFilter.connect(this.masterCompressor);
                this.masterCompressor.connect(this.audioCtx.destination);
                // Reverb por send: convolver -> reverbGain -> masterGain (antes del cutoff para mezclar limpio)
                this.convolver.connect(this.reverbGain);
                this.reverbGain.connect(this.masterGain);
                this.reverbSend.connect(this.convolver);
            }
            if (this.audioCtx.state === 'suspended') {
                this.audioCtx.resume();
            }
            return this.audioCtx;
        }

        generateReverbIR() {
            const ctx = this.audioCtx;
            const duration = 2.5; // segundos de cola de reverb
            const length = Math.floor(ctx.sampleRate * duration);
            const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
            for (let ch = 0; ch < 2; ch++) {
                const data = impulse.getChannelData(ch);
                for (let i = 0; i < length; i++) {
                    const t = i / length;
                    // Decay exponencial con ruido aleatorio (plato sencillo)
                    const decay = Math.exp(-t * 4);
                    const noise = (Math.random() * 2 - 1) * decay;
                    // Reflexiones iniciales más marcadas
                    data[i] = noise * (1 - t * 0.6);
                }
            }
            return impulse;
        }

        getChannelGain(channelId) {
            const ctx = this.getAudioContext();
            if (!this.channelGains[channelId]) {
                const g = ctx.createGain();
                g.gain.value = this.settings.channels[channelId].volume;
                g.connect(this.masterGain);
                if (channelId !== 'BASE') {
                    g.connect(this.reverbSend);
                }
                this.channelGains[channelId] = g;
            }
            return this.channelGains[channelId];
        }

        getToneInfo() {
            let tone = '';
            const label = document.getElementById('current-tone-label');
            if (label) tone = (label.innerText || '').trim();
            tone = tone || this.settings.lastTone || 'C';
            const isMinor = /m$/.test(tone) && !/maj/.test(tone);
            const clean = normalizeNote(String(tone).replace(/m$/, '').replace(/maj.*$/, ''));
            const idx = (typeof chromaticScale !== 'undefined') ? chromaticScale.indexOf(clean) : -1;
            const rootMidi = 60 + (idx === -1 ? 0 : idx);
            const minor = isMinor;
            const chord = minor ? [rootMidi, rootMidi + 3, rootMidi + 7] : [rootMidi, rootMidi + 4, rootMidi + 7];
            chord.push(minor ? rootMidi + 10 : rootMidi + 7);
            const freqs = Array.from(new Set(chord)).map((m) => midiToFreq(m));
            return { tone, isMinor, freqs: freqs };
        }

        syncTone() {
            const info = this.getToneInfo();
            this.currentFreqs = info.freqs;
            if (this.isPlaying) {
                if (this.basePadAudio && !this.basePadAudio.paused) {
                    this.basePadAudio.playbackRate = this.calculatePadPlaybackRate(info.tone);
                }
                PAD_CHANNELS.filter((id) => id !== 'BASE').forEach((id) => {
                    if (this.settings.layersEnabled) {
                        this.startChannel(id, this.settings.channels[id].preset);
                    } else {
                        this.stopChannel(id);
                    }
                });
            }
        }

        startChannel(channelId, presetId) {
            if (channelId !== 'BASE' && !this.settings.layersEnabled) {
                this.stopChannel(channelId);
                return;
            }
            if (this.settings.channels[channelId].volume <= 0) {
                this.stopChannel(channelId);
                return;
            }
            this.stopChannel(channelId);
            const ctx = this.getAudioContext();
            const dest = this.getChannelGain(channelId);
            const voice = new PadVoice(ctx, dest, presetId, this.currentFreqs);
            voice.start();
            this.voices[channelId] = voice;
        }

        calculatePadPlaybackRate(tone) {
            const cleanTone = normalizeNote(String(tone || 'C').replace(/m$/, '').replace(/maj.*$/, ''));
            const toneIndex = chromaticScale.indexOf(cleanTone);
            let semitones = toneIndex < 0 ? 0 : toneIndex;
            if (semitones > 6) semitones -= 12;
            return Math.pow(2, semitones / 12);
        }

        startBaseChannel(tone) {
            if (!this.basePadAudio) {
                this.basePadAudio = this.createBasePadAudio();
            }
            if (!this.basePadNextAudio) this.basePadNextAudio = this.createBasePadAudio();

            const audio = this.basePadAudio;
            this.clearBaseLoopTimers();
            [this.basePadAudio, this.basePadNextAudio].forEach((padAudio) => {
                padAudio.playbackRate = this.calculatePadPlaybackRate(tone);
                padAudio.loop = false;
                padAudio.pause();
                if (padAudio.readyState > 0) padAudio.currentTime = 0;
                padAudio.volume = 0;
            });
            this.fadeBaseAudio(0, 0);
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch((error) => this.handleBasePadPlaybackError(error));
            }
            this.fadeBaseAudio(this.getBaseTargetVolume(), this.settings.fadeIn);
            this.baseLoopCheckInterval = setInterval(() => this.checkBaseLoop(), 100);
        }

        createBasePadAudio() {
            const url = new URL(`pads/${BASE_PAD_FILE}`, document.baseURI);
            const audio = new Audio(url.href);
            audio.loop = false;
            audio.preload = 'auto';
            audio.playsInline = true;
            audio.preservesPitch = false;
            if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = false;
            audio.addEventListener('error', () => {
                this.handleBasePadPlaybackError(new Error('No se pudo reproducir el archivo M4A del pad base.'));
            });
            audio.addEventListener('ended', () => this.handleBasePadEnded(audio));
            return audio;
        }

        clearBaseLoopTimers() {
            if (this.baseLoopCheckInterval) {
                clearInterval(this.baseLoopCheckInterval);
                this.baseLoopCheckInterval = null;
            }
            if (this.baseLoopFadeInterval) {
                clearInterval(this.baseLoopFadeInterval);
                this.baseLoopFadeInterval = null;
            }
            this.baseLoopCrossfading = false;
            this.baseLoopFadeGeneration++;
        }

        checkBaseLoop() {
            const audio = this.basePadAudio;
            if (!this.isPlaying || !audio || audio.paused || this.baseLoopCrossfading) return;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
            const playbackRate = Math.max(0.5, audio.playbackRate || 1);
            const remaining = audio.duration - audio.currentTime;
            const startAt = (BASE_LOOP_CROSSFADE_SECONDS + BASE_LOOP_START_MARGIN_SECONDS) * playbackRate;
            if (remaining <= startAt) this.startBaseLoopCrossfade(false);
        }

        handleBasePadEnded(audio) {
            if (this.isPlaying && audio === this.basePadAudio && !this.baseLoopCrossfading) {
                this.startBaseLoopCrossfade(true);
            }
        }

        startBaseLoopCrossfade(emergency) {
            const outgoing = this.basePadAudio;
            const incoming = this.basePadNextAudio;
            if (!this.isPlaying || !outgoing || !incoming || this.baseLoopCrossfading) return;

            this.baseLoopCrossfading = true;
            const generation = ++this.baseLoopFadeGeneration;
            incoming.playbackRate = outgoing.playbackRate;
            incoming.volume = 0;
            if (incoming.readyState > 0) incoming.currentTime = 0;

            const beginFade = () => {
                if (generation !== this.baseLoopFadeGeneration || !this.isPlaying) {
                    incoming.pause();
                    return;
                }
                if (emergency) {
                    outgoing.pause();
                    incoming.volume = this.getBaseTargetVolume();
                    this.basePadAudio = incoming;
                    this.basePadNextAudio = outgoing;
                    this.baseLoopCrossfading = false;
                    return;
                }

                const startedAt = Date.now();
                this.baseLoopFadeInterval = setInterval(() => {
                    if (generation !== this.baseLoopFadeGeneration || !this.isPlaying) return;
                    const progress = Math.min(1, (Date.now() - startedAt) / (BASE_LOOP_CROSSFADE_SECONDS * 1000));
                    const targetVolume = this.getBaseTargetVolume();
                    outgoing.volume = targetVolume * (1 - progress);
                    incoming.volume = targetVolume * progress;
                    if (progress === 1) {
                        clearInterval(this.baseLoopFadeInterval);
                        this.baseLoopFadeInterval = null;
                        outgoing.pause();
                        if (outgoing.readyState > 0) outgoing.currentTime = 0;
                        this.basePadAudio = incoming;
                        this.basePadNextAudio = outgoing;
                        this.baseLoopCrossfading = false;
                    }
                }, 25);
            };

            const playPromise = incoming.play();
            if (playPromise && typeof playPromise.then === 'function') {
                playPromise.then(beginFade).catch((error) => {
                    if (generation === this.baseLoopFadeGeneration && this.isPlaying) {
                        this.baseLoopCrossfading = false;
                        this.handleBasePadPlaybackError(error);
                    }
                });
            } else {
                beginFade();
            }
        }

        getBaseTargetVolume() {
            return this.settings.masterVolume * this.settings.channels.BASE.volume;
        }

        fadeBaseAudio(targetVolume, durationSeconds, onComplete = null) {
            if (!this.basePadAudio) return;
            if (targetVolume === 0) this.clearBaseLoopTimers();
            if (this.baseFadeInterval) {
                clearInterval(this.baseFadeInterval);
                this.baseFadeInterval = null;
            }
            const generation = ++this.baseFadeGeneration;
            const target = Math.max(0, Math.min(1, targetVolume));
            const audios = target === 0
                ? [this.basePadAudio, this.basePadNextAudio].filter((audio) => audio && !audio.paused)
                : [this.basePadAudio];
            const startVolumes = audios.map((audio) => audio.volume);
            const durationMs = Math.max(0, durationSeconds * 1000);
            if (durationMs === 0) {
                audios.forEach((audio) => { audio.volume = target; });
                if (onComplete) onComplete();
                return;
            }

            const startedAt = Date.now();
            this.baseFadeInterval = setInterval(() => {
                if (generation !== this.baseFadeGeneration) return;
                const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
                audios.forEach((audio, index) => {
                    audio.volume = startVolumes[index] + (target - startVolumes[index]) * progress;
                });
                if (progress === 1) {
                    clearInterval(this.baseFadeInterval);
                    this.baseFadeInterval = null;
                    if (onComplete) onComplete();
                }
            }, 30);
        }

        handleBasePadPlaybackError(error) {
            if (!this.isPlaying) return;
            this.isPlaying = false;
            this.settings.enabled = false;
            this.playRequestId++;
            this.stopAllChannels();
            console.error('Error al reproducir el pad base:', error);
            if (typeof showNotification === 'function') {
                showNotification('⚠️ No se pudo reproducir el audio del pad base.');
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (storageError) { /* noop */ }
            if (typeof refreshPadMixHeader === 'function') refreshPadMixHeader();
            if (typeof refreshPadPlayButton === 'function') refreshPadPlayButton();
        }

        stopChannel(channelId) {
            if (channelId === 'BASE' && this.basePadAudio) {
                this.clearBaseLoopTimers();
                if (this.baseFadeInterval) {
                    clearInterval(this.baseFadeInterval);
                    this.baseFadeInterval = null;
                }
                this.baseFadeGeneration++;
                [this.basePadAudio, this.basePadNextAudio].forEach((audio) => {
                    if (!audio) return;
                    audio.pause();
                    if (audio.readyState > 0) audio.currentTime = 0;
                    audio.volume = 0;
                });
            }
            if (this.voices[channelId]) {
                try { this.voices[channelId].stop(); } catch (e) { /* noop */ }
                this.voices[channelId] = null;
            }
        }

        stopChannelHard(channelId) {
            this.stopChannel(channelId);
            const gain = this.channelGains[channelId];
            if (gain) {
                try { gain.disconnect(); } catch (e) { /* noop */ }
                this.channelGains[channelId] = null;
            }
        }

        stopAllChannels() {
            PAD_CHANNELS.forEach((id) => this.stopChannel(id));
        }
        async play() {
            if (this.isPlaying) return;
            if (this.stopTimeout) { clearTimeout(this.stopTimeout); this.stopTimeout = null; }
            this.isPlaying = true;
            const requestId = ++this.playRequestId;

            try {
                const info = this.getToneInfo();
                this.currentFreqs = info.freqs;
                const activeLayers = this.settings.layersEnabled &&
                    PAD_CHANNELS.some((id) => id !== 'BASE' && this.settings.channels[id].volume > 0);
                const ctx = activeLayers ? this.getAudioContext() : null;
                if (ctx) {
                    const now = ctx.currentTime;
                    const vol = Math.max(0.0001, this.settings.masterVolume);
                    const fade = Math.max(0.1, this.settings.fadeIn);
                    this.masterGain.gain.cancelScheduledValues(now);
                    this.masterGain.gain.setValueAtTime(0.0001, now);
                    this.masterGain.gain.exponentialRampToValueAtTime(vol, now + fade);
                }

                if (this.settings.channels.BASE.volume > 0) {
                    this.startBaseChannel(info.tone);
                }
                if (ctx) {
                    PAD_CHANNELS.filter((id) => id !== 'BASE').forEach((channelId) => {
                        this.startChannel(channelId, this.settings.channels[channelId].preset);
                    });
                }
            } catch (error) {
                if (requestId === this.playRequestId) {
                    this.isPlaying = false;
                    this.settings.enabled = false;
                    this.stopAllChannels();
                    console.error('Error al reproducir el pad base:', error);
                    if (typeof showNotification === 'function') {
                        showNotification('⚠️ No se pudo cargar el pad de la carpeta pads.');
                    }
                    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (storageError) { /* noop */ }
                    if (typeof refreshPadMixHeader === 'function') refreshPadMixHeader();
                }
                throw error;
            }
        }

        stop() {
            if (!this.isPlaying) return;
            this.isPlaying = false;
            this.playRequestId++;
            const ctx = this.audioCtx;
            const now = ctx ? ctx.currentTime : 0;
            const fade = Math.max(0.1, this.settings.fadeOut);
            if (ctx && this.masterGain) try {
                this.masterGain.gain.cancelScheduledValues(now);
                this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
                this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
            } catch (e) { /* noop */ }
            if (this.basePadAudio && !this.basePadAudio.paused) {
                this.fadeBaseAudio(0, fade, () => {
                    [this.basePadAudio, this.basePadNextAudio].forEach((audio) => {
                        if (audio) audio.pause();
                    });
                });
            }
            const delay = (fade + 0.3) * 1000;
            if (this.stopTimeout) clearTimeout(this.stopTimeout);
            this.stopTimeout = setTimeout(() => {
                this.stopAllChannels();
                this.stopTimeout = null;
            }, delay);
        }

        toggle() {
            if (this.isPlaying) { this.stop(); return false; }
            this.play().catch(() => {});
            return true;
        }

        setMixEnabled(on) {
            this.settings.enabled = !!on;
            if (on) { this.play().catch(() => {}); } else { this.stop(); }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
            return this.settings.enabled;
        }

        setLayersEnabled(on) {
            this.settings.layersEnabled = !!on;
            const extraChannels = PAD_CHANNELS.filter((id) => id !== 'BASE');
            if (this.isPlaying) {
                if (this.settings.layersEnabled) {
                    extraChannels.forEach((id) => this.startChannel(id, this.settings.channels[id].preset));
                } else {
                    extraChannels.forEach((id) => this.stopChannel(id));
                }
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
            return this.settings.layersEnabled;
        }


        setMasterVolume(v) {
            this.settings.masterVolume = Math.max(0, Math.min(1, v));
            const ctx = this.audioCtx;
            if (ctx && this.masterGain) {
                const now = ctx.currentTime;
                this.masterGain.gain.cancelScheduledValues(now);
                this.masterGain.gain.setTargetAtTime(this.settings.masterVolume, now, 0.05);
            }
            if (this.basePadAudio) {
                if (!this.baseLoopCrossfading || !this.baseLoopFadeInterval) {
                    this.fadeBaseAudio(this.getBaseTargetVolume(), 0.05);
                }
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        setFadeIn(s) {
            this.settings.fadeIn = Math.max(0.1, s);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        setFadeOut(s) {
            this.settings.fadeOut = Math.max(0.1, s);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        setReverbAmount(v) {
            this.settings.reverbAmount = Math.max(0, Math.min(1, v));
            const ctx = this.audioCtx;
            if (ctx && this.reverbGain) {
                const now = ctx.currentTime;
                this.reverbGain.gain.cancelScheduledValues(now);
                this.reverbGain.gain.setTargetAtTime(this.settings.reverbAmount, now, 0.05);
                this.reverbSend.gain.cancelScheduledValues(now);
                this.reverbSend.gain.setTargetAtTime(this.settings.reverbAmount, now, 0.05);
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        setCutoff(v) {
            this.settings.cutoff = Math.max(200, Math.min(20000, v));
            const ctx = this.audioCtx;
            if (ctx && this.cutoffFilter) {
                const now = ctx.currentTime;
                this.cutoffFilter.frequency.cancelScheduledValues(now);
                this.cutoffFilter.frequency.setTargetAtTime(this.settings.cutoff, now, 0.05);
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        getChannelConfig(channelId) {
            const ch = this.settings.channels[channelId];
            return { preset: ch.preset, volume: ch.volume };
        }

        setChannelVolume(channelId, v) {
            const maxVolume = channelId === 'BASE' ? 1 : 0.1;
            const val = Math.max(0, Math.min(maxVolume, v));
            this.settings.channels[channelId].volume = val;
            const ctx = this.audioCtx;
            const g = this.channelGains[channelId];
            if (channelId !== 'BASE' && ctx && g) {
                const now = ctx.currentTime;
                g.gain.cancelScheduledValues(now);
                g.gain.setTargetAtTime(val, now, 0.02);
            }
            if (val === 0) {
                this.stopChannel(channelId);
            } else if (channelId === 'BASE' && this.isPlaying) {
                if (!this.basePadAudio || this.basePadAudio.paused) {
                    this.startBaseChannel(this.getToneInfo().tone);
                } else {
                    if (!this.baseLoopCrossfading || !this.baseLoopFadeInterval) {
                        this.fadeBaseAudio(this.getBaseTargetVolume(), 0.05);
                    }
                }
            } else if (this.isPlaying && ctx && this.settings.layersEnabled) {
                if (!this.voices[channelId]) {
                    this.startChannel(channelId, this.settings.channels[channelId].preset);
                }
            } else if (channelId === 'BASE' && this.basePadAudio) {
                this.basePadAudio.volume = this.getBaseTargetVolume();
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        setChannelPreset(channelId, presetId) {
            if (channelId === 'BASE') return;
            this.settings.channels[channelId].preset = presetId;
            this.stopChannelHard(channelId);
            if (this.isPlaying && this.settings.layersEnabled && this.settings.channels[channelId].volume > 0) {
                const ctx = this.getAudioContext();
                const dest = this.getChannelGain(channelId);
                const voice = new PadVoice(ctx, dest, presetId, this.currentFreqs);
                voice.start();
                this.voices[channelId] = voice;
            }
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }

        restoreDefaults() {
            this.settings = JSON.parse(JSON.stringify(DEFAULTS));
            this.stop();
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { /* noop */ }
        }
    }

    window.PadSynth = PadSynth;
    try {
        window.PadMix = new PadSynth();
    } catch (e) {
        console.warn('PadMix init failed:', e);
        window.PadMix = {
            stop: () => {},
            toggle: () => false,
            getMixEnabled: () => false,
            syncTone: () => {},
            settings: { enabled: false }
        };
    }
})();

// ======================= API GLOBAL DEL MÓDULO PAD MIX =======================

const PRESET_OPTIONS = [
    { id: 'pad1',   name: 'Pad 1 (Padrão)' },
    { id: 'shimmer', name: 'Pad Shimmer' },
    { id: 'analog', name: 'Analog Pad' },
    { id: 'worship', name: 'Worship Pad' },
    { id: 'strings', name: 'Warm Strings' },
    { id: 'sub',    name: 'Deep Sub Bass' }
];

function getPadMix() { return window.PadMix; }

function togglePadMix() {
    const padMix = getPadMix();
    const on = padMix.toggle();
    refreshPadPlayButton();
    return on;
}

function togglePadMixEnabled() {
    const padMix = getPadMix();
    const on = !padMix.getMixEnabled();
    padMix.setMixEnabled(on);
    refreshPadMixHeader();
    refreshPadPlayButton();
}

function togglePadMixLayers() {
    const padMix = getPadMix();
    const toggle = document.getElementById('padmix-layers-toggle');
    padMix.setLayersEnabled(!!(toggle && toggle.checked));
    refreshPadMixLayers();
}

function stopPadMix() {
    const padMix = getPadMix();
    padMix.stop();
    refreshPadPlayButton();
}

function openPadSettings() {
    const modal = document.getElementById('pad-settings-modal');
    if (modal) modal.classList.remove('hidden');
    renderPadMixChannels();
    syncPadMixHeaderUI();
}

function closePadSettings() {
    const modal = document.getElementById('pad-settings-modal');
    if (modal) modal.classList.add('hidden');
}

function renderPadMixChannels() {
    const container = document.getElementById('padmix-channels-container');
    if (!container) return;
    container.innerHTML = '';
    const padMix = getPadMix();
    ['BASE', 'CH2', 'CH3', 'CH4'].forEach((channelId) => {
        const config = padMix.getChannelConfig(channelId);
        const volumeLimit = channelId === 'BASE' ? 100 : 10;
        const presetControl = channelId === 'BASE'
            ? '<div class="w-full bg-slate-950 border border-amber-500/30 rounded-lg px-2 py-1.5 text-amber-300 font-semibold text-xs">🎼 Pad grabado en C · Base</div>'
            : `
                <select id="pad-channel-preset_${channelId}" onchange="setPadChannelPreset('${channelId}', this.value)" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-white font-bold font-mono text-xs focus:border-amber-500 focus:outline-none">
                    ${PRESET_OPTIONS.map((p) => `<option value="${p.id}" ${p.id === config.preset ? 'selected' : ''}>${p.name}</option>`).join('')}
                </select>
            `;
        const card = document.createElement('div');
        card.className = 'bg-slate-900 border border-slate-800 rounded-xl p-2.5 space-y-2';
        card.innerHTML = `
            <div class="flex items-center justify-between">
                <span class="text-xs font-black text-amber-300 font-mono tracking-wider">${channelId}</span>
                <span id="pad-channel-vol-label_${channelId}" class="text-[10px] font-mono font-bold text-slate-300">${Math.round(config.volume * 100)}%</span>
            </div>
            ${presetControl}
            <div class="flex items-center gap-2">
                <input type="range" id="pad-channel-volume_${channelId}" min="0" max="${volumeLimit}" value="${Math.min(volumeLimit, Math.round(config.volume * 100))}" oninput="setPadChannelVolume('${channelId}', this.value / 100)" class="flex-1 accent-amber-500 cursor-pointer">
            </div>
        `;
        container.appendChild(card);
    });
}


function setPadChannelVolume(channelId, v) {
    const padMix = getPadMix();
    padMix.setChannelVolume(channelId, v);
    const label = document.getElementById(`pad-channel-vol-label_${channelId}`);
    if (label) label.innerText = `${Math.round(v * 100)}%`;
}

function setPadChannelPreset(channelId, presetId) {
    const padMix = getPadMix();
    padMix.setChannelPreset(channelId, presetId);
    renderPadMixChannels();
}

function setPadMixMasterVolume(v) {
    const padMix = getPadMix();
    const volume = parseFloat(v);
    padMix.setMasterVolume(volume / 100);
    const label = document.getElementById('pad-master-vol-val');
    if (label) label.innerText = `${Math.round(volume)}%`;
}

function setPadMixFadeIn(s) {
    const padMix = getPadMix();
    padMix.setFadeIn(parseFloat(s));
}

function setPadMixFadeOut(s) {
    const padMix = getPadMix();
    padMix.setFadeOut(parseFloat(s));
}

function setPadMixReverb(v) {
    const padMix = getPadMix();
    padMix.setReverbAmount(parseFloat(v) / 100);
    const lbl = document.getElementById('pad-reverb-val');
    if (lbl) lbl.innerText = `${Math.round(parseFloat(v))}%`;
}

function setPadMixCutoff(v) {
    const padMix = getPadMix();
    padMix.setCutoff(parseFloat(v));
    const lbl = document.getElementById('pad-cutoff-val');
    if (lbl) lbl.innerText = `${Math.round(parseFloat(v))} Hz`;
}


function padMixRestoreDefaults() {
    const padMix = getPadMix();
    padMix.restoreDefaults();
    renderPadMixChannels();
    syncPadMixHeaderUI();
    refreshPadPlayButton();
}

function refreshPadPlayButton() {
    const btn = document.getElementById('pad-play-btn');
    const padMix = getPadMix();
    const on = padMix.isPlaying;
    if (btn) {
        btn.innerHTML = on ? '⏹ Pad' : '🎵 Pad';
        if (on) {
            btn.className = 'bg-red-600 hover:bg-red-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-lg shadow-red-600/40 shrink-0';
        } else {
            btn.className = 'bg-slate-800 hover:bg-amber-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-sm shrink-0';
        }
    }
}

function refreshPadMixHeader() {
    const toggle = document.getElementById('padmix-global-toggle');
    if (toggle) {
        const padMix = getPadMix();
        toggle.checked = padMix.getMixEnabled();
        if (toggle.checked) {
            toggle.className = 'relative inline-flex h-6 w-12 items-center rounded-full bg-emerald-500 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/40';
        } else {
            toggle.className = 'relative inline-flex h-6 w-12 items-center rounded-full bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-500';
        }
    }
}

function refreshPadMixLayers() {
    const toggle = document.getElementById('padmix-layers-toggle');
    const label = document.getElementById('padmix-layers-status');
    const padMix = getPadMix();
    if (toggle) toggle.checked = padMix.settings.layersEnabled !== false;
    if (label) label.innerText = padMix.settings.layersEnabled === false ? 'Solo BASE' : 'CH2–CH4 activos';
}

function syncPadMixHeaderUI() {
    refreshPadMixHeader();
    refreshPadMixLayers();
    const masterSlider = document.getElementById('pad-master-volume');
    const masterLabel = document.getElementById('pad-master-vol-val');
    const masterVolume = getPadMix().settings.masterVolume;
    if (masterSlider) masterSlider.value = String(Math.round(masterVolume * 100));
    if (masterLabel) masterLabel.innerText = `${Math.round(masterVolume * 100)}%`;
}


