# Project Handoff & Status (`homm-autochess`)

> **Last Updated**: 2026-11-29  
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
- **Automated Test Suite**: `27 / 27` unit tests passing (`tests/determinism.test.ts` + `tests/overworld.test.ts` + `tests/feedback.test.ts`).

### Phase 5: In-Game Playtest Feedback & Autonomous Agent Triage System (`Press N`)
- **Pause, Pre-Modal Screenshot & Exact State Restoration** (`src/feedback/FeedbackController.ts`, `src/feedback/FeedbackContextCollector.ts`):
  - Pressing `N` (or clicking `📝 Feedback [N]`) synchronously captures a clean pre-modal WebGL PNG + diagnostic footer strip, snapshots & freezes `GameLoop` + camera/raycasting, and restores the exact prior pause/speed/control state on close or submit.
  - Automatically attaches real-world ISO + timezone, in-game Day/Week/Phase/Tick, `gameVersion` + `gitCommit`, Hero/Map/Arena state, rolling FPS (`avgFps`, `minFps`, `p95FrameMs`), EventBus trace, and recent console/window errors.
- **HoMM2 Stone & Gold Modal + Persistent Ticket Store & Auto-Triage** (`src/ui/FeedbackModalUI.ts`, `scripts/feedback-store.mjs`, `scripts/feedback-cli.mjs`, `vite.config.ts`, `.agents/skills/process-feedback/SKILL.md`):
  - Quick `1`–`6` selectable feedback chips (`Something broke`, `Unclear what to do`, `Too hard`, `Too easy`, `Controls feel off`, `Performance issue`), optional note (`Ctrl+Enter` to submit), and in-modal `📋 Notes` status/resolution viewer.
  - Saves atomic per-ticket JSON (`feedback/tickets/FB-YYYYMMDD-NNN.json`), screenshot (`feedback/screenshots/FB-YYYYMMDD-NNN.png`), and `feedback/INDEX.md`, then triggers Antigravity via `agentapi.bat` (with a 15s batch debouncer, single-flight coordinator lock, scope-level subagent conflict guard, and mandatory `tsc` + `vitest` verification gate before marking `resolved`).

### Phase 4: Official HoMM2 `.MP2` Scenarios (*Broken Alliance* `72×72`), Passability & Monster ZOC, Voronoi RMG, Panorama Town Screen & Classic UI
- **Authentic `fheroes2` Passability & Monster Zone of Control** (`src/overworld/PassabilityEngine.ts`):
  - 8-bit compass directional gates (`DIRECTION_BOTTOM_GATE = 0x7C` blocking northern roof entry on Castles, Mines, Dwellings, Windmills & Observatories), Tall-Object Diagonal Corner Guard, `isStayFrontPOI` adjacent pickups (Treasure Chests, Campfires, Resource Caches), and 8-neighbor Monster Zone of Control (`computeMonsterZOC`) that routes peaceful paths around ZOC and triggers immediate combat upon ZOC entry.
- **Official *Broken Alliance* (`72×72`) Scenario + Fog of War Toggle**:
  - `scripts/extract-phase4-homm2.mjs` extracts `public/assets/homm2/maps/broken_alliance_static.png` (`2304×2304`), `src/data/broken_alliance.json` (`360` interactive POIs), `atlases/ground32.png` (`432` tiles), `atlases/roads.png`, `72` 9-frame Hero gallop sprites, 6-frame `MINIMON.ICN` monsters, spinning `windmill_0..3.png`, crackling `campfire_0..3.png`, and `observatory.png`.
  - 1-click **Fog of War (`Shroud`)** toggle (`#btn-toggle-fow`) with Hero/Town scouting reveal and 14-tile Redwood Observatory wide reveal.
- **Voronoi Region-Graph RMG (`12×10`..`36×36`) & Full HoMM2 Map Editor** (`src/overworld/MapGenerator.ts`, `src/ui/MapEditorUI.ts`):
  - Multi-biome Voronoi regions separated by mountain/river barriers with Monster-ZOC-guarded Chokepoint Passes, `1×1`–`3×3` drag brushes across 12 biomes, categorized stamps with live emerald/crimson `EditorGhostPreview`, Passability & ZOC debug grid, live POI property inspector, Undo/Redo stack, and `localStorage` + `.json` Save/Load.
- **Classic HoMM2 Stone & Gold UI + Live Minimap Radar + `640×256` Knight Castle Panorama** (`src/ui/OverworldHUD.ts`, `src/ui/TownModalUI.ts`, `src/render/SceneManager.ts`, `src/render/OverworldRenderer.ts`):
  - Scrollable `72×72` camera (`WASD`/Arrow panning, Right/Middle-drag pan, `H` center on Hero) synced with a clickable/draggable `196×196` `KINGDOM RADAR` minimap, animated `SUNMOON.ICN` calendar dial, and interactive `640×256` Knight Castle hillside panorama (`TOWNBKG0.ICN` + `TWNK*` building layers & ghost blueprints).

---

## 3. Potential Next Steps / Backlog
1. **In-Game Playtest Feedback & Autonomous Agent Triage System (`Press N`)**: Instant pause + pre-modal screenshot + rich Overworld/Arena telemetry capture persisted to `feedback/` with automatic `agentapi` / subagent triage & verified resolution tracking.
2. **Multiple Heroes & AI Enemy Hero Roaming on Overworld**: Enemy AI hero marching on End Day turns, capturing mines, or besieging Haven Citadel.
3. **Additional Factions & Unit Tiers**: Necromancer / Warlock / Sorceress town screens, new creature tiers, and 3D Arena rigs/sprites.
4. **Hero Spellbook & Primary Skills (`Attack`, `Defense`, `Spell Power`, `Knowledge`)**: Hero primary stats scaling stack damage/toughness in the Arena + active Hero spells during combat.
