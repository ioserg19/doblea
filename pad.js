/* ==========================================================================
   Doble A — Native audio pad mixer
   The native mixer keeps HTMLAudioElement playback; Live Pad adds Web Audio gains.
   ========================================================================== */
const PAD_CHANNEL_INFO = {
    BASE: {
        file: 'Pads_Venda_Heavens_Pad_Heavens_Pad_C.m4a',
        label: 'Heavens Pad'
    },
    CH2: {
        file: 'Pads_Venda_Agape_EFX_Pad_Agape_EFX_Pad_C.m4a',
        label: 'Agape EFX'
    },
    CH3: {
        file: 'Pads_Venda_Atmospheric_Pad_EFX_Atmospheric_Pad_EFX_C.m4a',
        label: 'Atmospheric Pad EFX'
    },
    CH4: {
        file: 'Pads_Venda_Worship_pad_Worship_Pad_C.m4a',
        label: 'Worship Pad'
    }
};

(function () {
    'use strict';

    const STORAGE_KEY = 'doblea_padmix_settings';
    const PAD_CHANNELS = Object.keys(PAD_CHANNEL_INFO);
    const EXTRA_CHANNELS = PAD_CHANNELS.filter((id) => id !== 'BASE');
    const LOOP_CROSSFADE_SECONDS = 1.25;
    const LOOP_START_MARGIN_SECONDS = 1;
    const MIN_FADE_SECONDS = 1;
    const MAX_FADE_SECONDS = 10;
    const DEFAULTS = {
        enabled: false,
        layersEnabled: true,
        masterVolume: 0.8,
        fadeIn: 2.5,
        fadeOut: 2,
        channels: {
            BASE: { volume: 0.55 },
            CH2: { volume: 0.1 },
            CH3: { volume: 0.1 },
            CH4: { volume: 0.1 }
        }
    };

    function loadSettings() {
        const settings = JSON.parse(JSON.stringify(DEFAULTS));
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const saved = raw ? JSON.parse(raw) : null;
            if (saved && typeof saved === 'object') {
                settings.enabled = !!saved.enabled;
                settings.layersEnabled = typeof saved.layersEnabled === 'boolean' ? saved.layersEnabled : true;
                settings.masterVolume = typeof saved.masterVolume === 'number' ? saved.masterVolume : DEFAULTS.masterVolume;
                settings.fadeIn = typeof saved.fadeIn === 'number' ? saved.fadeIn : DEFAULTS.fadeIn;
                settings.fadeOut = typeof saved.fadeOut === 'number' ? saved.fadeOut : DEFAULTS.fadeOut;
                if (saved.channels && typeof saved.channels === 'object') {
                    PAD_CHANNELS.forEach((id) => {
                        const volume = Number(saved.channels[id] && saved.channels[id].volume);
                        if (Number.isFinite(volume)) settings.channels[id].volume = volume;
                    });
                }
            }
        } catch (error) {
            console.warn('No se pudieron cargar los ajustes del pad:', error);
        }

        settings.masterVolume = Math.max(0, Math.min(1, settings.masterVolume));
        settings.fadeIn = Math.max(MIN_FADE_SECONDS, Math.min(MAX_FADE_SECONDS, settings.fadeIn));
        settings.fadeOut = Math.max(MIN_FADE_SECONDS, Math.min(MAX_FADE_SECONDS, settings.fadeOut));
        PAD_CHANNELS.forEach((id) => {
            const maxVolume = id === 'BASE' ? 1 : 0.5;
            settings.channels[id].volume = Math.max(0, Math.min(maxVolume, settings.channels[id].volume));
        });
        return settings;
    }

    class PadSynth {
        constructor(settings = loadSettings(), tone = null, audioContext = null, outputNode = null, voiceGain = null) {
            this.settings = settings;
            this.toneOverride = tone;
            this.audioContext = audioContext;
            this.outputNode = outputNode;
            this.voiceGain = voiceGain;
            this.voiceGainState = voiceGain ? {
                startValue: 0,
                targetValue: 0,
                startTime: audioContext.currentTime,
                endTime: audioContext.currentTime,
                curve: 'in'
            } : null;
            this.audioNodes = new WeakMap();
            this.isPlaying = false;
            this.audioChannels = {};
            this.stopTimeout = null;
        }

        getSettings() { return this.settings; }
        getMixEnabled() { return !!this.settings.enabled; }

        saveSettings() {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
            } catch (error) {
                console.warn('No se pudieron guardar los ajustes del pad:', error);
            }
        }

        getTone() {
            if (this.toneOverride) return this.toneOverride;
            const label = document.getElementById('current-tone-label');
            return (label && label.innerText || this.settings.lastTone || 'C').trim();
        }

        calculatePlaybackRate(tone) {
            const note = String(tone || 'C').replace(/m$/, '').replace(/maj.*$/, '');
            const normalized = typeof normalizeNote === 'function' ? normalizeNote(note) : note;
            const scale = typeof chromaticScale !== 'undefined'
                ? chromaticScale
                : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
            let semitones = scale.indexOf(normalized);
            if (semitones < 0) semitones = 0;
            if (!this.toneOverride && semitones > 6) semitones -= 12;
            return Math.pow(2, semitones / 12);
        }

        channelShouldPlay(channelId) {
            return this.settings.masterVolume > 0 &&
                (channelId === 'BASE' || this.settings.layersEnabled);
        }

        getTargetVolume(channelId) {
            return this.settings.masterVolume * this.settings.channels[channelId].volume;
        }

        syncTone() {
            if (!this.isPlaying) return;
            const playbackRate = this.calculatePlaybackRate(this.getTone());
            Object.keys(this.audioChannels).forEach((channelId) => {
                const state = this.audioChannels[channelId];
                [state.active, state.next].forEach((audio) => {
                    audio.playbackRate = playbackRate;
                });
            });
        }

        createChannelAudio(channelId) {
            const url = new URL(`pads/${PAD_CHANNEL_INFO[channelId].file}`, document.baseURI);
            const audio = new Audio(url.href);
            audio.preload = 'auto';
            audio.loop = false;
            audio.playsInline = true;
            audio.preservesPitch = false;
            if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = false;
            if (this.audioContext) {
                audio.volume = 1;
                const source = this.audioContext.createMediaElementSource(audio);
                const gain = this.audioContext.createGain();
                gain.gain.value = 0;
                source.connect(gain);
                gain.connect(this.voiceGain || this.outputNode || this.audioContext.destination);
                this.audioNodes.set(audio, {
                    source,
                    gain,
                    startValue: 0,
                    targetValue: 0,
                    startTime: this.audioContext.currentTime,
                    endTime: this.audioContext.currentTime
                });
            } else {
                audio.volume = 0;
            }
            audio.addEventListener('error', () => this.handlePlaybackError(channelId));
            audio.addEventListener('ended', () => this.handleChannelEnded(channelId, audio));
            return audio;
        }

        getAudioVolume(audio) {
            const nodes = this.audioNodes.get(audio);
            if (!nodes) return audio.volume;
            const now = this.audioContext.currentTime;
            const progress = nodes.endTime <= nodes.startTime
                ? 1
                : Math.max(0, Math.min(1, (now - nodes.startTime) / (nodes.endTime - nodes.startTime)));
            return nodes.startValue + (nodes.targetValue - nodes.startValue) * progress;
        }

        setAudioVolume(audio, volume) {
            const nodes = this.audioNodes.get(audio);
            if (!nodes) {
                audio.volume = volume;
                return;
            }
            const now = this.audioContext.currentTime;
            nodes.gain.gain.cancelScheduledValues(now);
            nodes.gain.gain.setValueAtTime(volume, now);
            nodes.startValue = volume;
            nodes.targetValue = volume;
            nodes.startTime = now;
            nodes.endTime = now;
        }

        rampAudioVolume(audio, target, durationSeconds) {
            const nodes = this.audioNodes.get(audio);
            if (!nodes) return;
            const now = this.audioContext.currentTime;
            const start = this.getAudioVolume(audio);
            nodes.gain.gain.cancelScheduledValues(now);
            nodes.gain.gain.setValueAtTime(start, now);
            nodes.gain.gain.linearRampToValueAtTime(target, now + durationSeconds);
            nodes.startValue = start;
            nodes.targetValue = target;
            nodes.startTime = now;
            nodes.endTime = now + durationSeconds;
        }

        getChannelState(channelId) {
            if (!this.audioChannels[channelId]) {
                const state = {
                    active: null,
                    next: null,
                    loopCheck: null,
                    crossfadeTimer: null,
                    fadeTimer: null,
                    crossfading: false,
                    crossfadeGeneration: 0,
                    fadeGeneration: 0
                };
                this.audioChannels[channelId] = state;
                state.active = this.createChannelAudio(channelId);
                state.next = this.createChannelAudio(channelId);
            }
            return this.audioChannels[channelId];
        }

        clearLoopTimers(state) {
            if (state.loopCheck) {
                clearInterval(state.loopCheck);
                state.loopCheck = null;
            }
            if (state.crossfadeTimer) {
                clearInterval(state.crossfadeTimer);
                state.crossfadeTimer = null;
            }
            state.crossfading = false;
            state.crossfadeGeneration++;
        }

        clearFadeTimer(state) {
            if (state.fadeTimer) {
                clearInterval(state.fadeTimer);
                state.fadeTimer = null;
            }
            state.fadeGeneration++;
        }

        releaseAudio(audio) {
            audio.pause();
            try { audio.currentTime = 0; } catch (error) { /* metadata may not be loaded */ }
            this.setAudioVolume(audio, 0);
            const nodes = this.audioNodes.get(audio);
            if (nodes) {
                nodes.source.disconnect();
                nodes.gain.disconnect();
                this.audioNodes.delete(audio);
            }
            audio.removeAttribute('src');
            audio.load();
        }

        stopChannel(channelId) {
            const state = this.audioChannels[channelId];
            if (!state) return;
            this.clearLoopTimers(state);
            this.clearFadeTimer(state);
            delete this.audioChannels[channelId];
            this.releaseAudio(state.active);
            this.releaseAudio(state.next);
        }

        stopAllChannels() {
            PAD_CHANNELS.forEach((id) => this.stopChannel(id));
        }

        handlePlaybackError(channelId) {
            if (!this.isPlaying || !this.channelShouldPlay(channelId) ||
                this.settings.channels[channelId].volume <= 0 ||
                !this.audioChannels[channelId]) return;

            const label = PAD_CHANNEL_INFO[channelId].label;
            const error = new Error(`No se pudo reproducir ${label} (${PAD_CHANNEL_INFO[channelId].file}).`);
            console.error('Error al reproducir un canal del pad:', error);
            this.stopChannel(channelId);
            if (this.audioContext && standalonePad.currentSynth === this &&
                Object.keys(this.audioChannels).length === 0) {
                standalonePad.synths = standalonePad.synths.filter((synth) => synth !== this);
                standalonePad.currentNote = null;
                standalonePad.currentSynth = null;
                updateStandalonePadUI();
                refreshPadMixHeader();
            }
            if (typeof showNotification === 'function') {
                showNotification(`⚠️ No se pudo reproducir el pad ${label}.`);
            }
        }

        startChannel(channelId) {
            if (!this.isPlaying || !this.channelShouldPlay(channelId) ||
                this.settings.channels[channelId].volume <= 0) {
                this.stopChannel(channelId);
                return;
            }

            this.stopChannel(channelId);
            const state = this.getChannelState(channelId);
            const playbackRate = this.calculatePlaybackRate(this.getTone());
            [state.active, state.next].forEach((audio) => {
                audio.playbackRate = playbackRate;
                this.setAudioVolume(audio, 0);
                audio.loop = false;
                audio.pause();
                if (audio.readyState > 0) audio.currentTime = 0;
            });

            const playPromise = state.active.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(() => this.handlePlaybackError(channelId));
            }
            if (this.voiceGain) {
                this.setAudioVolume(state.active, this.getTargetVolume(channelId));
            } else {
                this.fadeChannelVolume(channelId, this.getTargetVolume(channelId), this.settings.fadeIn, [state.active]);
            }
            state.loopCheck = setInterval(() => this.checkChannelLoop(channelId), 100);
        }

        fadeChannelVolume(channelId, targetVolume, durationSeconds, audios, onComplete = null) {
            const state = this.audioChannels[channelId];
            if (!state) return;
            this.clearFadeTimer(state);
            const generation = state.fadeGeneration;
            const startVolumes = audios.map((audio) => this.getAudioVolume(audio));
            const durationMs = Math.max(0, durationSeconds * 1000);
            const target = Math.max(0, Math.min(1, targetVolume));
            if (durationMs === 0) {
                audios.forEach((audio) => this.setAudioVolume(audio, target));
                if (onComplete) onComplete();
                return;
            }

            if (audios.length && audios.every((audio) => this.audioNodes.has(audio))) {
                audios.forEach((audio) => this.rampAudioVolume(audio, target, durationSeconds));
                state.fadeTimer = setTimeout(() => {
                    if (generation !== state.fadeGeneration) return;
                    state.fadeTimer = null;
                    if (onComplete) onComplete();
                }, durationMs);
                return;
            }

            const startedAt = Date.now();
            state.fadeTimer = setInterval(() => {
                if (generation !== state.fadeGeneration) return;
                const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
                audios.forEach((audio, index) => {
                    this.setAudioVolume(audio, startVolumes[index] + (target - startVolumes[index]) * progress);
                });
                if (progress === 1) {
                    clearInterval(state.fadeTimer);
                    state.fadeTimer = null;
                    if (onComplete) onComplete();
                }
            }, 30);
        }

        checkChannelLoop(channelId) {
            const state = this.audioChannels[channelId];
            if (!this.isPlaying || !state || state.active.paused || state.crossfading) return;
            const audio = state.active;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
            const rate = Math.max(0.5, audio.playbackRate || 1);
            const remaining = audio.duration - audio.currentTime;
            const startAt = (LOOP_CROSSFADE_SECONDS + LOOP_START_MARGIN_SECONDS) * rate;
            if (remaining <= startAt) this.startChannelCrossfade(channelId, false);
        }

        handleChannelEnded(channelId, audio) {
            const state = this.audioChannels[channelId];
            if (this.isPlaying && state && state.active === audio && !state.crossfading) {
                this.startChannelCrossfade(channelId, true);
            }
        }

        startChannelCrossfade(channelId, emergency) {
            const state = this.audioChannels[channelId];
            if (!this.isPlaying || !state || state.crossfading) return;
            const outgoing = state.active;
            const incoming = state.next;
            state.crossfading = true;
            const generation = ++state.crossfadeGeneration;
            incoming.playbackRate = outgoing.playbackRate;
            this.setAudioVolume(incoming, 0);
            if (incoming.readyState > 0) incoming.currentTime = 0;

            const beginFade = () => {
                if (generation !== state.crossfadeGeneration || !this.isPlaying) {
                    incoming.pause();
                    return;
                }
                if (emergency) {
                    outgoing.pause();
                    this.setAudioVolume(incoming, this.getTargetVolume(channelId));
                    state.active = incoming;
                    state.next = outgoing;
                    state.crossfading = false;
                    return;
                }

                const startedAt = Date.now();
                state.crossfadeTimer = setInterval(() => {
                    if (generation !== state.crossfadeGeneration || !this.isPlaying) return;
                    const progress = Math.min(1, (Date.now() - startedAt) / (LOOP_CROSSFADE_SECONDS * 1000));
                    const targetVolume = this.getTargetVolume(channelId);
                    this.setAudioVolume(outgoing, targetVolume * (1 - progress));
                    this.setAudioVolume(incoming, targetVolume * progress);
                    if (progress === 1) {
                        clearInterval(state.crossfadeTimer);
                        state.crossfadeTimer = null;
                        outgoing.pause();
                        if (outgoing.readyState > 0) outgoing.currentTime = 0;
                        state.active = incoming;
                        state.next = outgoing;
                        state.crossfading = false;
                    }
                }, 25);
            };

            const playPromise = incoming.play();
            if (playPromise && typeof playPromise.then === 'function') {
                playPromise.then(beginFade).catch(() => {
                    if (generation === state.crossfadeGeneration && this.isPlaying) {
                        this.handlePlaybackError(channelId);
                    }
                });
            } else {
                beginFade();
            }
        }

        getChannelConfig(channelId) {
            return { volume: this.settings.channels[channelId].volume };
        }

        async play() {
            if (this.isPlaying) return;
            if (this.stopTimeout) {
                clearTimeout(this.stopTimeout);
                this.stopTimeout = null;
            }
            this.isPlaying = true;
            try {
                PAD_CHANNELS.forEach((id) => {
                    if (this.channelShouldPlay(id) && this.settings.channels[id].volume > 0) {
                        this.startChannel(id);
                    }
                });
            } catch (error) {
                this.isPlaying = false;
                this.stopAllChannels();
                if (!this.audioContext) {
                    this.settings.enabled = false;
                    this.saveSettings();
                }
                console.error('Error al iniciar los pads:', error);
                if (typeof showNotification === 'function') {
                    showNotification('⚠️ No se pudieron iniciar los pads.');
                }
                if (typeof refreshPadMixHeader === 'function') refreshPadMixHeader();
                throw error;
            }
        }

        stop(fadeDuration = this.settings.fadeOut) {
            if (!this.isPlaying) return;
            this.isPlaying = false;
            const fade = Math.max(0.1, fadeDuration);
            PAD_CHANNELS.forEach((id) => {
                const state = this.audioChannels[id];
                if (!state) return;
                this.clearLoopTimers(state);
                const playing = [state.active, state.next].filter((audio) => !audio.paused);
                if (this.voiceGain) {
                    this.clearFadeTimer(state);
                } else {
                    this.fadeChannelVolume(id, 0, fade, playing, () => {
                        playing.forEach((audio) => audio.pause());
                    });
                }
            });
            if (this.stopTimeout) clearTimeout(this.stopTimeout);
            this.stopTimeout = setTimeout(() => {
                this.stopAllChannels();
                this.stopTimeout = null;
            }, (fade + 0.3) * 1000);
        }

        toggle() {
            if (this.isPlaying) {
                this.stop();
                return false;
            }
            this.play().catch(() => {});
            return true;
        }

        setMixEnabled(on) {
            this.settings.enabled = !!on;
            if (on) this.play().catch(() => {});
            else this.stop();
            this.saveSettings();
            return this.settings.enabled;
        }

        setLayersEnabled(on) {
            this.settings.layersEnabled = !!on;
            if (this.isPlaying) {
                if (on) EXTRA_CHANNELS.forEach((id) => this.startChannel(id));
                else EXTRA_CHANNELS.forEach((id) => this.stopChannel(id));
            }
            this.saveSettings();
            return this.settings.layersEnabled;
        }

        setMasterVolume(volume) {
            this.settings.masterVolume = Math.max(0, Math.min(1, volume));
            PAD_CHANNELS.forEach((id) => {
                const state = this.audioChannels[id];
                if (!state) return;
                if (this.settings.masterVolume === 0) {
                    this.stopChannel(id);
                } else if (this.isPlaying && state.crossfading && state.crossfadeTimer) {
                    return;
                } else if (this.isPlaying && !state.active.paused) {
                    this.fadeChannelVolume(id, this.getTargetVolume(id), 0.05, [state.active]);
                }
            });
            if (this.settings.masterVolume > 0 && this.isPlaying) {
                PAD_CHANNELS.forEach((id) => {
                    if (this.channelShouldPlay(id) && this.settings.channels[id].volume > 0 &&
                        !this.audioChannels[id]) this.startChannel(id);
                });
            }
            this.saveSettings();
        }

        setFadeIn(seconds) {
            this.settings.fadeIn = Math.max(MIN_FADE_SECONDS, Math.min(MAX_FADE_SECONDS, seconds));
            this.saveSettings();
        }

        setFadeOut(seconds) {
            this.settings.fadeOut = Math.max(MIN_FADE_SECONDS, Math.min(MAX_FADE_SECONDS, seconds));
            this.saveSettings();
        }

        setChannelVolume(channelId, volume) {
            const maxVolume = channelId === 'BASE' ? 1 : 0.5;
            const value = Math.max(0, Math.min(maxVolume, volume));
            this.settings.channels[channelId].volume = value;
            if (value === 0) {
                this.stopChannel(channelId);
            } else if (this.isPlaying && this.channelShouldPlay(channelId)) {
                const state = this.audioChannels[channelId];
                if (!state || state.active.paused) this.startChannel(channelId);
                else if (!state.crossfading || !state.crossfadeTimer) {
                    this.fadeChannelVolume(channelId, this.getTargetVolume(channelId), 0.05, [state.active]);
                }
            }
            this.saveSettings();
        }

        syncMixSettings() {
            if (!this.isPlaying) return;
            PAD_CHANNELS.forEach((channelId) => {
                if (!this.channelShouldPlay(channelId) ||
                    this.settings.channels[channelId].volume <= 0) {
                    this.stopChannel(channelId);
                    return;
                }

                const state = this.audioChannels[channelId];
                if (!state || state.active.paused) {
                    this.startChannel(channelId);
                } else if (!state.crossfading || !state.crossfadeTimer) {
                    this.fadeChannelVolume(
                        channelId,
                        this.getTargetVolume(channelId),
                        0.05,
                        [state.active]
                    );
                }
            });
        }

        restoreDefaults() {
            this.stop();
            const defaults = JSON.parse(JSON.stringify(DEFAULTS));
            Object.keys(this.settings).forEach((key) => delete this.settings[key]);
            Object.assign(this.settings, defaults);
            this.saveSettings();
        }
    }

    window.PadSynth = PadSynth;
    try {
        window.PadMix = new PadSynth();
    } catch (error) {
        console.error('PadMix init failed:', error);
        window.PadMix = {
            isPlaying: false,
            settings: { enabled: false, layersEnabled: false },
            stop: () => {},
            toggle: () => false,
            getMixEnabled: () => false
        };
    }
})();

