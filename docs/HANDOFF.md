# Project Handoff & Status (`homm-autochess`)

> **Last Updated**: 2026-11-27  
> **Repository**: `https://github.com/hrolf-ai/homm-autochess.git` (`main`)  
> **Stack**: Three.js (`^0.170.0`) + TypeScript + Vite + Vitest

---

## 1. Quick Start on Either Machine (PC or Laptop)

```powershell
# First time on a new machine:
git clone https://github.com/hrolf-ai/homm-autochess.git
cd homm-autochess
npm install
npm run dev

# Switching machines before starting work:
git pull
npm test
npm run dev
```

---

## 2. Completed Milestones

### Phase 1: Deterministic 7x8 Tactical Hex Auto-Battler Arena
- **Fixed-Tick Simulation (`250ms`) & Seeded Mulberry32 PRNG** (`src/core/`, `src/sim/CombatManager.ts`, `src/math/HexMath.ts`).
- **HoMM2 Stack Pool Attrition Math**: `Pool HP = stackSize * baseHP`, live casualties (`ceil(currentPoolHP / baseHP)`), and dynamic stack attack scaling (`currentStackSize * baseAttack`).
- **4 Role AI Archetypes** (`src/ai/BehaviorRegistry.ts`):
  - *Royal Halberdier* (`Tank` / `GuardBehavior` — Phalanx Taunt + Barrier).
  - *Shadow Blade* (`Assassin` / `DiveBehavior` — Backline flank & Umbral Execution).
  - *Sylvan Marksman* (`Archer` / `KiteBehavior` — Range 4 kiting + Starlight Volley).
  - *Radiant Prelate* (`Support` / `TetherHealBehavior` — Tethers to Tank + Divine Mend stack resurrection).
- **4 Equippable Stack Relics** (`src/artifacts/ArtifactSystem.ts`, `src/data/artifacts.json`):
  - *Aegis of Thorns* (`onTakeDamage` melee reflect), *Cinderblade* (`onHit` stacking % max HP burn), *Vampiric Banner* (`onHit` 25% lifesteal), and *Soul Harvester* (`onKill` revives +2 fallen units).
- **Rigged 3D Arena Visuals**: KayKit `.glb` character rigs (`Knight.glb`, `Rogue_Hooded.glb`, `Ranger.glb`, `Mage.glb`, `Barbarian.glb`) in `public/models/` driven by `THREE.AnimationMixer`.

### Phase 2: HoMM2 Overworld Kingdom, Town Economy & Army Persistence
- **Overworld Simulation** (`src/overworld/OverworldManager.ts`, `HeroState.ts`, `TownEconomyManager.ts`):
  - Day/Week calendar (Day 1..7, Weekly dwelling troop growth), Gold & Crystal daily mine income, Hero XP/Level progression, Haven Citadel dwelling construction & troop recruitment, and post-combat casualty persistence into/out of the 7x8 Arena.

### Phase 3: Authentic HoMM2 Square-Grid Overworld, UI Overhaul, Building Collisions, Map Editor, RMG & VFX
- **Reverse-Engineered `HEROES2.AGG` Asset Pipeline** (`scripts/extract-homm2-assets.mjs` -> `public/assets/homm2/`):
  - Extracted pixel-perfect sprites using `ihhub/fheroes2` decoders (`KB.PAL`, `GROUND32.TIL`, `STON.TIL`, `ROAD.ICN`, `OBJNTOWN.ICN`, `EXTRAOVR.ICN`, `OBJNGRA2.ICN`, `OBJNMULT.ICN`, `OBJNRSRC.ICN`, `TREDECI.ICN`, `TREFIR.ICN`, `TREEVIL.ICN`, `MTNGRAS.ICN`, `MTNLAVA.ICN`, `MINIMON.ICN`, `KNGT32.ICN`, `B-FLAG32.ICN`, `SHADOW32.ICN`, `ROUTE.ICN`, `PORT0000.ICN`, `RESOURCE.ICN`, `MONH*.ICN`, `ARTIFACT.ICN`, `TWNKCSTL.ICN`, `TWNKDW_*.ICN`).
- **8-Directional Square-Grid Overworld & Multi-Tile Building Collisions**:
  - `OverworldManager.findSquarePathAStar` supports 8-way orthogonal + diagonal movement with `ROUTE.ICN` green directional arrows (`route_25..48.png` + `route_0.png` `'X'` marker).
  - `MapGenerator.computeBuildingCollisionSet` blocks movement through upper walls/roofs/side wings of Castles, Mines, Dwellings, Shrines, and Boss Keeps while keeping front entrance tiles `(poi.col, poi.row)` accessible.
- **In-Game Map Editor & Procedural Random Map Generator (RMG)**:
  - `src/ui/MapEditorUI.ts` + `src/overworld/MapGenerator.ts` (`🛠️ Map Editor` and `🎲 Random Map` buttons in top bar).
  - Supports painting terrain, placing/deleting POIs with automatic collision footprints, moving Hero start, copying JSON, and generating seeded maps across 3 templates (`valley`, `archipelago`, `citadel_war`) with live browser-side `GROUND32.TIL` canvas ground baking in `OverworldRenderer.ts`.
- **Enhanced Overworld & Arena VFX**:
  - Animated multi-frame map monsters & fluttering ownership flags, ambient meadow fireflies & volcanic embers, Overworld reward burst rings, 3D Arena vertical energy pillars (`VFXManager.spawnEnergyPillar`), and floating 2D/3D combat text popups (`WorldBadgeOverlay.ts`).
- **Automated Test Suite**: `19 / 19` unit tests passing (`tests/determinism.test.ts` + `tests/overworld.test.ts`).

---

## 3. Potential Next Steps / Backlog
1. **Fog of War (`Shroud`) & Scouting Radius**: Classic HoMM2 unexplored black shroud revealed by Hero scouting radius and Watchtowers/Observatories.
2. **Multiple Heroes & AI Enemy Hero Roaming on Overworld**: Enemy AI hero marching on End Day turns, capturing mines, or besieging Haven Citadel.
3. **Additional Factions & Unit Tiers**: Necromancer / Warlock / Sorceress town screens, new creature tiers, and 3D Arena rigs/sprites.
4. **Hero Spellbook & Primary Skills (`Attack`, `Defense`, `Spell Power`, `Knowledge`)**: Hero primary stats scaling stack damage/toughness in the Arena + active Hero spells during combat.
5. **Save / Load Campaign & Custom Maps (`localStorage` + file download/upload)**: Save campaign progress and custom Map Editor creations to slots.
