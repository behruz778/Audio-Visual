import type { EqPresetId, PlaybackEngineMode, Track } from '../types/music';
import { EQ_FREQUENCIES, EQ_PRESETS } from '../utils/lyricsSync';
import {
  buildPositionStatePayload,
  isEqFlat,
  resolveArtworkUrl,
} from '../utils/audioSessionHelpers';
import { getLocalAudioBlob } from './db';
import { resolveFullAudioForTrack, type ResolvedFullTrack } from './musicSearch';

export interface AudioEngineSnapshot {
  isPlaying: boolean;
  isLoading: boolean;
  duration: number;
  volume: number;
  playbackMode: PlaybackEngineMode;
  youtubeVideoId: string | null;
  eqActive: boolean;
  eqBypassReason: string | null;
  error: string | null;
}

type StateListener = (snapshot: AudioEngineSnapshot) => void;
type TimeListener = (currentTime: number) => void;

interface FullPlayerInstance {
  loadVideoById: (args: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (vol: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
}

interface YTGlobal {
  Player: new (
    elementId: string | HTMLElement,
    options: {
      height?: string;
      width?: string;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => FullPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface PreResolvedEntry {
  streamUrl: string | null;
  duration: number;
  candidates: Array<{ videoId: string; duration: number }>;
  isBlobUrl?: boolean;
}

let ytApiPromise: Promise<YTGlobal> | null = null;

function loadFullTrackPlayerApi(): Promise<YTGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser talab qilinadi'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTGlobal>((resolve, reject) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('To‘liq pleyer moduli yuklanmadi'));
    }, 10000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      prevCallback?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('To‘liq pleyer tayyor emas'));
      }
    };

    const existingScript = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Pleyer skriptini yuklab bo‘lmadi'));
      };
      document.head.appendChild(tag);
    }
  });

  return ytApiPromise;
}

