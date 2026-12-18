import { useEffect, useState } from 'preact/hooks';

export interface PlaybackClockSnapshot {
  currentTime: number;
  duration: number;
}

export class PlaybackClock {
  private currentTime = 0;
  private duration = 0;
  private listeners = new Set<() => void>();

  public getSnapshot(): PlaybackClockSnapshot {
    return { currentTime: this.currentTime, duration: this.duration };
  }

  public getCurrentTime(): number {
    return this.currentTime;
  }

  public getDuration(): number {
    return this.duration;
  }

  public setCurrentTime(nextTime: number): void {
    const safe = Number.isFinite(nextTime) && nextTime >= 0 ? nextTime : 0;
    if (safe === this.currentTime) return;
    this.currentTime = safe;
    this.notify();
  }

  public setDuration(nextDuration: number): void {
    const safe = Number.isFinite(nextDuration) && nextDuration >= 0 ? nextDuration : 0;
    if (safe === this.duration) return;
    this.duration = safe;
    this.notify();
  }

  public set(nextTime: number, nextDuration: number): void {
    const safeT = Number.isFinite(nextTime) && nextTime >= 0 ? nextTime : 0;
    const safeD = Number.isFinite(nextDuration) && nextDuration >= 0 ? nextDuration : 0;
    if (safeT === this.currentTime && safeD === this.duration) return;
    this.currentTime = safeT;
    this.duration = safeD;
    this.notify();
  }

  public reset(): void {
    this.set(0, 0);
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function usePlaybackClock(clock: PlaybackClock): PlaybackClockSnapshot {
  const [snapshot, setSnapshot] = useState<PlaybackClockSnapshot>(() => clock.getSnapshot());

  useEffect(() => {
    setSnapshot(clock.getSnapshot());
    return clock.subscribe(() => {
      setSnapshot(clock.getSnapshot());
    });
  }, [clock]);

  return snapshot;
}