function getPadMix() { return window.PadMix; }

function syncStandalonePadMix() {
    if (!standalonePad || !standalonePad.synths.length) return;
    const settings = getPadMix().settings;
    standalonePad.synths.forEach((synth) => {
        synth.settings = settings;
        synth.syncMixSettings();
    });
}

function togglePadMix() {
    const padMix = getPadMix();
    if (!padMix.isPlaying && isStandalonePadBusy()) {
        showNotification('Detén el Live Pad antes de iniciar el Pad Ambiental.');
        return false;
    }
    const on = padMix.toggle();
    refreshPadPlayButton();
    return on;
}

function togglePadMixEnabled() {
    const padMix = getPadMix();
    const enable = !padMix.getMixEnabled();
    if (enable && isStandalonePadBusy()) {
        refreshPadMixHeader();
        showNotification('Detén el Live Pad antes de iniciar el Pad Ambiental.');
        return;
    }
    padMix.setMixEnabled(enable);
    refreshPadMixHeader();
    refreshPadPlayButton();
}

function togglePadMixLayers() {
    const padMix = getPadMix();
    const toggle = document.getElementById('padmix-layers-toggle');
    padMix.setLayersEnabled(!!(toggle && toggle.checked));
    syncStandalonePadMix();
    refreshPadMixLayers();
}

