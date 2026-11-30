/* ==========================================================================
   Doble A — Native audio pad mixer
   All pad channels use HTMLAudioElement; no Web Audio processing.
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
        constructor() {
            this.settings = loadSettings();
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
            if (semitones > 6) semitones -= 12;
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
            audio.volume = 0;
            audio.addEventListener('error', () => this.handlePlaybackError(channelId));
            audio.addEventListener('ended', () => this.handleChannelEnded(channelId, audio));
            return audio;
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
            audio.volume = 0;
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
                audio.volume = 0;
                audio.loop = false;
                audio.pause();
                if (audio.readyState > 0) audio.currentTime = 0;
            });

            const playPromise = state.active.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(() => this.handlePlaybackError(channelId));
            }
            this.fadeChannelVolume(channelId, this.getTargetVolume(channelId), this.settings.fadeIn, [state.active]);
            state.loopCheck = setInterval(() => this.checkChannelLoop(channelId), 100);
        }

        fadeChannelVolume(channelId, targetVolume, durationSeconds, audios, onComplete = null) {
            const state = this.audioChannels[channelId];
            if (!state) return;
            this.clearFadeTimer(state);
            const generation = state.fadeGeneration;
            const startVolumes = audios.map((audio) => audio.volume);
            const durationMs = Math.max(0, durationSeconds * 1000);
            const target = Math.max(0, Math.min(1, targetVolume));
            if (durationMs === 0) {
                audios.forEach((audio) => { audio.volume = target; });
                if (onComplete) onComplete();
                return;
            }

            const startedAt = Date.now();
            state.fadeTimer = setInterval(() => {
                if (generation !== state.fadeGeneration) return;
                const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
                audios.forEach((audio, index) => {
                    audio.volume = startVolumes[index] + (target - startVolumes[index]) * progress;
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
            incoming.volume = 0;
            if (incoming.readyState > 0) incoming.currentTime = 0;

            const beginFade = () => {
                if (generation !== state.crossfadeGeneration || !this.isPlaying) {
                    incoming.pause();
                    return;
                }
                if (emergency) {
                    outgoing.pause();
                    incoming.volume = this.getTargetVolume(channelId);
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
                    outgoing.volume = targetVolume * (1 - progress);
                    incoming.volume = targetVolume * progress;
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
                this.settings.enabled = false;
                this.saveSettings();
                console.error('Error al iniciar los pads:', error);
                if (typeof showNotification === 'function') {
                    showNotification('⚠️ No se pudieron iniciar los pads.');
                }
                if (typeof refreshPadMixHeader === 'function') refreshPadMixHeader();
                throw error;
            }
        }

        stop() {
            if (!this.isPlaying) return;
            this.isPlaying = false;
            const fade = Math.max(0.1, this.settings.fadeOut);
            PAD_CHANNELS.forEach((id) => {
                const state = this.audioChannels[id];
                if (!state) return;
                this.clearLoopTimers(state);
                const playing = [state.active, state.next].filter((audio) => !audio.paused);
                this.fadeChannelVolume(id, 0, fade, playing, () => {
                    playing.forEach((audio) => audio.pause());
                });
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

        restoreDefaults() {
            this.settings = JSON.parse(JSON.stringify(DEFAULTS));
            this.stop();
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

function togglePadMix() {
    const on = getPadMix().toggle();
    refreshPadPlayButton();
    return on;
}

function togglePadMixEnabled() {
    const padMix = getPadMix();
    padMix.setMixEnabled(!padMix.getMixEnabled());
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
            <div class="w-full bg-slate-950 border border-amber-500/30 rounded-lg px-2 py-1.5 text-amber-300 font-semibold text-xs">🎼 ${PAD_CHANNEL_INFO[channelId].label}</div>
            <div class="flex items-center gap-2">
                <input type="range" id="pad-channel-volume_${channelId}" min="0" max="${volumeLimit}" value="${Math.min(volumeLimit, Math.round(config.volume * 100))}" oninput="setPadChannelVolume('${channelId}', this.value / 100)" class="flex-1 accent-amber-500 cursor-pointer">
            </div>
        `;
        container.appendChild(card);
    });
}

function setPadChannelVolume(channelId, volume) {
    getPadMix().setChannelVolume(channelId, volume);
    const label = document.getElementById(`pad-channel-vol-label_${channelId}`);
    if (label) label.innerText = `${Math.round(volume * 100)}%`;
}

function setPadMixMasterVolume(value) {
    const volume = parseFloat(value);
    getPadMix().setMasterVolume(volume / 100);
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
    renderPadMixChannels();
    syncPadMixHeaderUI();
    refreshPadPlayButton();
}

function refreshPadPlayButton() {
    const button = document.getElementById('pad-play-btn');
    const on = getPadMix().isPlaying;
    if (!button) return;
    button.innerHTML = on ? '⏹ Pad' : '🎵 Pad';
    button.className = on
        ? 'bg-red-600 hover:bg-red-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-lg shadow-red-600/40 shrink-0'
        : 'bg-slate-800 hover:bg-amber-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition font-bold flex items-center gap-1 shadow-sm shrink-0';
}

function refreshPadMixHeader() {
    const toggle = document.getElementById('padmix-global-toggle');
    if (!toggle) return;
    toggle.checked = getPadMix().getMixEnabled();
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
