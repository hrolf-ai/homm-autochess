# HoMM2 × TFT Tactical Auto-Battler

A standalone PC tactical strategy game built with **Three.js**, **TypeScript**, and **Vite** that fuses the **Heroes of Might and Magic II (HoMM2)** square-grid Adventure Map, town economy, and hero progression with deterministic **Teamfight Tactics (TFT)** 7×8 hex-grid auto-battler combat.

## Key Features
- **Authentic HoMM2 Square-Grid Overworld**: 8-directional movement, green `ROUTE.ICN` path arrows, multi-tile building collision footprints, animated map monsters & ownership banners, and Haven Citadel town recruitment (no RNG TFT shop).
- **In-Game Map Editor & Procedural Random Map Generator**: Paint terrain, place buildings/monsters with automatic collision footprints, or generate seeded maps across 3 biome templates with live `GROUND32.TIL` pixel-art ground baking.
- **Deterministic 7×8 Hex Auto-Battler Arena**: Fixed `250ms` simulation tick, Mulberry32 seeded PRNG, HoMM2 stack pool attrition math, 4 distinct AI role archetypes (*Tank*, *Assassin*, *Archer*, *Support*), equippable stack relics, 3D rigged KayKit characters, and floating combat text/VFX.

## Getting Started

```powershell
npm install
npm run dev      # Starts Vite dev server at http://localhost:5173/
npm test         # Runs deterministic Vitest suite
npm run build    # Typechecks and builds production bundle
```

## Multi-Machine Development (Antigravity)
- Project rules are configured in [GEMINI.md](./GEMINI.md).
- Current session status and roadmap live in [docs/HANDOFF.md](./docs/HANDOFF.md).
- Custom Antigravity skills live in `.agents/skills/` (`session-handoff` and `homm2-assets`).