function stopPadMix() {
    getPadMix().stop();
    refreshPadPlayButton();
}

function openPadSettings() {
    const modal = document.getElementById('pad-settings-modal');
    if (modal) modal.classList.remove('hidden');
    renderPadMixChannels();
    syncPadMixHeaderUI();
    const currentState = window.history.state;
    if (!currentState || !currentState.padMixer) {
        const nextState = currentState && typeof currentState === 'object'
            ? Object.assign({}, currentState)
            : {};
        nextState.padMixer = true;
        window.history.pushState(nextState, '', window.location.href);
    }
}

function closePadSettings() {
    const modal = document.getElementById('pad-settings-modal');
    if (!modal || modal.classList.contains('hidden')) return;
    if (window.history.state && window.history.state.padMixer) {
        window.history.back();
    } else {
        modal.classList.add('hidden');
    }
}

function renderPadMixChannels() {
    const container = document.getElementById('padmix-channels-container');
    if (!container) return;
    container.innerHTML = '';
    const padMix = getPadMix();
    Object.keys(PAD_CHANNEL_INFO).forEach((channelId) => {
        const config = padMix.getChannelConfig(channelId);
        const volumeLimit = channelId === 'BASE' ? 100 : 50;
        const card = document.createElement('div');
        card.className = 'bg-slate-900 border border-slate-800 rounded-xl p-2.5 space-y-2';
        card.innerHTML = `
            <div class="flex items-center justify-between">
                <span class="text-xs font-black text-amber-300 font-mono tracking-wider">${channelId}</span>
                <span id="pad-channel-vol-label_${channelId}" class="text-[10px] font-mono font-bold text-slate-300">${Math.round(config.volume * 100)}%</span>
            </div>
            <div class="w-full bg-slate-950 border border-amber-500/30 rounded-lg px-2 py-1.5 text-amber-300 font-semibold text-xs flex items-center gap-1.5"><span class="app-icon w-3.5 h-3.5 shrink-0" style="--icon: url('./assets/icons/disc-3.svg')" aria-hidden="true"></span>${PAD_CHANNEL_INFO[channelId].label}</div>
            <div class="flex items-center gap-2">
                <input type="range" id="pad-channel-volume_${channelId}" min="0" max="${volumeLimit}" value="${Math.min(volumeLimit, Math.round(config.volume * 100))}" oninput="setPadChannelVolume('${channelId}', this.value / 100)" class="flex-1 accent-amber-500 cursor-pointer">
            </div>
        `;
        container.appendChild(card);
    });
}

