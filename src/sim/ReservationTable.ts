import { AxialCoord } from '../types/contracts';
import { hexKey } from '../math/HexMath';

/**
 * Prevents two units from moving onto or occupying the same hex in a single simulation tick.
 */
export class ReservationTable {
  private reservedByHex: Map<string, string> = new Map();
  private hexByUnitId: Map<string, string> = new Map();

  public reset(livingUnits: { id: string; hex: AxialCoord }[]): void {
    this.reservedByHex.clear();
    this.hexByUnitId.clear();
    for (const unit of livingUnits) {
      const key = hexKey(unit.hex);
      this.reservedByHex.set(key, unit.id);
      this.hexByUnitId.set(unit.id, key);
    }
  }

  public isOccupied(hex: AxialCoord, ignoreUnitId?: string): boolean {
    const owner = this.reservedByHex.get(hexKey(hex));
    if (!owner) return false;
    if (ignoreUnitId && owner === ignoreUnitId) return false;
    return true;
  }

  public getOccupantId(hex: AxialCoord): string | undefined {
    return this.reservedByHex.get(hexKey(hex));
  }

  public getOccupiedSet(ignoreUnitId?: string): Set<string> {
    const set = new Set<string>();
    for (const [key, unitId] of this.reservedByHex.entries()) {
      if (ignoreUnitId && unitId === ignoreUnitId) continue;
      set.add(key);
    }
    return set;
  }

  public tryReserveMove(
    unitId: string,
    fromHex: AxialCoord,
    toHex: AxialCoord
  ): boolean {
    const toKey = hexKey(toHex);
    const existingOwner = this.reservedByHex.get(toKey);
    if (existingOwner && existingOwner !== unitId) {
      return false;
    }

    const fromKey = hexKey(fromHex);
    const currentFromOwner = this.reservedByHex.get(fromKey);
    if (currentFromOwner === unitId) {
      this.reservedByHex.delete(fromKey);
    }

    const trackedKey = this.hexByUnitId.get(unitId);
    if (trackedKey && this.reservedByHex.get(trackedKey) === unitId) {
      this.reservedByHex.delete(trackedKey);
    }

    this.reservedByHex.set(toKey, unitId);
    this.hexByUnitId.set(unitId, toKey);
    return true;
  }

  public releaseUnit(unitId: string): void {
    const trackedKey = this.hexByUnitId.get(unitId);
    if (trackedKey) {
      if (this.reservedByHex.get(trackedKey) === unitId) {
        this.reservedByHex.delete(trackedKey);
      }
      this.hexByUnitId.delete(unitId);
    }
  }
}
