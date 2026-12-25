import type { KillBannerEvent, PlayerForm } from '@/types/game';

export interface GameEvents {
  hitMarker: { headshot: boolean; kill: boolean; damage: number; permakill?: boolean };
  killBanner: KillBannerEvent;
  playerFormChanged: { form: PlayerForm };
  toast: { text: string; tone?: 'info' | 'warning' | 'bio' | 'hunter' };
  weaponFired: { weaponId: string };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof GameEvents, Set<Listener<unknown>>>();

  public on<K extends keyof GameEvents>(event: K, listener: Listener<GameEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => {
      set?.delete(listener as Listener<unknown>);
    };
  }

  public emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      listener(payload);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}
