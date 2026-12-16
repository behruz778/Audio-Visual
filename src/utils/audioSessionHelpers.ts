/**
 * Pure helpers for background-safe audio playback, EQ flat detection,
 * MediaSession position-state validation, artwork resolution, and queue lookahead.
 */

export interface MediaPositionPayload {
  duration: number;
  playbackRate: number;
  position: number;
}

export function isEqFlat(gains: number[]): boolean {
  return gains.every((g) => !Number.isFinite(g) || Math.abs(g) < 0.01);
}

export function buildPositionStatePayload(
  currentTime: number,
  duration: number,
  playbackRate = 1,
): MediaPositionPayload | null {
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(currentTime) ||
    currentTime < 0 ||
    currentTime > duration
  ) {
    return null;
  }

  return {
    duration,
    playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
    position: currentTime,
  };
}

export function resolveArtworkUrl(artworkUrl: string | undefined, origin: string): string {
  const trimmed = (artworkUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  try {
    return new URL(trimmed, origin).href;
  } catch {
    return trimmed;
  }
}

export function chooseNextTrackFromQueue<T extends { id: string }>(
  queue: T[],
  currentId: string | null,
): T | null {
  if (!currentId || queue.length <= 1) return null;
  const idx = queue.findIndex((item) => item.id === currentId);
  if (idx === -1) return queue[0] ?? null;
  return queue[(idx + 1) % queue.length] ?? null;
}