function setPadChannelVolume(channelId, volume) {
    getPadMix().setChannelVolume(channelId, volume);
    syncStandalonePadMix();
    const label = document.getElementById(`pad-channel-vol-label_${channelId}`);
    if (label) label.innerText = `${Math.round(volume * 100)}%`;
}

function setPadMixMasterVolume(value) {
    const volume = parseFloat(value);
    getPadMix().setMasterVolume(volume / 100);
    syncStandalonePadMix();
    const label = document.getElementById('pad-master-vol-val');
    if (label) label.innerText = `${Math.round(volume)}%`;
}

function setPadMixFadeIn(seconds) {
    const value = parseFloat(seconds);
    getPadMix().setFadeIn(value);
    const label = document.getElementById('pad-fadein-val');
    if (label) label.innerText = `${getPadMix().settings.fadeIn.toFixed(1)} s`;
}

function setPadMixFadeOut(seconds) {
    const value = parseFloat(seconds);
    getPadMix().setFadeOut(value);
    const label = document.getElementById('pad-fadeout-val');
    if (label) label.innerText = `${getPadMix().settings.fadeOut.toFixed(1)} s`;
}

function padMixRestoreDefaults() {
    getPadMix().restoreDefaults();
    syncStandalonePadMix();
    renderPadMixChannels();
    syncPadMixHeaderUI();
    refreshPadPlayButton();
}

