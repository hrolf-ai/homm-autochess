/**
 * Fixed-timestep simulation loop decoupled from variable render framerate.
 * Simulation ticks at a fixed interval (default 250ms = 4 ticks/sec at 1x speed).
 */
export class GameLoop {
  private readonly onSimTick: () => void;
  private readonly onRenderFrame: (alpha: number, dtSec: number) => void;
  private readonly simTickMs: number;

  private speedMultiplier: 1 | 2 = 1;
  private paused = false;
  private running = false;
  private accumulatorMs = 0;
  private lastTimeMs = 0;
  private rafId: number | null = null;

  constructor(
    onSimTick: () => void,
    onRenderFrame: (alpha: number, dtSec: number) => void,
    simTickMs = 250
  ) {
    this.onSimTick = onSimTick;
    this.onRenderFrame = onRenderFrame;
    this.simTickMs = simTickMs;
  }

  public setSpeedMultiplier(mult: 1 | 2): void {
    this.speedMultiplier = mult;
  }

  public getSpeedMultiplier(): 1 | 2 {
    return this.speedMultiplier;
  }

  public pause(): void {
    this.paused = true;
  }

  public resume(): void {
    this.paused = false;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public stepSingleTick(): void {
    this.accumulatorMs = 0;
    this.onSimTick();
  }

  public resetAccumulator(): void {
    this.accumulatorMs = 0;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.scheduleNextFrame();
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private scheduleNextFrame(): void {
    if (!this.running) return;
    if (typeof requestAnimationFrame !== 'undefined') {
      this.rafId = requestAnimationFrame((now) => this.tickFrame(now));
    }
  }

  public tickFrame(nowMs: number): void {
    if (!this.running) return;

    const rawDeltaMs = Math.max(0, Math.min(250, nowMs - this.lastTimeMs));
    this.lastTimeMs = nowMs;
    const dtSec = rawDeltaMs / 1000;

    const effectiveTickMs = this.simTickMs / this.speedMultiplier;

    if (!this.paused) {
      this.accumulatorMs += rawDeltaMs;
      let safetySteps = 0;
      while (this.accumulatorMs >= effectiveTickMs && safetySteps < 8) {
        this.accumulatorMs -= effectiveTickMs;
        this.onSimTick();
        safetySteps++;
      }
    }

    const alpha = this.paused
      ? 1
      : Math.max(0, Math.min(1, this.accumulatorMs / effectiveTickMs));

    this.onRenderFrame(alpha, dtSec);
    this.scheduleNextFrame();
  }
}
