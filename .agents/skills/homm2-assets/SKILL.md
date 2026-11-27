---
name: homm2-assets
description: >-
  Extracts and composites authentic Heroes of Might and Magic II (.ICN sprites, .TIL terrain tiles, and KB.PAL palette)
  assets from HEROES2.AGG into public/assets/homm2/. Use this skill when adding new HoMM2 map objects, monsters,
  UI icons, hero sprites, town screens, or re-running scripts/extract-homm2-assets.mjs on a new machine.
---

# HoMM2 `HEROES2.AGG` Asset Extraction Pipeline

All already-extracted PNG sprites in `public/assets/homm2/` are committed to Git, so normal gameplay and development do **not** require `.cache/`. You only need this workflow when extracting **new** sprites from `HEROES2.AGG`.

## 1. Ensuring `HEROES2.AGG` Exists Locally (`.cache/`)
`.cache/` is git-ignored to keep the repository lightweight. Before running [extract-homm2-assets.mjs](../../../scripts/extract-homm2-assets.mjs) on a fresh machine, check if `.cache/homm2_demo/extracted/DATA/HEROES2.AGG` exists. If missing, download and unpack the official HoMM2 Demo archive:

```powershell
New-Item -ItemType Directory -Force -Path ".cache/homm2_demo/extracted" | Out-Null
Invoke-WebRequest -Uri "https://archive.org/download/HeroesofMightandMagicIITheSuccessionWars_1020/h2demo.zip" -OutFile ".cache/homm2_demo/h2demo.zip"
Expand-Archive -Path ".cache/homm2_demo/h2demo.zip" -DestinationPath ".cache/homm2_demo/extracted" -Force
```

## 2. Running & Extending the Extractor
1. Edit [extract-homm2-assets.mjs](../../../scripts/extract-homm2-assets.mjs) (which implements `ihhub/fheroes2`'s binary `AGG` unpacker, 6-bit VGA `KB.PAL` converter, `.TIL` decoder, and `.ICN` RLE/shadow sprite decoder).
2. Run:
   ```powershell
   node scripts/extract-homm2-assets.mjs
   ```
3. Visually inspect newly generated PNGs in `public/assets/homm2/` via `read_file` to verify offsets, transparency, and aspect ratios.