function refreshPadPlayButton() {
    const button = document.getElementById('pad-play-btn');
    const on = getPadMix().isPlaying;
    if (!button) return;
    button.replaceChildren(
        createAppIcon(on ? 'square' : 'play', 'w-4 h-4'),
        document.createTextNode(' Pad')
    );
    button.className = on
        ? 'bg-red-600 hover:bg-red-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-lg shadow-red-600/40 shrink-0'
        : 'bg-slate-800 hover:bg-amber-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-sm shrink-0';
}

function refreshPadMixHeader() {
    const toggle = document.getElementById('padmix-global-toggle');
    if (!toggle) return;
    const container = document.getElementById('padmix-global-toggle-container');
    const hint = document.getElementById('padmix-master-hint');
    const standaloneBusy = isStandalonePadBusy();
    toggle.checked = getPadMix().getMixEnabled();
    toggle.disabled = standaloneBusy;
    toggle.setAttribute('aria-label', standaloneBusy
        ? 'Pad Ambiental deshabilitado mientras suena el Live Pad'
        : 'Activar o desactivar el Pad Ambiental');
    if (container) {
        container.title = standaloneBusy
            ? 'Detén el Live Pad para activar el Pad Ambiental.'
            : 'Activa o desactiva el Pad Ambiental.';
        container.classList.toggle('cursor-not-allowed', standaloneBusy);
        container.classList.toggle('cursor-pointer', !standaloneBusy);
        container.classList.toggle('opacity-50', standaloneBusy);
    }
    if (hint) hint.classList.toggle('hidden', !standaloneBusy);
    toggle.className = toggle.checked
        ? 'relative inline-flex h-6 w-12 items-center rounded-full bg-emerald-500 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/40'
        : 'relative inline-flex h-6 w-12 items-center rounded-full bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-500';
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
    const volume = getPadMix().settings.masterVolume;
    if (masterSlider) masterSlider.value = String(Math.round(volume * 100));
    if (masterLabel) masterLabel.innerText = `${Math.round(volume * 100)}%`;
    const fadeIn = getPadMix().settings.fadeIn;
    const fadeOut = getPadMix().settings.fadeOut;
    const fadeInSlider = document.getElementById('pad-fadein-slider');
    const fadeInLabel = document.getElementById('pad-fadein-val');
    const fadeOutSlider = document.getElementById('pad-fadeout-slider');
    const fadeOutLabel = document.getElementById('pad-fadeout-val');
    if (fadeInSlider) fadeInSlider.value = String(fadeIn);
    if (fadeInLabel) fadeInLabel.innerText = `${fadeIn.toFixed(1)} s`;
    if (fadeOutSlider) fadeOutSlider.value = String(fadeOut);
    if (fadeOutLabel) fadeOutLabel.innerText = `${fadeOut.toFixed(1)} s`;
}

