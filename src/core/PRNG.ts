/**
 * Deterministic Mulberry32 Pseudorandom Number Generator.
 * Zero Math.random() calls allowed in simulation.
 */
export class PRNG {
  private state: number;

  constructor(seed = 1337) {
    this.state = seed >>> 0;
  }

  public reset(seed: number): void {
    this.state = seed >>> 0;
  }

  public getSeedState(): number {
    return this.state >>> 0;
  }

  /**
   * Returns a deterministic float in [0, 1).
   */
  public nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Returns a deterministic integer in [minInclusive, maxInclusive].
   */
  public nextInt(minInclusive: number, maxInclusive: number): number {
    if (maxInclusive <= minInclusive) return minInclusive;
    const span = maxInclusive - minInclusive + 1;
    return minInclusive + Math.floor(this.nextFloat() * span);
  }
}
