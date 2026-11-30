/* ==========================================================================
   Doble A — Live Pad Mix (Colchón Ambiental / Worship Pad)
   Pad grabado en BASE + canales de síntesis Web Audio API
   ========================================================================== */
(function () {
    'use strict';

    const STORAGE_KEY = 'doblea_padmix_settings';
    const PAD_CHANNELS = ['BASE', 'CH2', 'CH3', 'CH4'];
    const BASE_PAD_FILE = 'Pads_Venda_Heavens_Pad_Heavens_Pad_C.m4a';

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
        eqLow: 0,
        eqMid: 0,
        eqHigh: 0,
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
                    base.eqLow = typeof parsed.eqLow === 'number' ? parsed.eqLow : DEFAULTS.eqLow;
                    base.eqMid = typeof parsed.eqMid === 'number' ? parsed.eqMid : DEFAULTS.eqMid;
                    base.eqHigh = typeof parsed.eqHigh === 'number' ? parsed.eqHigh : DEFAULTS.eqHigh;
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
            this.filter = null;
            this.gainNode = null;
            this.lfo = null;
            this.lfoGain = null;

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
        addOsc(type, freq, vol, detune) {
            const ctx = this.ctx;
            const osc = ctx.createOscillator();
            osc.type = type;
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
        }

        start() {
            const f = this.freqs;
            switch (this.presetId) {
                case 'pad1': {
                    for (let i = 0; i < f.length; i++) {
                        const base = f[i];
                        this.addOsc('triangle', base * 2, 0.12);
                        this.addOsc('triangle', base, 0.30);
                        this.addOsc('sine', base / 2, 0.14);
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
            if (this.lfo) { try { this.lfo.stop(); } catch (e) {} try { this.lfo.disconnect(); } catch (e) {} this.lfo = null; }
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
            this.eqLow = null;
            this.eqMid = null;
            this.eqHigh = null;
            this.eqComp = null;
            this.channelGains = {};
            this.voices = {};
            this.currentFreqs = [];
            this.stopTimeout = null;
            this.basePadAudio = null;
            this.baseFadeInterval = null;
            this.baseFadeGeneration = 0;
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
                // --- EQ Master ---
                this.eqLow = this.audioCtx.createBiquadFilter();
                this.eqLow.type = 'lowshelf';
                this.eqLow.frequency.value = 120;
                this.eqLow.gain.value = this.settings.eqLow;
                this.eqMid = this.audioCtx.createBiquadFilter();
                this.eqMid.type = 'peaking';
                this.eqMid.frequency.value = 850;
                this.eqMid.Q.value = 1;
                this.eqMid.gain.value = this.settings.eqMid;
                this.eqHigh = this.audioCtx.createBiquadFilter();
                this.eqHigh.type = 'highshelf';
                this.eqHigh.frequency.value = 3500;
                this.eqHigh.gain.value = this.settings.eqHigh;
                this.eqComp = this.audioCtx.createDynamicsCompressor();
                // Cadenas: masterGain -> cutoff -> EQ -> comp -> destination
                this.masterGain.connect(this.cutoffFilter);
                this.cutoffFilter.connect(this.eqLow);
                this.eqLow.connect(this.eqMid);
                this.eqMid.connect(this.eqHigh);
                this.eqHigh.connect(this.eqComp);
                this.eqComp.connect(this.audioCtx.destination);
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
            const freqs = chord.map((m) => midiToFreq(m));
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
                const url = new URL(`pads/${BASE_PAD_FILE}`, document.baseURI);
                const audio = new Audio(url.href);
                audio.loop = true;
                audio.preload = 'auto';
                audio.playsInline = true;
                audio.preservesPitch = false;
                if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = false;
                audio.addEventListener('error', () => {
                    this.handleBasePadPlaybackError(new Error('No se pudo reproducir el archivo M4A del pad base.'));
                });
                this.basePadAudio = audio;
            }

            const audio = this.basePadAudio;
            audio.playbackRate = this.calculatePadPlaybackRate(tone);
            if (!audio.paused) audio.pause();
            if (audio.readyState > 0) audio.currentTime = 0;
            this.fadeBaseAudio(0, 0);
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch((error) => this.handleBasePadPlaybackError(error));
            }
            this.fadeBaseAudio(this.getBaseTargetVolume(), this.settings.fadeIn);
        }

        getBaseTargetVolume() {
            return this.settings.masterVolume * this.settings.channels.BASE.volume;
        }

        fadeBaseAudio(targetVolume, durationSeconds, onComplete = null) {
            if (!this.basePadAudio) return;
            if (this.baseFadeInterval) {
                clearInterval(this.baseFadeInterval);
                this.baseFadeInterval = null;
            }
            const generation = ++this.baseFadeGeneration;
            const audio = this.basePadAudio;
            const startVolume = audio.volume;
            const target = Math.max(0, Math.min(1, targetVolume));
            const durationMs = Math.max(0, durationSeconds * 1000);
            if (durationMs === 0) {
                audio.volume = target;
                if (onComplete) onComplete();
                return;
            }

            const startedAt = Date.now();
            this.baseFadeInterval = setInterval(() => {
                if (generation !== this.baseFadeGeneration) return;
                const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
                audio.volume = startVolume + (target - startVolume) * progress;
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
                if (this.baseFadeInterval) {
                    clearInterval(this.baseFadeInterval);
                    this.baseFadeInterval = null;
                }
                this.baseFadeGeneration++;
                this.basePadAudio.pause();
                if (this.basePadAudio.readyState > 0) this.basePadAudio.currentTime = 0;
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
                    if (this.basePadAudio) this.basePadAudio.pause();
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
                this.fadeBaseAudio(this.getBaseTargetVolume(), 0.05);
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

        setEq(low, mid, high) {
            this.settings.eqLow = low;
            this.settings.eqMid = mid;
            this.settings.eqHigh = high;
            const ctx = this.audioCtx;
            if (ctx) {
                if (this.eqLow) { this.eqLow.gain.cancelScheduledValues(ctx.currentTime); this.eqLow.gain.setTargetAtTime(low, ctx.currentTime, 0.05); }
                if (this.eqMid) { this.eqMid.gain.cancelScheduledValues(ctx.currentTime); this.eqMid.gain.setTargetAtTime(mid, ctx.currentTime, 0.05); }
                if (this.eqHigh) { this.eqHigh.gain.cancelScheduledValues(ctx.currentTime); this.eqHigh.gain.setTargetAtTime(high, ctx.currentTime, 0.05); }
            }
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
                    this.fadeBaseAudio(this.getBaseTargetVolume(), 0.05);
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
            settings: { enabled: false, eqLow: 0, eqMid: 0, eqHigh: 0 }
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

function setPadMixEqLow(v) {
    const padMix = getPadMix();
    padMix.setEq(parseFloat(v), padMix.settings.eqMid, padMix.settings.eqHigh);
}

function setPadMixEqMid(v) {
    const padMix = getPadMix();
    padMix.setEq(padMix.settings.eqLow, parseFloat(v), padMix.settings.eqHigh);
}

function setPadMixEqHigh(v) {
    const padMix = getPadMix();
    padMix.setEq(padMix.settings.eqLow, padMix.settings.eqMid, parseFloat(v));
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