function configurePersistentAudioElement(el: HTMLAudioElement, withCors: boolean) {
  el.preload = 'auto';
  // Ensure inline background-safe playback on iOS Safari & iOS PWA
  (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
  el.setAttribute('playsinline', '');
  el.setAttribute('webkit-playsinline', '');
  if (withCors) {
    el.crossOrigin = 'anonymous';
  }
}

/**
 * Background-Safe Single-Source Audio Engine for iOS Safari, iOS PWA, and Android Chrome:
 * 1. Persistent native HTML5 <audio> (`nativeAudio`) reused across tracks — zero iOS gesture loss,
 *    never paused/recreated on visibilitychange/blur/pagehide, never routed through Web Audio by default.
 * 2. Separate CORS-enabled EQ <audio> (`eqAudio`) swapped synchronously inside the user's EQ gesture
 *    only when non-Flat EQ is enabled, with instant automatic CORS fallback back to `nativeAudio`.
 * 3. Strict MediaSession API lifecycle (`metadata`, `playbackState`, `setActionHandler`, guarded `setPositionState`).
 * 4. Background-safe synchronous auto-next using pre-resolved next-track stream URLs.
 */
class AudioEngine {
  private readonly nativeAudio: HTMLAudioElement;
  private readonly eqAudio: HTMLAudioElement;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private usingEqElement = false;
  private activeStreamUrl: string | null = null;

  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private corsBlockedUrls = new Set<string>();

  private fullPlayer: FullPlayerInstance | null = null;
  private fullReady = false;
  private fullInitPromise: Promise<FullPlayerInstance> | null = null;
  private fullClockInterval: number | null = null;
  private stallCheckTimer: number | null = null;
  private usingIframeBackend = false;

  private candidates: Array<{ videoId: string; duration: number }> = [];
  private candidateIndex = 0;
  private failedVideoIds = new Set<string>();
  private activeStartSeconds = 0;
  private activeAutoPlay = true;

  private currentTrack: Track | null = null;
  private nextTrackCandidate: Track | null = null;
  private preResolvedByTrackId = new Map<string, PreResolvedEntry>();
  private inFlightPrefetchIds = new Set<string>();
  private activeBlobUrl: string | null = null;

  private currentGains: number[] = [...EQ_PRESETS[0].gains];
  private currentTimeSec = 0;
  private lastHtmlTimeEmit = 0;
  private lastPositionSyncAt = 0;

  private stateListeners = new Set<StateListener>();
  private timeListeners = new Set<TimeListener>();

  private onNextCallback: (() => void) | null = null;
  private onPrevCallback: (() => void) | null = null;
  private onEndedCallback: (() => void) | null = null;
  private canAutoAdvanceCallback: (() => boolean) | null = null;
  private onAutoAdvancedCallback: ((nextTrack: Track) => void) | null = null;
  private onNoticeCallback: ((message: string) => void) | null = null;

  private loadSequence = 0;
  private mediaHandlersRegistered = false;

  private state: AudioEngineSnapshot = {
    isPlaying: false,
    isLoading: false,
    duration: 0,
    volume: 0.85,
    playbackMode: 'full',
    youtubeVideoId: null,
    eqActive: false,
    eqBypassReason: null,
    error: null,
  };

  constructor() {
    this.nativeAudio = new Audio();
    configurePersistentAudioElement(this.nativeAudio, false);
    this.nativeAudio.volume = this.state.volume;

    this.eqAudio = new Audio();
    configurePersistentAudioElement(this.eqAudio, true);
    this.eqAudio.volume = this.state.volume;

    this.bindHtmlAudioEvents(this.nativeAudio, false);
    this.bindHtmlAudioEvents(this.eqAudio, true);
  }

  private bindHtmlAudioEvents(el: HTMLAudioElement, isEqElement: boolean) {
    el.addEventListener('timeupdate', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      const now = performance.now();
      if (now - this.lastHtmlTimeEmit < 180) return;
      this.lastHtmlTimeEmit = now;

      const t = el.currentTime || 0;
      this.emitTime(t);

      const d =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : this.currentTrack?.duration || 0;
      if (Math.abs(d - this.state.duration) > 0.5) {
        this.emitState({ duration: d });
      }

      if (now - this.lastPositionSyncAt >= 1000) {
        this.lastPositionSyncAt = now;
        this.syncMediaPositionState(t, d, el.playbackRate || 1);
      }

      // Ensure next track is pre-resolved well before track end for zero-latency background auto-next
      if (
        d > 10 &&
        d - t <= 25 &&
        this.nextTrackCandidate &&
        !this.preResolvedByTrackId.has(this.nextTrackCandidate.id)
      ) {
        this.prefetchNextTrack(this.nextTrackCandidate);
      }
    });

    el.addEventListener('loadedmetadata', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      const dur =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : this.currentTrack?.duration || 0;
      this.emitState({
        duration: dur,
        isLoading: false,
      });
      this.syncMediaPositionState(el.currentTime || 0, dur, el.playbackRate || 1);
    });

    el.addEventListener('playing', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      const dur =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : this.state.duration || this.currentTrack?.duration || 0;
      this.emitState({ isPlaying: true, isLoading: false, error: null });
      this.updateMediaPlaybackState('playing');
      this.syncMediaPositionState(el.currentTime || 0, dur, el.playbackRate || 1);
    });

    el.addEventListener('pause', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      this.emitState({ isPlaying: false });
      this.updateMediaPlaybackState('paused');
      const dur =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : this.state.duration;
      this.syncMediaPositionState(el.currentTime || 0, dur, el.playbackRate || 1);
    });

    el.addEventListener('waiting', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      this.emitState({ isLoading: true });
    });

    el.addEventListener('ended', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;
      this.handleTrackEnded(el);
    });

    el.addEventListener('error', () => {
      if (this.usingIframeBackend || this.activeHtmlAudio !== el) return;

      // CORS Rejection Fallback on EQ-routed <audio>: seamlessly return to native <audio>
      if (isEqElement && this.activeStreamUrl) {
        const failedUrl = this.activeStreamUrl;
        const resumePos = this.currentTimeSec;
        const shouldResume = this.state.isPlaying || this.activeAutoPlay;
        this.corsBlockedUrls.add(failedUrl);
        this.pauseElementQuietly(this.eqAudio);
        this.usingEqElement = false;
        this.activeHtmlAudio = this.nativeAudio;
        this.nativeAudio.volume = this.state.volume;
        this.nativeAudio.src = failedUrl;
        if (resumePos > 0) {
          try {
            this.nativeAudio.currentTime = resumePos;
          } catch {
            // Seek once metadata arrives
            const seekOnce = () => {
              this.nativeAudio.removeEventListener('loadedmetadata', seekOnce);
              if (this.activeHtmlAudio === this.nativeAudio && this.activeStreamUrl === failedUrl) {
                try {
                  this.nativeAudio.currentTime = resumePos;
                } catch {
                  // ignore
                }
              }
            };
            this.nativeAudio.addEventListener('loadedmetadata', seekOnce);
          }
        }
        const reason =
          'Ushbu tashqi audio oqimida CORS cheklovi tufayli ekvalayzer ishlamaydi — asosiy pleyerga o‘tildi.';
        this.emitState({
          eqActive: false,
          eqBypassReason: reason,
          error: null,
        });
        this.onNoticeCallback?.(reason);
        if (shouldResume) {
          void this.nativeAudio.play().catch(() => {
            this.emitState({ isPlaying: false, isLoading: false });
          });
        }
        return;
      }

      // Direct stream failed on nativeAudio: fallback to ranked YouTube iframe candidates if available
      if (!this.currentTrack?.isLocal && this.candidates.length > 0) {
        this.pauseElementQuietly(this.nativeAudio);
        this.activeHtmlAudio = null;
        this.usingIframeBackend = true;
        void this.playCandidate(this.candidates[0], this.loadSequence);
        return;
      }

      this.emitState({
        isPlaying: false,
        isLoading: false,
        error: this.currentTrack?.isLocal
          ? 'Oflayn audio faylni ijro etib bo‘lmadi.'
          : 'To‘liq audio oqimini yuklab bo‘lmadi. Qayta urinib ko‘ring.',
      });
      this.updateMediaPlaybackState('none');
    });
  }

  /**
   * Background-safe synchronous auto-next:
   * Immediately swaps `src` and calls `.play()` on the SAME active persistent `<audio>` element
   * inside the `ended` callback without awaiting any network requests (crucial for iOS Safari/PWA lock screen).
   */
  private handleTrackEnded(activeEl: HTMLAudioElement) {
    if (this.canAutoAdvanceCallback && !this.canAutoAdvanceCallback()) {
      this.emitState({ isPlaying: false });
      this.updateMediaPlaybackState('paused');
      return;
    }

    const nextTrack = this.nextTrackCandidate;
    if (nextTrack) {
      const preResolved = this.preResolvedByTrackId.get(nextTrack.id);
      const readyUrl = preResolved?.streamUrl || (!nextTrack.isLocal ? nextTrack.audioUrl || null : null);

      if (readyUrl) {
        this.loadSequence++;
        this.stopFullPlayer();
        this.usingIframeBackend = false;

        // Manage blob URL ownership cleanly when stepping between local offline tracks
        if (this.activeBlobUrl && this.activeBlobUrl !== readyUrl) {
          URL.revokeObjectURL(this.activeBlobUrl);
          this.activeBlobUrl = null;
        }
        if (preResolved?.isBlobUrl) {
          this.activeBlobUrl = readyUrl;
        }

        const wantEq = !isEqFlat(this.currentGains) && !this.corsBlockedUrls.has(readyUrl);
        let targetEl = activeEl;
        if (wantEq && targetEl !== this.eqAudio) {
          this.pauseElementQuietly(this.nativeAudio);
          this.ensureWebAudioGraph();
          this.unlockAudioContext();
          targetEl = this.eqAudio;
          this.usingEqElement = true;
        } else if (!wantEq && targetEl !== this.nativeAudio) {
          this.pauseElementQuietly(this.eqAudio);
          targetEl = this.nativeAudio;
          this.usingEqElement = false;
        }

        this.currentTrack = nextTrack;
        this.activeStreamUrl = readyUrl;
        this.activeHtmlAudio = targetEl;
        this.activeAutoPlay = true;
        this.activeStartSeconds = 0;
        this.candidates = preResolved?.candidates ?? [];
        this.candidateIndex = 0;
        this.failedVideoIds.clear();

        const estDuration =
          preResolved && preResolved.duration > 35
            ? preResolved.duration
            : nextTrack.duration > 0
              ? nextTrack.duration
              : 180;

        this.emitTime(0);
        this.updateMediaSession(nextTrack);
        this.emitState({
          isLoading: true,
          isPlaying: true,
          duration: estDuration,
          playbackMode: nextTrack.isLocal ? 'local' : 'full',
          youtubeVideoId: nextTrack.youtubeVideoId ?? preResolved?.candidates?.[0]?.videoId ?? null,
          eqActive: this.usingEqElement,
          eqBypassReason: this.corsBlockedUrls.has(readyUrl)
            ? 'Ushbu tashqi audio oqimida CORS cheklovi tufayli ekvalayzer ishlamaydi.'
            : null,
          error: null,
        });

        // Synchronous src switch + immediate .play() preserves iOS/Android background audio session
        targetEl.volume = this.state.volume;
        targetEl.src = readyUrl;
        targetEl.currentTime = 0;
        void targetEl.play().catch(() => {
          this.emitState({ isPlaying: false, isLoading: false });
          this.updateMediaPlaybackState('paused');
        });

        this.onAutoAdvancedCallback?.(nextTrack);
        return;
      }
    }

    this.emitState({ isPlaying: false });
    this.updateMediaPlaybackState('paused');
    this.onEndedCallback?.();
  }

  private pauseElementQuietly(el: HTMLAudioElement) {
    try {
      if (!el.paused) {
        el.pause();
      }
    } catch {
      // ignore
    }
  }

  private clearStallTimer() {
    if (this.stallCheckTimer !== null) {
      window.clearTimeout(this.stallCheckTimer);
      this.stallCheckTimer = null;
    }
  }

  private stopFullPlayer() {
    this.stopFullClock();
    this.clearStallTimer();
    if (this.fullPlayer && this.fullReady) {
      try {
        this.fullPlayer.stopVideo();
      } catch {
        // ignore
      }
    }
  }

  private stopFullClock() {
    if (this.fullClockInterval !== null) {
      window.clearInterval(this.fullClockInterval);
      this.fullClockInterval = null;
    }
  }

  private startFullClock() {
    this.stopFullClock();
    this.fullClockInterval = window.setInterval(() => {
      if (!this.usingIframeBackend || !this.fullPlayer || !this.fullReady) return;
      try {
        const t = this.fullPlayer.getCurrentTime?.() ?? 0;
        if (Number.isFinite(t)) {
          this.emitTime(t);
        }
        const d = this.fullPlayer.getDuration?.() ?? 0;
        if (Number.isFinite(d) && d > 0 && Math.abs(d - this.state.duration) > 1) {
          this.emitState({ duration: d });
        }
        if (d > 0) {
          this.syncMediaPositionState(t, d, 1);
        }
      } catch {
        // ignore
      }
    }, 250);
  }

  private ensureHostElement(): HTMLElement {
    let container = document.getElementById('audiovisual-full-host');
    if (!container) {
      container = document.createElement('div');
      container.id = 'audiovisual-full-host';
      container.setAttribute('aria-hidden', 'true');
      container.style.position = 'fixed';
      container.style.width = '240px';
      container.style.height = '135px';
      container.style.bottom = '0px';
      container.style.right = '0px';
      container.style.opacity = '0.001';
      container.style.pointerEvents = 'none';
      container.style.zIndex = '-1';
      document.body.appendChild(container);
    }
    return container;
  }

  private async ensureFullPlayer(initialVideoId?: string): Promise<FullPlayerInstance> {
    if (this.fullPlayer && this.fullReady) return this.fullPlayer;
    if (this.fullInitPromise) return this.fullInitPromise;

    this.fullInitPromise = (async () => {
      const YT = await loadFullTrackPlayerApi();
      const host = this.ensureHostElement();
      host.innerHTML = '<div id="audiovisual-full-player"></div>';

      return await new Promise<FullPlayerInstance>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          this.fullInitPromise = null;
          reject(new Error('To‘liq pleyer javob bermadi'));
        }, 9000);

        const player = new YT.Player('audiovisual-full-player', {
          height: '135',
          width: '240',
          videoId: initialVideoId,
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            enablejsapi: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              window.clearTimeout(timeout);
              this.fullPlayer = player;
              this.fullReady = true;
              try {
                player.setVolume(Math.round(this.state.volume * 100));
              } catch {
                // ignore
              }
              resolve(player);
            },
            onStateChange: (e: { data: number }) => {
              if (!this.usingIframeBackend) return;
              const PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
              const PAUSED = window.YT?.PlayerState?.PAUSED ?? 2;
              const BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
              const ENDED = window.YT?.PlayerState?.ENDED ?? 0;

              if (e.data === PLAYING) {
                this.clearStallTimer();
                const dur = player.getDuration?.() ?? 0;
                const finalDur = dur > 0 ? dur : this.state.duration;
                this.emitState({
                  isPlaying: true,
                  isLoading: false,
                  duration: finalDur,
                  error: null,
                });
                this.startFullClock();
                this.updateMediaPlaybackState('playing');
                this.syncMediaPositionState(player.getCurrentTime?.() ?? 0, finalDur, 1);
              } else if (e.data === PAUSED) {
                this.clearStallTimer();
                this.emitState({ isPlaying: false, isLoading: false });
                this.stopFullClock();
                this.updateMediaPlaybackState('paused');
              } else if (e.data === BUFFERING) {
                this.emitState({ isLoading: true });
              } else if (e.data === ENDED) {
                this.clearStallTimer();
                this.emitState({ isPlaying: false, isLoading: false });
                this.stopFullClock();
                this.updateMediaPlaybackState('paused');
                this.onEndedCallback?.();
              }
            },
            onError: () => {
              if (!this.usingIframeBackend) return;
              this.stopFullClock();
              this.clearStallTimer();
              void this.tryNextCandidate(this.loadSequence);
            },
          },
        });
      });
    })();

    return this.fullInitPromise;
  }

  private async tryNextCandidate(seq: number): Promise<void> {
    if (seq !== this.loadSequence || !this.currentTrack || this.currentTrack.isLocal) return;

    const currentVid = this.candidates[this.candidateIndex]?.videoId;
    if (currentVid) {
      this.failedVideoIds.add(currentVid);
    }

    let nextIdx = this.candidateIndex + 1;
    while (
      nextIdx < this.candidates.length &&
      this.failedVideoIds.has(this.candidates[nextIdx].videoId)
    ) {
      nextIdx++;
    }

    if (nextIdx < this.candidates.length) {
      this.candidateIndex = nextIdx;
      const next = this.candidates[nextIdx];
      this.currentTrack.youtubeVideoId = next.videoId;
      await this.playCandidate(next, seq);
      return;
    }

    // Last resort: if direct preview audioUrl exists, keep audio working on nativeAudio
    if (this.currentTrack.audioUrl) {
      this.usingIframeBackend = false;
      this.usingEqElement = false;
      this.activeStreamUrl = this.currentTrack.audioUrl;
      this.activeHtmlAudio = this.nativeAudio;
      this.nativeAudio.src = this.currentTrack.audioUrl;
      this.nativeAudio.currentTime = 0;
      if (this.activeAutoPlay) {
        await this.play();
      }
      return;
    }

    this.emitState({
      isPlaying: false,
      isLoading: false,
      error: 'Ushbu qo‘shiqning to‘liq audio oqimi vaqtincha cheklangan. Qayta yuklashni bosing.',
    });
    this.updateMediaPlaybackState('none');
  }

  private async playCandidate(
    cand: { videoId: string; duration: number },
    seq: number,
  ): Promise<void> {
    if (seq !== this.loadSequence) return;

    this.usingIframeBackend = true;
    this.usingEqElement = false;
    this.activeHtmlAudio = null;
    this.activeStreamUrl = null;
    this.emitState({
      isLoading: this.activeAutoPlay,
      youtubeVideoId: cand.videoId,
      duration: cand.duration > 35 ? cand.duration : this.state.duration,
      eqActive: false,
      eqBypassReason: 'Ushbu trek zaxira pleyerda ijro etilmoqda (ekvalayzer faol emas).',
      error: null,
    });

    try {
      const player = await this.ensureFullPlayer(cand.videoId);
      if (seq !== this.loadSequence) return;
      player.setVolume(Math.round(this.state.volume * 100));
      player.loadVideoById({
        videoId: cand.videoId,
        startSeconds: this.activeStartSeconds,
      });

      if (!this.activeAutoPlay) {
        player.pauseVideo();
        this.emitState({ isLoading: false, isPlaying: false });
        return;
      }

      this.clearStallTimer();
      this.stallCheckTimer = window.setTimeout(() => {
        if (seq !== this.loadSequence || !this.usingIframeBackend) return;
        const st = this.fullPlayer?.getPlayerState?.();
        const PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
        const BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
        if (st !== PLAYING && st !== BUFFERING) {
          this.emitState({ isLoading: false, isPlaying: false });
        }
      }, 4500);
    } catch {
      if (seq !== this.loadSequence) return;
      this.emitState({
        isLoading: false,
        isPlaying: false,
        error: 'To‘liq audio pleyerga ulanib bo‘lmadi. Qayta yuklashni bosing.',
      });
    }
  }

  private ensureWebAudioGraph() {
    if (typeof window === 'undefined') return;
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;

    if (!this.audioCtx) {
      this.audioCtx = new AudioContextCtor();
      this.sourceNode = this.audioCtx.createMediaElementSource(this.eqAudio);

      this.filters = EQ_FREQUENCIES.map((freq, idx) => {
        const filter = this.audioCtx!.createBiquadFilter();
        filter.type =
          idx === 0
            ? 'lowshelf'
            : idx === EQ_FREQUENCIES.length - 1
              ? 'highshelf'
              : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.1;
        filter.gain.value = this.currentGains[idx] ?? 0;
        return filter;
      });

      let prev: AudioNode = this.sourceNode;
      for (const filter of this.filters) {
        prev.connect(filter);
        prev = filter;
      }
      prev.connect(this.audioCtx.destination);
    }
  }

  private unlockAudioContext() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  /**
   * Synchronously swaps between persistent `nativeAudio` (Flat / default) and CORS `eqAudio`
   * inside the user's EQ click/slider gesture — guarantees zero gesture loss and zero dual-audio overlap.
   */
  private syncEqRoutingInGesture() {
    const wantEq = !isEqFlat(this.currentGains);

    if (this.usingIframeBackend || !this.activeStreamUrl) {
      this.emitState({
        eqActive: false,
        eqBypassReason: this.usingIframeBackend
          ? 'Zaxira pleyerda ekvalayzer faol emas.'
          : null,
      });
      return;
    }

    if (wantEq && this.corsBlockedUrls.has(this.activeStreamUrl)) {
      const reason =
        'Ushbu tashqi audio oqimida CORS cheklovi tufayli ekvalayzer ishlamaydi.';
      this.emitState({ eqActive: false, eqBypassReason: reason });
      this.onNoticeCallback?.(reason);
      return;
    }

    if (wantEq === this.usingEqElement) {
      this.emitState({
        eqActive: this.usingEqElement,
        eqBypassReason: null,
      });
      return;
    }

    const fromEl = this.usingEqElement ? this.eqAudio : this.nativeAudio;
    const toEl = wantEq ? this.eqAudio : this.nativeAudio;
    const wasPlaying = !fromEl.paused || this.state.isPlaying;
    const pos = Number.isFinite(fromEl.currentTime) ? fromEl.currentTime : this.currentTimeSec;
    const streamUrl = this.activeStreamUrl;

    // 1. Immediately pause outgoing element so both elements NEVER play simultaneously
    this.pauseElementQuietly(fromEl);

    // 2. Flip active ownership BEFORE starting the incoming element
    this.usingEqElement = wantEq;
    this.activeHtmlAudio = toEl;

    if (wantEq) {
      this.ensureWebAudioGraph();
      this.unlockAudioContext();
      this.syncFilterGains();
    }

    // 3. Copy source & currentTime and invoke .play() synchronously inside the user gesture
    toEl.volume = this.state.volume;
    if (toEl.src !== streamUrl) {
      toEl.src = streamUrl;
    }
    try {
      toEl.currentTime = pos;
    } catch {
      const applySeekOnce = () => {
        toEl.removeEventListener('loadedmetadata', applySeekOnce);
        if (this.activeHtmlAudio === toEl && this.activeStreamUrl === streamUrl) {
          try {
            toEl.currentTime = pos;
          } catch {
            // ignore
          }
        }
      };
      toEl.addEventListener('loadedmetadata', applySeekOnce);
    }

    this.emitState({
      eqActive: wantEq,
      eqBypassReason: null,
    });

    if (wasPlaying) {
      void toEl.play().catch(() => {
        // Error handler on eqAudio handles CORS fallback automatically if triggered
      });
    }
  }

  private emitState(partial: Partial<AudioEngineSnapshot>) {
    this.state = { ...this.state, ...partial };
    for (const listener of this.stateListeners) {
      listener(this.state);
    }
  }

  private emitTime(seconds: number) {
    this.currentTimeSec = seconds;
    for (const listener of this.timeListeners) {
      listener(seconds);
    }
  }

  subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => this.stateListeners.delete(listener);
  }

  subscribeTime(listener: TimeListener): () => void {
    this.timeListeners.add(listener);
    listener(this.currentTimeSec);
    return () => this.timeListeners.delete(listener);
  }

  getCurrentTime(): number {
    return this.currentTimeSec;
  }

  setTrackHandlers(handlers: {
    onNext?: () => void;
    onPrev?: () => void;
    onEnded?: () => void;
    canAutoAdvance?: () => boolean;
    onAutoAdvanced?: (nextTrack: Track) => void;
    onNotice?: (message: string) => void;
  }) {
    this.onNextCallback = handlers.onNext ?? null;
    this.onPrevCallback = handlers.onPrev ?? null;
    this.onEndedCallback = handlers.onEnded ?? null;
    this.canAutoAdvanceCallback = handlers.canAutoAdvance ?? null;
    this.onAutoAdvancedCallback = handlers.onAutoAdvanced ?? null;
    this.onNoticeCallback = handlers.onNotice ?? null;
  }

  /**
   * Pre-resolves the next queued track's playable audio URL in the background
   * so `ended` can synchronously assign `audio.src = nextUrl` and call `audio.play()`.
   */
  prefetchNextTrack(nextTrack: Track | null): void {
    this.nextTrackCandidate = nextTrack;
    if (!nextTrack) return;
    if (
      this.preResolvedByTrackId.has(nextTrack.id) ||
      this.inFlightPrefetchIds.has(nextTrack.id)
    ) {
      return;
    }

    this.inFlightPrefetchIds.add(nextTrack.id);

    if (nextTrack.isLocal && nextTrack.localFileKey) {
      void getLocalAudioBlob(nextTrack.localFileKey)
        .then((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          this.preResolvedByTrackId.set(nextTrack.id, {
            streamUrl: url,
            duration: nextTrack.duration || 0,
            candidates: [],
            isBlobUrl: true,
          });
        })
        .catch(() => {})
        .finally(() => {
          this.inFlightPrefetchIds.delete(nextTrack.id);
        });
      return;
    }

    void resolveFullAudioForTrack(nextTrack.artist, nextTrack.title)
      .then((resolved) => {
        const candidates = this.buildCandidateList(nextTrack, resolved);
        const streamUrl = resolved?.fullAudioUrl || nextTrack.audioUrl || null;
        if (streamUrl || candidates.length > 0) {
          this.preResolvedByTrackId.set(nextTrack.id, {
            streamUrl,
            duration: resolved?.duration || nextTrack.duration || 180,
            candidates,
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        this.inFlightPrefetchIds.delete(nextTrack.id);
      });
  }

  private buildCandidateList(
    track: Track,
    resolved: ResolvedFullTrack | null,
  ): Array<{ videoId: string; duration: number }> {
    const seenIds = new Set<string>();
    const combined: Array<{ videoId: string; duration: number }> = [];
    if (track.youtubeVideoId) {
      seenIds.add(track.youtubeVideoId);
      combined.push({
        videoId: track.youtubeVideoId,
        duration: track.duration > 35 ? track.duration : 180,
      });
    }
    for (const c of resolved?.candidates ?? []) {
      if (c.videoId && !seenIds.has(c.videoId)) {
        seenIds.add(c.videoId);
        combined.push(c);
      }
    }
    return combined;
  }

  private startDirectHtmlStream(streamUrl: string, duration: number, autoPlay: boolean) {
    this.usingIframeBackend = false;
    this.activeStreamUrl = streamUrl;

    // Default (Flat) ALWAYS stays 100% native HTML5 <audio> (zero Web Audio graph attached)
    const wantEq = !isEqFlat(this.currentGains) && !this.corsBlockedUrls.has(streamUrl);
    if (wantEq) {
      this.pauseElementQuietly(this.nativeAudio);
      this.ensureWebAudioGraph();
      this.unlockAudioContext();
      this.usingEqElement = true;
      this.activeHtmlAudio = this.eqAudio;
    } else {
      this.pauseElementQuietly(this.eqAudio);
      this.usingEqElement = false;
      this.activeHtmlAudio = this.nativeAudio;
    }

    const targetEl = this.activeHtmlAudio;
    targetEl.volume = this.state.volume;
    targetEl.src = streamUrl;
    targetEl.currentTime = 0;

    this.emitState({
      duration,
      eqActive: this.usingEqElement,
      eqBypassReason: this.corsBlockedUrls.has(streamUrl)
        ? 'Ushbu tashqi audio oqimida CORS cheklovi tufayli ekvalayzer ishlamaydi.'
        : null,
      error: null,
    });

    if (autoPlay) {
      void this.play();
    } else {
      this.emitState({ isLoading: false, isPlaying: false });
    }
  }

  async loadAndPlay(track: Track, autoPlay = true): Promise<void> {
    const seq = ++this.loadSequence;

    // Halt previous sources cleanly WITHOUT destroying persistent nativeAudio gesture unlock
    this.pauseElementQuietly(this.nativeAudio);
    this.pauseElementQuietly(this.eqAudio);
    this.stopFullPlayer();
    this.usingIframeBackend = false;

    const preResolved = this.preResolvedByTrackId.get(track.id);

    if (this.activeBlobUrl && this.activeBlobUrl !== preResolved?.streamUrl) {
      URL.revokeObjectURL(this.activeBlobUrl);
      this.activeBlobUrl = null;
    }

    this.currentTrack = track;
    this.activeStreamUrl = null;
    this.activeStartSeconds = 0;
    this.activeAutoPlay = autoPlay;
    this.candidates = [];
    this.candidateIndex = 0;
    this.failedVideoIds.clear();
    this.emitTime(0);
    this.updateMediaSession(track);

    // 1. Local Offline Track (IndexedDB Blob — stays nativeAudio when Flat, swaps to eqAudio when EQ active)
    if (track.isLocal && track.localFileKey) {
      this.emitState({
        isLoading: autoPlay,
        isPlaying: false,
        duration: track.duration || 0,
        playbackMode: 'local',
        youtubeVideoId: null,
        error: null,
      });

      if (preResolved?.streamUrl && preResolved.isBlobUrl) {
        this.activeBlobUrl = preResolved.streamUrl;
        this.startDirectHtmlStream(preResolved.streamUrl, track.duration || 0, autoPlay);
        return;
      }

      const blob = await getLocalAudioBlob(track.localFileKey);
      if (seq !== this.loadSequence) return;
      if (!blob) {
        this.emitState({
          isLoading: false,
          error: 'Oflayn audio fayl xotiradan topilmadi.',
        });
        this.updateMediaPlaybackState('none');
        return;
      }

      this.activeBlobUrl = URL.createObjectURL(blob);
      this.startDirectHtmlStream(this.activeBlobUrl, track.duration || 0, autoPlay);
      return;
    }

    // 2. Online Track: Full-Length Format ("To‘liq format")
    // Fast synchronous path if already pre-resolved in cache (zero async gap — preserves iOS user gesture!)
    if (preResolved?.streamUrl) {
      this.candidates = preResolved.candidates;
      this.emitState({
        isLoading: autoPlay,
        isPlaying: false,
        duration: preResolved.duration > 35 ? preResolved.duration : track.duration || 180,
        playbackMode: 'full',
        youtubeVideoId: track.youtubeVideoId ?? preResolved.candidates[0]?.videoId ?? null,
        error: null,
      });
      this.startDirectHtmlStream(
        preResolved.streamUrl,
        preResolved.duration > 35 ? preResolved.duration : track.duration || 180,
        autoPlay,
      );
      return;
    }

    this.emitState({
      isLoading: true,
      isPlaying: false,
      duration: track.duration > 35 ? track.duration : 180,
      playbackMode: 'full',
      youtubeVideoId: track.youtubeVideoId ?? null,
      eqActive: false,
      eqBypassReason: null,
      error: null,
    });

    // Warm up persistent nativeAudio synchronously inside the user gesture before awaiting /api/audio/full
    // so iOS Safari keeps the audio element unlocked once the full-length stream resolves!
    if (autoPlay && !this.nativeAudio.src) {
      try {
        this.nativeAudio.load();
      } catch {
        // ignore
      }
    }

    const resolved = await resolveFullAudioForTrack(track.artist, track.title);
    if (seq !== this.loadSequence) return;

    this.candidates = this.buildCandidateList(track, resolved);

    // Path A (Highest Priority — Background-Safe): Direct full-length 320kbps studio MP4 via native HTML5 <audio>
    if (resolved?.fullAudioUrl) {
      const dur = resolved.duration > 35 ? resolved.duration : track.duration || 180;
      this.preResolvedByTrackId.set(track.id, {
        streamUrl: resolved.fullAudioUrl,
        duration: dur,
        candidates: this.candidates,
      });
      this.startDirectHtmlStream(resolved.fullAudioUrl, dur, autoPlay);
      return;
    }

    // Path B: Direct audio stream URL on track (always prioritized over YouTube iframe for background-safe playback)
    if (track.audioUrl) {
      const dur = track.duration > 0 ? track.duration : 30;
      this.preResolvedByTrackId.set(track.id, {
        streamUrl: track.audioUrl,
        duration: dur,
        candidates: this.candidates,
      });
      this.startDirectHtmlStream(track.audioUrl, dur, autoPlay);
      return;
    }

    // Path C: Full-Length Multi-Candidate IFrame Player (fallback for YouTube-exclusive local tracks)
    if (this.candidates.length > 0) {
      track.youtubeVideoId = this.candidates[0].videoId;
      await this.playCandidate(this.candidates[0], seq);
      return;
    }

    this.emitState({
      isLoading: false,
      isPlaying: false,
      error: 'Ushbu qo‘shiq uchun to‘liq audio manbasi topilmadi.',
    });
    this.updateMediaPlaybackState('none');
  }

  async play(): Promise<void> {
    if (this.usingEqElement) {
      this.unlockAudioContext();
    }

    if (this.usingIframeBackend) {
      if (this.fullPlayer && this.fullReady && this.state.youtubeVideoId) {
        try {
          this.fullPlayer.playVideo();
        } catch {
          // ignore
        }
      } else if (this.currentTrack) {
        await this.loadAndPlay(this.currentTrack, true);
      }
      return;
    }

    if (!this.activeHtmlAudio?.src) {
      if (this.currentTrack) {
        await this.loadAndPlay(this.currentTrack, true);
      }
      return;
    }

    try {
      await this.activeHtmlAudio.play();
    } catch {
      this.emitState({ isPlaying: false, isLoading: false });
      this.updateMediaPlaybackState('paused');
    }
  }

  pause(): void {
    if (this.usingIframeBackend) {
      try {
        this.fullPlayer?.pauseVideo();
      } catch {
        // ignore
      }
      this.stopFullClock();
      this.emitState({ isPlaying: false });
      this.updateMediaPlaybackState('paused');
      return;
    }
    this.activeHtmlAudio?.pause();
  }

  stop(): void {
    this.loadSequence++;
    this.pauseElementQuietly(this.nativeAudio);
    this.pauseElementQuietly(this.eqAudio);
    this.stopFullPlayer();
    this.emitState({ isPlaying: false, isLoading: false });
    this.emitTime(0);
    this.updateMediaPlaybackState('none');
  }

  async togglePlay(): Promise<void> {
    if (this.state.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  seek(timeSeconds: number): void {
    if (!Number.isFinite(timeSeconds)) return;
    const clamped = Math.max(0, Math.min(timeSeconds, this.state.duration || timeSeconds));
    if (this.usingIframeBackend) {
      try {
        this.fullPlayer?.seekTo(clamped, true);
      } catch {
        // ignore
      }
      this.emitTime(clamped);
      this.syncMediaPositionState(clamped, this.state.duration, 1);
      return;
    }

    if (this.activeHtmlAudio?.src) {
      const maxD = Number.isFinite(this.activeHtmlAudio.duration)
        ? this.activeHtmlAudio.duration
        : clamped;
      this.activeHtmlAudio.currentTime = Math.min(clamped, maxD);
      this.syncMediaPositionState(
        Math.min(clamped, maxD),
        Number.isFinite(this.activeHtmlAudio.duration)
          ? this.activeHtmlAudio.duration
          : this.state.duration,
        this.activeHtmlAudio.playbackRate || 1,
      );
    }
    this.emitTime(clamped);
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.nativeAudio.volume = clamped;
    this.eqAudio.volume = clamped;
    if (this.fullPlayer && this.fullReady) {
      try {
        this.fullPlayer.setVolume(Math.round(clamped * 100));
      } catch {
        // ignore
      }
    }
    this.emitState({ volume: clamped });
  }

  applyEqPreset(presetId: EqPresetId): number[] {
    const preset = EQ_PRESETS.find((p) => p.id === presetId) ?? EQ_PRESETS[0];
    this.currentGains = [...preset.gains];
    this.syncFilterGains();
    this.syncEqRoutingInGesture();
    return [...this.currentGains];
  }

  setBandGain(bandIndex: number, gainDb: number): number[] {
    const clamped = Math.max(-12, Math.min(12, gainDb));
    this.currentGains[bandIndex] = clamped;
    if (this.filters[bandIndex]) {
      this.filters[bandIndex].gain.value = clamped;
    }
    this.syncEqRoutingInGesture();
    return [...this.currentGains];
  }

  private syncFilterGains() {
    if (this.filters.length > 0) {
      this.filters.forEach((filter, idx) => {
        filter.gain.value = this.currentGains[idx] ?? 0;
      });
    }
  }

  private updateMediaPlaybackState(playbackState: MediaSessionPlaybackState) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = playbackState;
    } catch {
      // ignore
    }
  }

  private syncMediaPositionState(currentTime: number, duration: number, playbackRate = 1) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    const payload = buildPositionStatePayload(currentTime, duration, playbackRate);
    if (!payload) return;
    try {
      navigator.mediaSession.setPositionState(payload);
    } catch {
      // ignore
    }
  }

  private updateMediaSession(track: Track) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const resolvedArt = resolveArtworkUrl(track.artworkUrl, origin);

      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album || 'Audio Visual',
          artwork: resolvedArt
            ? [
                { src: resolvedArt, sizes: '300x300', type: 'image/jpeg' },
                { src: resolvedArt, sizes: '600x600', type: 'image/jpeg' },
              ]
            : [],
        });
      }

      if (!this.mediaHandlersRegistered) {
        this.mediaHandlersRegistered = true;
        const safeSetHandler = (
          action: MediaSessionAction,
          handler: MediaSessionActionHandler,
        ) => {
          try {
            navigator.mediaSession.setActionHandler(action, handler);
          } catch {
            // Action not supported on this browser
          }
        };

        safeSetHandler('play', () => void this.play());
        safeSetHandler('pause', () => this.pause());
        safeSetHandler('previoustrack', () => this.onPrevCallback?.());
        safeSetHandler('nexttrack', () => this.onNextCallback?.());
        safeSetHandler('seekto', (details) => {
          if (details.seekTime != null && Number.isFinite(details.seekTime)) {
            this.seek(details.seekTime);
          }
        });
      }
    } catch {
      // ignore
    }
  }
}

export const audioEngine = new AudioEngine();