const STANDALONE_PAD_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const STANDALONE_PAD_TRANSITION_SECONDS = 1.2;

const standalonePad = {
    audioContext: null,
    outputNode: null,
    currentNote: null,
    currentSynth: null,
    synths: []
};

function isStandalonePadBusy() {
    return standalonePad.synths.length > 0;
}

function isAmbientPadBusy() {
    const padMix = getPadMix();
    return !!(padMix.isPlaying || padMix.stopTimeout);
}

function getStandalonePadAudioContext() {
    if (standalonePad.audioContext) return standalonePad.audioContext;
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) {
        throw new Error('Este navegador no es compatible con Web Audio API.');
    }
    standalonePad.audioContext = new AudioContextConstructor();
    standalonePad.outputNode = standalonePad.audioContext.createDynamicsCompressor();
    standalonePad.outputNode.threshold.value = -6;
    standalonePad.outputNode.knee.value = 0;
    standalonePad.outputNode.ratio.value = 20;
    standalonePad.outputNode.attack.value = 0.003;
    standalonePad.outputNode.release.value = 0.25;
    standalonePad.outputNode.connect(standalonePad.audioContext.destination);
    return standalonePad.audioContext;
}

function getStandalonePadVoiceGain(synth) {
    const state = synth.voiceGainState;
    const now = synth.audioContext.currentTime;
    if (state.endTime <= state.startTime || now >= state.endTime) return state.targetValue;

    const progress = Math.max(0, Math.min(1, (now - state.startTime) / (state.endTime - state.startTime)));
    if (state.curve === 'out') {
        return state.startValue * Math.cos(progress * Math.PI / 2);
    }
    return state.startValue + (state.targetValue - state.startValue) * Math.sin(progress * Math.PI / 2);
}

