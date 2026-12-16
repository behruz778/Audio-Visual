import { useEffect, useState } from 'react';
import { audioEngine } from '../services/audioEngine';

/**
 * Isolated high-frequency playback clock hook.
 * Only components that display time or highlight synced lyrics subscribe here,
 * keeping App.tsx, HomeView, SearchView, LibraryView, and Sidebar at 0 re-renders during playback.
 */
export function usePlaybackTime(): number {
  const [time, setTime] = useState(() => audioEngine.getCurrentTime());

  useEffect(() => {
    return audioEngine.subscribeTime(setTime);
  }, []);

  return time;
}
