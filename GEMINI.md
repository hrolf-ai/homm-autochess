# HoMM2 x TFT Tactical Auto-Battler — Workspace Rules

## 1. Multi-Machine Continuity (`docs/HANDOFF.md`)
- At the start of a new conversation in this workspace, read `docs/HANDOFF.md` to get up to speed on recent progress, active architecture, and next tasks across desktop PC and laptop sessions.
- When the user asks to wrap up, save progress, or sync to GitHub, activate the `session-handoff` skill (`.agents/skills/session-handoff/SKILL.md`) to update `docs/HANDOFF.md`, run `npm test`, and commit/push to `origin/main`.

## 2. Core Architectural Boundaries (Strict Separation)
- **Pure Simulation & Math Layers (`Zero THREE or DOM imports allowed`)**:
  - `src/core/`: Fixed-timestep `GameLoop` (`250ms` sim tick), deterministic Mulberry32 `PRNG` (never use `Math.random()` inside simulation/RMG), and typed `EventBus`.
  - `src/math/`: Pure axial/offset hex coordinate math and deterministic A* pathfinding for the 7x8 Combat Arena.
  - `src/sim/`, `src/ai/`, `src/artifacts/`: Deterministic `CombatManager`, `BoardState`, `UnitEntity`, `ReservationTable`, role AI behaviors (`GuardBehavior`, `DiveBehavior`, `KiteBehavior`, `TetherHealBehavior`), and event-driven stack artifacts (`onCombatStart`, `onTick`, `onBeforeAttack`, `onHit`, `onTakeDamage`, `onKill`, `onDeath`).
  - `src/overworld/`: Square-grid HoMM2 Adventure Map simulation (`OverworldManager`, `HeroState`, `TownEconomyManager`, `MapGenerator`), 8-directional Square-Grid A* pathfinding, multi-tile building collision footprints (`computeBuildingCollisionSet`), and seeded procedural map generation.
- **Presentation & UI Layers**:
  - `src/render/`: Three.js `SceneManager`, `OverworldRenderer` (Square Grid + `THREE.NearestFilter` pixel-art billboards & dynamic `GROUND32.TIL` canvas baker), `HexGridRenderer` (7x8 instanced hex combat board), `UnitVisualController`, `UnitMeshFactory` (KayKit `.glb` + `AnimationMixer`), and `adapters/` (`VFXManager`, `INavigationService`, `IPhysicsService`).
  - `src/ui/`: HTML/CSS HUD overlays (`UIManager`, `OverworldHUD`, `TownModalUI`, `MapEditorUI`, `RosterBenchUI`, `WorldBadgeOverlay`, `TelemetryLogUI`).

## 3. Core Game Mechanics
- **No RNG TFT Shop**: Troops are recruited via the HoMM2 Town Economy (`Haven Citadel` dwellings + weekly population growth) and Overworld dwellings, merging into Hero army slots.
- **HoMM2 Stack Attrition Formula**:
  - `maxPoolHP = initialStackSize * baseHP`
  - `currentStackSize = Math.ceil(currentPoolHP / baseHP)`
  - `outgoingDamage = currentStackSize * baseAttack`
- **Dual Grid Topology**:
  - **Overworld**: 8-directional **Square Grid** (`[col, row]`) with HoMM2 green directional route arrows (`ROUTE.ICN`) and multi-tile building collision footprints.
  - **Tactical Combat Arena**: Deterministic **7x8 Flat-Top Hex Grid** (`rows 0..3` Player Zone, `rows 4..7` Enemy Zone).

## 4. Verification Before Pushing
- Always verify TypeScript compilation and deterministic tests before committing:
  - `npx tsc --noEmit`
  - `npm test` (`npx vitest run`)