function rampStandalonePadVoice(synth, target, durationSeconds, curve) {
    const state = synth.voiceGainState;
    const gain = synth.voiceGain.gain;
    const now = synth.audioContext.currentTime;
    const start = getStandalonePadVoiceGain(synth);
    gain.cancelScheduledValues(now);

    if (durationSeconds <= 0) {
        gain.setValueAtTime(target, now);
    } else if (typeof gain.setValueCurveAtTime === 'function') {
        const values = new Float32Array(33);
        for (let index = 0; index < values.length; index++) {
            const progress = index / (values.length - 1);
            values[index] = curve === 'out'
                ? start * Math.cos(progress * Math.PI / 2)
                : start + (target - start) * Math.sin(progress * Math.PI / 2);
        }
        gain.setValueCurveAtTime(values, now, durationSeconds);
    } else {
        gain.setValueAtTime(start, now);
        gain.linearRampToValueAtTime(target, now + durationSeconds);
    }

    state.startValue = start;
    state.targetValue = target;
    state.startTime = now;
    state.endTime = now + durationSeconds;
    state.curve = curve;
}

function updateStandalonePadUI() {
    document.querySelectorAll('[data-live-pad-note]').forEach((button) => {
        const active = button.dataset.livePadNote === standalonePad.currentNote;
        button.setAttribute('aria-pressed', String(active));
        button.className = active
            ? 'min-h-20 rounded-xl border border-amber-300 bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/30 ring-2 ring-amber-300/50 text-xl font-black transition-all duration-200 active:scale-95'
            : 'min-h-20 rounded-xl border border-slate-700 bg-slate-800 hover:border-amber-400/70 hover:bg-slate-700 text-white text-xl font-black transition-all duration-200 active:scale-95';
    });
}

