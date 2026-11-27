import { AxialCoord, TeamId } from '../types/contracts';
import { axialToOffset, hexEquals, isWithinBoard } from '../math/HexMath';
import { UnitEntity } from './UnitEntity';

export class BoardState {
  public cols: number;
  public rows: number;
  public playerZoneRows: number[];
  public enemyZoneRows: number[];

  private unitsById: Map<string, UnitEntity> = new Map();

  constructor(
    cols = 7,
    rows = 8,
    playerZoneRows: number[] = [0, 1, 2, 3],
    enemyZoneRows: number[] = [4, 5, 6, 7]
  ) {
    this.cols = cols;
    this.rows = rows;
    this.playerZoneRows = [...playerZoneRows];
    this.enemyZoneRows = [...enemyZoneRows];
  }

  public configureDimensions(
    cols: number,
    rows: number,
    playerZoneRows: number[],
    enemyZoneRows: number[]
  ): void {
    this.cols = cols;
    this.rows = rows;
    this.playerZoneRows = [...playerZoneRows];
    this.enemyZoneRows = [...enemyZoneRows];
  }

  public clear(): void {
    this.unitsById.clear();
  }

  public isValidHex(hex: AxialCoord): boolean {
    return isWithinBoard(hex, this.cols, this.rows);
  }

  public isPlayerZone(hex: AxialCoord): boolean {
    if (!this.isValidHex(hex)) return false;
    const { row } = axialToOffset(hex);
    return this.playerZoneRows.includes(row);
  }

  public isEnemyZone(hex: AxialCoord): boolean {
    if (!this.isValidHex(hex)) return false;
    const { row } = axialToOffset(hex);
    return this.enemyZoneRows.includes(row);
  }

  public addUnit(unit: UnitEntity): void {
    this.unitsById.set(unit.id, unit);
  }

  public removeUnit(unitId: string): boolean {
    return this.unitsById.delete(unitId);
  }

  public getUnitById(id: string): UnitEntity | undefined {
    return this.unitsById.get(id);
  }

  public getUnitAt(hex: AxialCoord, onlyLiving = true): UnitEntity | undefined {
    for (const unit of this.unitsById.values()) {
      if (onlyLiving && !unit.isAlive) continue;
      if (hexEquals(unit.hex, hex)) {
        return unit;
      }
    }
    return undefined;
  }

  public getAllUnits(): UnitEntity[] {
    return Array.from(this.unitsById.values());
  }

  public getLivingUnits(teamId?: TeamId): UnitEntity[] {
    const list: UnitEntity[] = [];
    for (const unit of this.unitsById.values()) {
      if (!unit.isAlive) continue;
      if (teamId && unit.teamId !== teamId) continue;
      list.push(unit);
    }
    return list;
  }
}
