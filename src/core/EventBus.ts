import { GameEventMap } from '../types/contracts';

type EventHandler<T> = (payload: T) => void;

export class EventBus {
  private listeners: Map<keyof GameEventMap, Set<EventHandler<any>>> = new Map();

  public on<K extends keyof GameEventMap>(
    event: K,
    handler: EventHandler<GameEventMap[K]>
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  public off<K extends keyof GameEventMap>(
    event: K,
    handler: EventHandler<GameEventMap[K]>
  ): void {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(handler);
    }
  }

  public emit<K extends keyof GameEventMap>(
    event: K,
    payload: GameEventMap[K]
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // Copy to array so handlers removing themselves during emit don't mutate iteration
    const snapshot = Array.from(set);
    for (const handler of snapshot) {
      handler(payload);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}