function reportStandalonePadError(error) {
    console.error('Error en el Live Pad:', error);
    if (typeof showNotification === 'function') {
        showNotification('⚠️ No se pudo reproducir el Live Pad.');
    }
}

function toggleStandalonePadNote(note) {
    if (!STANDALONE_PAD_NOTES.includes(note)) {
        console.error(`Nota no válida para Live Pad: ${note}`);
        return;
    }

    if (standalonePad.currentNote === note) {
        standalonePad.currentNote = null;
        updateStandalonePadUI();
        retireStandalonePadSynth(standalonePad.currentSynth);
        standalonePad.currentSynth = null;
        refreshPadMixHeader();
        return;
    }

    if (isAmbientPadBusy()) {
        showNotification('Detén el Pad Ambiental antes de cambiar al Live Pad.');
        return;
    }

    let audioContext;
    try {
        audioContext = getStandalonePadAudioContext();
    } catch (error) {
        reportStandalonePadError(error);
        return;
    }

    const padMix = getPadMix();
    if (padMix.getMixEnabled()) {
        padMix.setMixEnabled(false);
        refreshPadMixHeader();
        refreshPadPlayButton();
    }

    if (audioContext.state === 'suspended') {
        audioContext.resume().catch((error) => {
            if (standalonePad.currentNote === note) stopStandalonePad();
            reportStandalonePadError(error);
        });
    }

    const settings = getPadMix().settings;
    const transitionDuration = Math.max(0.2, Math.min(
        STANDALONE_PAD_TRANSITION_SECONDS,
        settings.fadeIn,
        settings.fadeOut
    ));
    if (standalonePad.currentSynth) {
        retireStandalonePadSynth(standalonePad.currentSynth, transitionDuration);
    }

    const voiceGain = audioContext.createGain();
    voiceGain.gain.value = 0;
    voiceGain.connect(standalonePad.outputNode);
    const synth = new window.PadSynth(
        settings,
        note,
        audioContext,
        standalonePad.outputNode,
        voiceGain
    );
    standalonePad.synths.push(synth);
    standalonePad.currentNote = note;
    standalonePad.currentSynth = synth;
    updateStandalonePadUI();
    refreshPadMixHeader();

    rampStandalonePadVoice(synth, 1, transitionDuration, 'in');

    synth.play().catch((error) => {
        if (standalonePad.currentNote === note) {
            standalonePad.currentNote = null;
            standalonePad.currentSynth = null;
            updateStandalonePadUI();
        }
        retireStandalonePadSynth(synth);
    });
}

function retireStandalonePadSynth(synth, fadeDuration = synth && synth.settings.fadeOut) {
    if (!synth) return;
    if (!synth.isPlaying) {
        if (synth.voiceGain) synth.voiceGain.disconnect();
        standalonePad.synths = standalonePad.synths.filter((voice) => voice !== synth);
        refreshPadMixHeader();
        return;
    }
    const duration = Math.max(0.1, fadeDuration);
    rampStandalonePadVoice(synth, 0, duration, 'out');
    synth.stop(duration);
    setTimeout(() => {
        if (synth.voiceGain) synth.voiceGain.disconnect();
        standalonePad.synths = standalonePad.synths.filter((voice) => voice !== synth);
        refreshPadMixHeader();
    }, (duration + 0.5) * 1000);
}

function stopStandalonePad() {
    standalonePad.currentNote = null;
    updateStandalonePadUI();
    retireStandalonePadSynth(standalonePad.currentSynth);
    standalonePad.currentSynth = null;
    refreshPadMixHeader();
}

function openStandalonePad() {
    const modal = document.getElementById('live-pad-modal');
    if (modal) modal.classList.remove('hidden');
}

function closeStandalonePad() {
    const modal = document.getElementById('live-pad-modal');
    if (modal) modal.classList.add('hidden');
}
