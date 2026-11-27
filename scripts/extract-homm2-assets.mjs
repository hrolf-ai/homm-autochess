import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const AGG_PATH = path.resolve('.cache/homm2_demo/extracted/DATA/HEROES2.AGG');
const OUT_DIR = path.resolve('public/assets/homm2');

if (!fs.existsSync(AGG_PATH)) {
  throw new Error(`Missing HEROES2.AGG at ${AGG_PATH}. Run the demo archive download first.`);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'sprites'), { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'route'), { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'hero'), { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'tiles'), { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'ui'), { recursive: true });

// ============================================================================
// 1. Minimal Zero-Dependency RGBA PNG Encoder (Node built-in zlib)
// ============================================================================
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgbaData) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    rawScanlines[rowStart] = 0;
    rgbaData.copy(rawScanlines, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function savePNG(filePath, surface) {
  const png = encodePNG(surface.width, surface.height, surface.data);
  fs.writeFileSync(filePath, png);
}

// ============================================================================
// 2. RGBA Surface & Blitting Helpers
// ============================================================================
function createSurface(width, height) {
  return {
    width,
    height,
    data: Buffer.alloc(width * height * 4, 0),
  };
}

function setPixel(surface, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= surface.width || y >= surface.height) return;
  const idx = (y * surface.width + x) * 4;
  if (a === 255 || surface.data[idx + 3] === 0) {
    surface.data[idx] = r;
    surface.data[idx + 1] = g;
    surface.data[idx + 2] = b;
    surface.data[idx + 3] = a;
  } else if (a > 0) {
    const srcA = a / 255;
    const dstA = surface.data[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    surface.data[idx] = Math.round((r * srcA + surface.data[idx] * dstA * (1 - srcA)) / outA);
    surface.data[idx + 1] = Math.round((g * srcA + surface.data[idx + 1] * dstA * (1 - srcA)) / outA);
    surface.data[idx + 2] = Math.round((b * srcA + surface.data[idx + 2] * dstA * (1 - srcA)) / outA);
    surface.data[idx + 3] = Math.round(outA * 255);
  }
}

function blitSurface(dst, src, dstX, dstY, flipX = false, flipY = false) {
  for (let sy = 0; sy < src.height; sy++) {
    const ty = dstY + (flipY ? src.height - 1 - sy : sy);
    if (ty < 0 || ty >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const tx = dstX + (flipX ? src.width - 1 - sx : sx);
      if (tx < 0 || tx >= dst.width) continue;
      const sIdx = (sy * src.width + sx) * 4;
      const a = src.data[sIdx + 3];
      if (a === 0) continue;
      setPixel(dst, tx, ty, src.data[sIdx], src.data[sIdx + 1], src.data[sIdx + 2], a);
    }
  }
}

// ============================================================================
// 3. fheroes2 AGG Archive Unpacker & KB.PAL Loader
// ============================================================================
const aggBuf = fs.readFileSync(AGG_PATH);
const fileCount = aggBuf.readUInt16LE(0);
const namesOffset = aggBuf.length - fileCount * 15;
const aggFiles = new Map();

for (let i = 0; i < fileCount; i++) {
  const offset = aggBuf.readUInt32LE(2 + i * 12 + 4);
  const size = aggBuf.readUInt32LE(2 + i * 12 + 8);
  const nameRaw = aggBuf.subarray(namesOffset + i * 15, namesOffset + (i + 1) * 15);
  const nullIdx = nameRaw.indexOf(0);
  const name = nameRaw.subarray(0, nullIdx >= 0 ? nullIdx : 15).toString('ascii').toUpperCase();
  aggFiles.set(name, aggBuf.subarray(offset, offset + size));
}

const palBuf = aggFiles.get('KB.PAL');
const palette = new Array(256);
for (let i = 0; i < 256; i++) {
  const r = Math.min(255, Math.round((palBuf[i * 3] * 255) / 63));
  const g = Math.min(255, Math.round((palBuf[i * 3 + 1] * 255) / 63));
  const b = Math.min(255, Math.round((palBuf[i * 3 + 2] * 255) / 63));
  palette[i] = [r, g, b];
}

// ============================================================================
// 4. fheroes2 GROUND32.TIL & STON.TIL Decoder
// ============================================================================
function decodeTIL(tilName) {
  const buf = aggFiles.get(tilName);
  const count = buf.readUInt16LE(0);
  const width = buf.readUInt16LE(2);
  const height = buf.readUInt16LE(4);
  const tiles = [];
  const pixelsPerTile = width * height;
  for (let i = 0; i < count; i++) {
    const surf = createSurface(width, height);
    const start = 6 + i * pixelsPerTile;
    for (let p = 0; p < pixelsPerTile; p++) {
      const colorIdx = buf[start + p];
      const [r, g, b] = palette[colorIdx];
      const dIdx = p * 4;
      surf.data[dIdx] = r;
      surf.data[dIdx + 1] = g;
      surf.data[dIdx + 2] = b;
      surf.data[dIdx + 3] = 255;
    }
    tiles.push(surf);
  }
  return tiles;
}

const ground32Tiles = decodeTIL('GROUND32.TIL');
const stonTiles = decodeTIL('STON.TIL');

// ============================================================================
// 5. fheroes2 .ICN Sprite Decoder (from src/engine/image_tool.cpp)
// ============================================================================
const icnCache = new Map();

function decodeICNSprite(icnName, index) {
  const key = `${icnName.toUpperCase()}:${index}`;
  if (icnCache.has(key)) return icnCache.get(key);

  const buf = aggFiles.get(icnName.toUpperCase());
  if (!buf) throw new Error(`Missing ICN ${icnName}`);
  const count = buf.readUInt16LE(0);
  if (index < 0 || index >= count) return null;

  const totalSize = buf.readUInt32LE(2);
  const headerBase = 6 + index * 13;
  const offsetX = buf.readInt16LE(headerBase);
  const offsetY = buf.readInt16LE(headerBase + 2);
  const width = buf.readUInt16LE(headerBase + 4);
  const height = buf.readUInt16LE(headerBase + 6);
  const animationFrames = buf.readUInt8(headerBase + 8);
  const offsetData = 6 + buf.readUInt32LE(headerBase + 9);

  const nextOffsetData =
    index + 1 < count
      ? 6 + buf.readUInt32LE(6 + (index + 1) * 13 + 9)
      : 6 + totalSize;

  const surf = createSurface(width, height);
  surf.offsetX = offsetX;
  surf.offsetY = offsetY;
  surf.animationFrames = animationFrames;

  const isMonochromatic = (animationFrames & 0x20) !== 0;
  let pos = offsetData;
  const end = Math.min(buf.length, nextOffsetData);
  let x = 0;
  let y = 0;

  if (isMonochromatic) {
    while (pos < end && y < height) {
      const cmd = buf[pos];
      if (cmd === 0x00) {
        x = 0;
        y++;
        pos++;
      } else if (cmd < 0x80) {
        for (let i = 0; i < cmd && x < width; i++, x++) {
          setPixel(surf, x, y, 0, 0, 0, 255);
        }
        pos++;
      } else if (cmd === 0x80) {
        break;
      } else {
        x += cmd - 0x80;
        pos++;
      }
    }
  } else {
    while (pos < end && y < height) {
      const cmd = buf[pos];
      if (cmd === 0x00) {
        x = 0;
        y++;
        pos++;
      } else if (cmd < 0x80) {
        const countPx = cmd;
        pos++;
        for (let i = 0; i < countPx && pos < end; i++) {
          const colorIdx = buf[pos++];
          if (x < width && y < height) {
            const [r, g, b] = palette[colorIdx];
            setPixel(surf, x, y, r, g, b, 255);
          }
          x++;
        }
      } else if (cmd === 0x80) {
        break;
      } else if (cmd < 0xc0) {
        x += cmd - 0x80;
        pos++;
      } else if (cmd === 0xc0) {
        pos++;
        if (pos >= end) break;
        const transformValue = buf[pos];
        const countValue = transformValue & 0x03;
        let pixelCount = countValue;
        if (countValue === 0) {
          pos++;
          if (pos >= end) break;
          pixelCount = buf[pos];
        }
        pos++;
        const transformType = ((transformValue & 0x3c) >> 2) + 2;
        let shadowAlpha = 110;
        if (transformType === 2) shadowAlpha = 160;
        else if (transformType === 3) shadowAlpha = 130;
        else if (transformType === 4) shadowAlpha = 95;
        else if (transformType === 5) shadowAlpha = 65;

        for (let i = 0; i < pixelCount; i++) {
          if (x < width && y < height && (transformValue & 0x40)) {
            setPixel(surf, x, y, 0, 0, 0, shadowAlpha);
          }
          x++;
        }
      } else {
        let pixelCount = 0;
        if (cmd === 0xc1) {
          pos++;
          if (pos >= end) break;
          pixelCount = buf[pos];
        } else {
          pixelCount = cmd - 0xc0;
        }
        pos++;
        if (pos >= end) break;
        const colorIdx = buf[pos++];
        const [r, g, b] = palette[colorIdx];
        for (let i = 0; i < pixelCount; i++) {
          if (x < width && y < height) {
            setPixel(surf, x, y, r, g, b, 255);
          }
          x++;
        }
      }
    }
  }

  icnCache.set(key, surf);
  return surf;
}

function compositeTileParts(gridW, gridH, anchorTileX, anchorTileY, parts) {
  const surf = createSurface(gridW * 32, gridH * 32);
  for (const part of parts) {
    const spr = decodeICNSprite(part.icn, part.index);
    if (!spr) continue;
    const tileX = (anchorTileX + part.dx) * 32 + spr.offsetX;
    const tileY = (anchorTileY + part.dy) * 32 + spr.offsetY;
    blitSurface(surf, spr, tileX, tileY, Boolean(part.flipX), Boolean(part.flipY));
  }
  return surf;
}

// ============================================================================
// 6. Composite Multi-Tile Objects using fheroes2 map_object_info.cpp Recipes
// ============================================================================

// A. Town/Castle Sprite (Knight Castle with Blue Flags & Necro/Warlock Dread Castle)
function buildCastleSprite(townIcnOffset, basementIndex = 0, flagColor = 0) {
  const parts = [];
  const bOff = basementIndex * 10;

  // Basement
  const baseOffsets = [
    [0, -2, 0], [1, -1, 0], [2, 0, 0], [3, 1, 0], [4, 2, 0],
    [5, -2, 1], [6, -1, 1], [7, 0, 1], [8, 1, 1], [9, 2, 1],
  ];
  for (const [idx, dx, dy] of baseOffsets) {
    parts.push({ icn: 'OBJNTWBA.ICN', index: bOff + idx, dx, dy });
  }

  // Castle tiles (top to bottom)
  const castleOffsets = [
    [0, 0, -3],
    [1, -2, -2], [2, -1, -2], [3, 0, -2], [4, 1, -2], [5, 2, -2],
    [6, -2, -1], [7, -1, -1], [8, 0, -1], [9, 1, -1], [10, 2, -1],
    [11, -2, 0], [12, -1, 0], [13, 0, 0], [14, 1, 0], [15, 2, 0],
  ];
  for (const [idx, dx, dy] of castleOffsets) {
    parts.push({ icn: 'OBJNTOWN.ICN', index: townIcnOffset + idx, dx, dy });
  }

  // Castle entrance flags (FLAG32.ICN: color * 2 left at (-1,0), color * 2 + 1 right at (1,0))
  parts.push({ icn: 'FLAG32.ICN', index: flagColor * 2, dx: -1, dy: 0 });
  parts.push({ icn: 'FLAG32.ICN', index: flagColor * 2 + 1, dx: 1, dy: 0 });

  return compositeTileParts(5, 4, 2, 3, parts);
}

savePNG(path.join(OUT_DIR, 'sprites/castle_knight.png'), buildCastleSprite(0, 0, 0)); // Blue flags
savePNG(path.join(OUT_DIR, 'sprites/castle_warlock.png'), buildCastleSprite(96, 5, 2)); // Red flags
savePNG(path.join(OUT_DIR, 'sprites/castle_necro.png'), buildCastleSprite(160, 3, 2)); // Red flags

// Export standalone ownership flags (FLAG32.ICN: 0=Blue, 4=Red, 6=Yellow, 12=Neutral Gray)
function buildFlagSprite(flagIdx) {
  const spr = decodeICNSprite('FLAG32.ICN', flagIdx);
  const surf = createSurface(32, 32);
  if (spr) {
    blitSurface(surf, spr, Math.max(0, spr.offsetX), Math.max(0, spr.offsetY));
  }
  return surf;
}
savePNG(path.join(OUT_DIR, 'sprites/flag_blue.png'), buildFlagSprite(1));
savePNG(path.join(OUT_DIR, 'sprites/flag_red.png'), buildFlagSprite(5));
savePNG(path.join(OUT_DIR, 'sprites/flag_neutral.png'), buildFlagSprite(13));

// B. Resource Mines (MTNGRAS offset 74 + EXTRAOVR resource cart)
function buildMineSprite(mtnIcn, offset, resourceIdx) {
  const parts = [
    { icn: mtnIcn, index: offset + 0, dx: -3, dy: -1 },
    { icn: mtnIcn, index: offset + 1, dx: -2, dy: -1 },
    { icn: mtnIcn, index: offset + 5, dx: -3, dy: 0 },
    { icn: mtnIcn, index: offset + 6, dx: -2, dy: 0 },
    { icn: mtnIcn, index: offset + 2, dx: -1, dy: -1 },
    { icn: mtnIcn, index: offset + 3, dx: 0, dy: -1 },
    { icn: mtnIcn, index: offset + 4, dx: 1, dy: -1 },
    { icn: mtnIcn, index: offset + 7, dx: -1, dy: 0 },
    { icn: mtnIcn, index: offset + 8, dx: 0, dy: 0 },
    { icn: mtnIcn, index: offset + 9, dx: 1, dy: 0 },
    { icn: 'EXTRAOVR.ICN', index: resourceIdx, dx: 0, dy: 0 },
  ];
  return compositeTileParts(3, 2, 1, 1, parts);
}

savePNG(path.join(OUT_DIR, 'sprites/mine_gold.png'), buildMineSprite('MTNGRAS.ICN', 74, 4));
savePNG(path.join(OUT_DIR, 'sprites/mine_crystal.png'), buildMineSprite('MTNGRAS.ICN', 74, 2));

// C. Dwellings (Archer's House from OBJNGRA2 & Temple from OBJNMULT)
function buildArcherHouseSprite() {
  const parts = [
    { icn: 'OBJNGRA2.ICN', index: 77, dx: -1, dy: 0 },
    { icn: 'OBJNGRA2.ICN', index: 84, dx: 0, dy: 0 },
    { icn: 'OBJNGRA2.ICN', index: 63, dx: 0, dy: -1 },
  ];
  return compositeTileParts(2, 2, 1, 1, parts);
}
savePNG(path.join(OUT_DIR, 'sprites/dwelling_watchtower.png'), buildArcherHouseSprite());

function buildTempleSprite() {
  const parts = [
    { icn: 'OBJNMULT.ICN', index: 86, dx: 0, dy: -1 },
    { icn: 'OBJNMULT.ICN', index: 87, dx: 1, dy: -1 },
    { icn: 'OBJNMULT.ICN', index: 88, dx: 0, dy: 0 },
    { icn: 'OBJNMULT.ICN', index: 89, dx: 1, dy: 0 },
  ];
  return compositeTileParts(2, 2, 0, 1, parts);
}
savePNG(path.join(OUT_DIR, 'sprites/dwelling_sanctuary.png'), buildTempleSprite());

// D. Shrine of the Third Circle (OBJNMULT 77, 78) + Treasure Chest + Resource Piles
function buildShrineSprite() {
  const parts = [
    { icn: 'OBJNMULT.ICN', index: 77, dx: -1, dy: 0 },
    { icn: 'OBJNMULT.ICN', index: 78, dx: 0, dy: 0 },
  ];
  return compositeTileParts(2, 1, 1, 0, parts);
}
savePNG(path.join(OUT_DIR, 'sprites/shrine_artifact.png'), buildShrineSprite());

function buildTreasureChestSprite() {
  const parts = [
    { icn: 'OBJNRSRC.ICN', index: 18, dx: -1, dy: 0 },
    { icn: 'OBJNRSRC.ICN', index: 19, dx: 0, dy: 0 },
  ];
  return compositeTileParts(2, 1, 1, 0, parts);
}
savePNG(path.join(OUT_DIR, 'sprites/treasure_chest.png'), buildTreasureChestSprite());

// E. Forests (TREDECI.ICN, TREFIR.ICN, TREEVIL.ICN)
function buildForestCluster(treeIcn, variant = 0) {
  if (variant === 0) {
    const parts = [
      { icn: treeIcn, index: 0, dx: -2, dy: -1 },
      { icn: treeIcn, index: 3, dx: -2, dy: 0 },
      { icn: treeIcn, index: 7, dx: -1, dy: 1 },
      { icn: treeIcn, index: 1, dx: -1, dy: -1 },
      { icn: treeIcn, index: 2, dx: 0, dy: -1 },
      { icn: treeIcn, index: 4, dx: -1, dy: 0 },
      { icn: treeIcn, index: 5, dx: 0, dy: 0 },
      { icn: treeIcn, index: 6, dx: 1, dy: 0 },
      { icn: treeIcn, index: 8, dx: 0, dy: 1 },
      { icn: treeIcn, index: 9, dx: 1, dy: 1 },
    ];
    return compositeTileParts(4, 3, 2, 1, parts);
  } else {
    const parts = [
      { icn: treeIcn, index: 20, dx: -1, dy: 0 },
      { icn: treeIcn, index: 22, dx: 0, dy: 0 },
      { icn: treeIcn, index: 21, dx: 0, dy: -1 },
    ];
    return compositeTileParts(2, 2, 1, 1, parts);
  }
}

savePNG(path.join(OUT_DIR, 'sprites/forest_deciduous.png'), buildForestCluster('TREDECI.ICN', 0));
savePNG(path.join(OUT_DIR, 'sprites/tree_deciduous.png'), buildForestCluster('TREDECI.ICN', 1));
savePNG(path.join(OUT_DIR, 'sprites/forest_pine.png'), buildForestCluster('TREFIR.ICN', 0));
savePNG(path.join(OUT_DIR, 'sprites/tree_pine.png'), buildForestCluster('TREFIR.ICN', 1));
savePNG(path.join(OUT_DIR, 'sprites/forest_dead.png'), buildForestCluster('TREEVIL.ICN', 0));

// F. Mountains (complete with topLevelParts so peaks have zero missing tiles!)
function buildMountainCluster(mtnIcn, size = 'large') {
  if (size === 'large') {
    const parts = [
      { icn: mtnIcn, index: 0, dx: -3, dy: -2 },
      { icn: mtnIcn, index: 5, dx: -3, dy: -1 },
      { icn: mtnIcn, index: 11, dx: -3, dy: 0 },
      { icn: mtnIcn, index: 17, dx: -1, dy: 1 },
      { icn: mtnIcn, index: 1, dx: -2, dy: -2 },
      { icn: mtnIcn, index: 2, dx: -1, dy: -2 },
      { icn: mtnIcn, index: 3, dx: 0, dy: -2 },
      { icn: mtnIcn, index: 4, dx: 1, dy: -2 },
      { icn: mtnIcn, index: 6, dx: -2, dy: -1 },
      { icn: mtnIcn, index: 7, dx: -1, dy: -1 },
      { icn: mtnIcn, index: 8, dx: 0, dy: -1 },
      { icn: mtnIcn, index: 9, dx: 1, dy: -1 },
      { icn: mtnIcn, index: 10, dx: 2, dy: -1 },
      { icn: mtnIcn, index: 12, dx: -2, dy: 0 },
      { icn: mtnIcn, index: 13, dx: -1, dy: 0 },
      { icn: mtnIcn, index: 14, dx: 0, dy: 0 },
      { icn: mtnIcn, index: 15, dx: 1, dy: 0 },
      { icn: mtnIcn, index: 16, dx: 2, dy: 0 },
      { icn: mtnIcn, index: 18, dx: 0, dy: 1 },
      { icn: mtnIcn, index: 19, dx: 1, dy: 1 },
      { icn: mtnIcn, index: 20, dx: 2, dy: 1 },
    ];
    return compositeTileParts(6, 4, 3, 2, parts);
  } else {
    // Small mountain (offset 62): (-1,-1), (0,-1), (0,0), (1,0)
    const off = 62;
    const parts = [
      { icn: mtnIcn, index: off + 0, dx: -2, dy: -1 },
      { icn: mtnIcn, index: off + 3, dx: -1, dy: 0 },
      { icn: mtnIcn, index: off + 1, dx: -1, dy: -1 },
      { icn: mtnIcn, index: off + 2, dx: 0, dy: -1 },
      { icn: mtnIcn, index: off + 4, dx: 0, dy: 0 },
      { icn: mtnIcn, index: off + 5, dx: 1, dy: 0 },
    ];
    return compositeTileParts(3, 2, 1, 1, parts);
  }
}

savePNG(path.join(OUT_DIR, 'sprites/mountain_grass_large.png'), buildMountainCluster('MTNGRAS.ICN', 'large'));
savePNG(path.join(OUT_DIR, 'sprites/mountain_grass_small.png'), buildMountainCluster('MTNGRAS.ICN', 'small'));
savePNG(path.join(OUT_DIR, 'sprites/mountain_lava_large.png'), buildMountainCluster('MTNLAVA.ICN', 'large'));

// G. Adventure Map Monster Stacks (MINIMON.ICN: monsterIndex = MonsterType - 1, frames 1..4 for idle animation)
function buildMonsterSprite(monsterIndex, animOffset = 1) {
  const baseIdx = monsterIndex * 9;
  const baseSpr = decodeICNSprite('MINIMON.ICN', baseIdx);
  const animSpr = decodeICNSprite('MINIMON.ICN', baseIdx + animOffset);
  const surf = createSurface(64, 64);
  if (baseSpr) {
    blitSurface(surf, baseSpr, 16 + 16 + baseSpr.offsetX, 16 + 30 + baseSpr.offsetY);
  }
  if (animSpr) {
    blitSurface(surf, animSpr, 16 + 16 + animSpr.offsetX, 16 + 30 + animSpr.offsetY);
  }
  return surf;
}

savePNG(path.join(OUT_DIR, 'sprites/monster_raider.png'), buildMonsterSprite(5, 1)); // Swordsman
savePNG(path.join(OUT_DIR, 'sprites/monster_umbral.png'), buildMonsterSprite(53, 1)); // Vampire Lord
savePNG(path.join(OUT_DIR, 'sprites/monster_dreadlord.png'), buildMonsterSprite(37, 1)); // Black Dragon

for (let f = 0; f < 4; f++) {
  savePNG(path.join(OUT_DIR, `sprites/monster_raider_${f}.png`), buildMonsterSprite(5, 1 + f));
  savePNG(path.join(OUT_DIR, `sprites/monster_umbral_${f}.png`), buildMonsterSprite(53, 1 + f));
  savePNG(path.join(OUT_DIR, `sprites/monster_dreadlord_${f}.png`), buildMonsterSprite(37, 1 + f));

  // Animated fluttering flags from FLAG32.ICN
  const saveFlagFrame = (colorIdx, outName) => {
    const spr = decodeICNSprite('FLAG32.ICN', colorIdx * 10 + 1 + (f % 4) * 2);
    if (spr) {
      const s = createSurface(32, 32);
      blitSurface(s, spr, Math.max(0, 8 + spr.offsetX), Math.max(0, 4 + spr.offsetY));
      savePNG(path.join(OUT_DIR, `sprites/${outName}_${f}.png`), s);
    }
  };
  saveFlagFrame(0, 'flag_blue');
  saveFlagFrame(2, 'flag_red');
  saveFlagFrame(6, 'flag_neutral');
}

// G2. Authentic HoMM2 UI Icons, Portraits, Artifacts, Resources & Town Dwellings
function saveRawICNSprite(icnName, index, outRelPath) {
  const spr = decodeICNSprite(icnName, index);
  if (!spr) return;
  const surf = createSurface(spr.width, spr.height);
  blitSurface(surf, spr, 0, 0);
  savePNG(path.join(OUT_DIR, outRelPath), surf);
}

saveRawICNSprite('PORT0000.ICN', 0, 'ui/hero_portrait.png');
saveRawICNSprite('CREST.ICN', 0, 'ui/crest_blue.png');

// RESOURCE.ICN: 0=Wood, 1=Mercury, 2=Ore, 3=Sulfur, 4=Crystal, 5=Gems, 6=Gold
saveRawICNSprite('RESOURCE.ICN', 0, 'ui/res_wood.png');
saveRawICNSprite('RESOURCE.ICN', 2, 'ui/res_ore.png');
saveRawICNSprite('RESOURCE.ICN', 4, 'ui/res_crystal.png');
saveRawICNSprite('RESOURCE.ICN', 5, 'ui/res_gems.png');
saveRawICNSprite('RESOURCE.ICN', 6, 'ui/res_gold.png');

// Unit Portraits (MONH*.ICN: 0=Peasant, 1=Archer, 2=Ranger, 3=Pikeman, 4=Veteran Pikeman, 5=Swordsman, 9=Paladin, 10=Crusader, 33=Archmage, 37=Black Dragon, 53=Vampire Lord)
saveRawICNSprite('MONH0004.ICN', 0, 'ui/unit_pikeman.png');
saveRawICNSprite('MONH0002.ICN', 0, 'ui/unit_archer.png');
saveRawICNSprite('MONH0053.ICN', 0, 'ui/unit_assassin.png');
saveRawICNSprite('MONH0033.ICN', 0, 'ui/unit_cleric.png');
saveRawICNSprite('MONH0010.ICN', 0, 'ui/unit_swordsman.png');
saveRawICNSprite('MONH0037.ICN', 0, 'ui/unit_dragon.png');

// Artifacts (ARTIFACT.ICN 64x64 icons)
saveRawICNSprite('ARTIFACT.ICN', 14, 'ui/art_aegis.png');
saveRawICNSprite('ARTIFACT.ICN', 8, 'ui/art_cinderblade.png');
saveRawICNSprite('ARTIFACT.ICN', 25, 'ui/art_vampiric.png');
saveRawICNSprite('ARTIFACT.ICN', 18, 'ui/art_soul_harvester.png');

// Knight Town Screen Dwellings & Citadel
saveRawICNSprite('TWNKCSTL.ICN', 0, 'ui/town_citadel.png');
saveRawICNSprite('TWNKDW_0.ICN', 0, 'ui/town_barracks.png');
saveRawICNSprite('TWNKDW_1.ICN', 0, 'ui/town_archery.png');
saveRawICNSprite('TWNKDW_2.ICN', 0, 'ui/town_guild.png');
saveRawICNSprite('TWNKDW_5.ICN', 0, 'ui/town_cathedral.png');

// Adventure Map UI Buttons
saveRawICNSprite('ADVBTNS.ICN', 0, 'ui/btn_next_hero.png');
saveRawICNSprite('ADVBTNS.ICN', 2, 'ui/btn_move.png');
saveRawICNSprite('ADVBTNS.ICN', 4, 'ui/btn_end_turn.png');
saveRawICNSprite('ADVBTNS.ICN', 8, 'ui/btn_kingdom.png');

// H. Mounted Hero Sprites (KNGT32.ICN + SHADOW32.ICN + B-FLAG32.ICN)
const heroDirs = [
  { name: 'N', base: 0, shadowBase: 0, reflect: false },
  { name: 'NE', base: 9, shadowBase: 9, reflect: false },
  { name: 'E', base: 18, shadowBase: 18, reflect: false },
  { name: 'SE', base: 27, shadowBase: 27, reflect: false },
  { name: 'S', base: 36, shadowBase: 36, reflect: false },
  { name: 'SW', base: 27, shadowBase: 77, reflect: true },
  { name: 'W', base: 18, shadowBase: 68, reflect: true },
  { name: 'NW', base: 9, shadowBase: 59, reflect: true },
];

for (const dir of heroDirs) {
  for (let frame = 0; frame < 4; frame++) {
    const surf = createSurface(64, 64);
    const shSpr = decodeICNSprite('SHADOW32.ICN', dir.shadowBase + frame);
    const heroSpr = decodeICNSprite('KNGT32.ICN', dir.base + frame);
    const flagSpr = decodeICNSprite('B-FLAG32.ICN', dir.base + frame);

    const originX = 16;
    const originY = 24;

    if (shSpr) {
      blitSurface(surf, shSpr, originX + shSpr.offsetX, originY + shSpr.offsetY + 32);
    }
    if (heroSpr) {
      const hx = dir.reflect
        ? originX + (32 + 1 - heroSpr.offsetX - heroSpr.width)
        : originX + heroSpr.offsetX;
      const hy = originY + heroSpr.offsetY + 32 - 1;
      blitSurface(surf, heroSpr, hx, hy, dir.reflect, false);
    }
    if (flagSpr) {
      const fx = dir.reflect
        ? originX + (32 + 1 - flagSpr.offsetX - flagSpr.width)
        : originX + flagSpr.offsetX;
      const fy = originY + flagSpr.offsetY + 32 - 1;
      blitSurface(surf, flagSpr, fx, fy, dir.reflect, false);
    }
    savePNG(path.join(OUT_DIR, `hero/knight_${dir.name}_${frame}.png`), surf);
  }
}

// I. Green Movement Path Arrows (ROUTE.ICN: index 0 = 'X' target, 25..48 = all 24 directional/curved arrows)
for (let idx = 0; idx <= 48; idx++) {
  const spr = decodeICNSprite('ROUTE.ICN', idx);
  if (!spr) continue;
  const surf = createSurface(48, 48);
  blitSurface(surf, spr, 8 + spr.offsetX, 8 + spr.offsetY);
  savePNG(path.join(OUT_DIR, `route/route_${idx}.png`), surf);
}

// J. Terrain Tiles from GROUND32.TIL & STON.TIL
const terrainSamples = {
  water_0: 16,
  water_1: 17,
  grass_0: 68,
  grass_1: 69,
  grass_2: 70,
  grass_3: 71,
  dirt_0: 337,
  dirt_1: 338,
  lava_0: 246,
  lava_1: 247,
  wasteland_0: 399,
  wasteland_1: 400,
  beach_0: 415,
};

for (const [name, idx] of Object.entries(terrainSamples)) {
  if (ground32Tiles[idx]) {
    savePNG(path.join(OUT_DIR, `tiles/${name}.png`), ground32Tiles[idx]);
  }
}

for (let i = 0; i < 4; i++) {
  if (stonTiles[i]) {
    savePNG(path.join(OUT_DIR, `tiles/ston_${i}.png`), stonTiles[i]);
  }
}

const roadIndices = [0, 1, 2, 3, 4, 5, 6, 7, 14, 16, 17, 18, 19, 20, 28, 31];
for (const rIdx of roadIndices) {
  const spr = decodeICNSprite('ROAD.ICN', rIdx);
  if (spr) {
    const surf = createSurface(32, 32);
    blitSurface(surf, ground32Tiles[68], 0, 0);
    blitSurface(surf, spr, spr.offsetX, spr.offsetY);
    savePNG(path.join(OUT_DIR, `tiles/road_${rIdx}.png`), surf);
  }
}

// K. Bake Full 12x10 Square-Grid Adventure Map Ground Texture from src/data/overworld.json
const overworldJsonPath = path.resolve('src/data/overworld.json');
if (fs.existsSync(overworldJsonPath)) {
  const overworldDef = JSON.parse(fs.readFileSync(overworldJsonPath, 'utf8'));
  const cols = overworldDef.cols || 12;
  const rows = overworldDef.rows || 10;
  const mapSurf = createSurface(cols * 32, rows * 32);

  const tileByCoord = new Map();
  for (const t of overworldDef.tiles || []) {
    tileByCoord.set(`${t.col},${t.row}`, t.terrain);
  }

  const grassVariants = [68, 69, 70, 71];
  const dirtVariants = [337, 338, 339, 340];
  const lavaVariants = [246, 247, 399, 400];
  const waterVariants = [16, 17, 18, 19];

  // 1. Base Grass Pass across the entire 384x320 canvas using seamless GROUND32.TIL grass tiles
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const hash = (c * 37 + r * 17) & 3;
      const grassSurf = ground32Tiles[grassVariants[hash]] || ground32Tiles[68];
      const flipX = ((c + r) & 1) === 1;
      const flipY = ((c * 3 + r) & 2) === 2;
      blitSurface(mapSurf, grassSurf, c * 32, r * 32, flipX, flipY);
    }
  }

  // Deterministic 2D value noise for organic HoMM2 shoreline & biome contours
  const hash2D = (ix, iy) => {
    const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const valueNoise = (x, y, scale = 10) => {
    const gx = x / scale;
    const gy = y / scale;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const n00 = hash2D(x0, y0);
    const n10 = hash2D(x0 + 1, y0);
    const n01 = hash2D(x0, y0 + 1);
    const n11 = hash2D(x0 + 1, y0 + 1);
    return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
  };

  // Sample bilinearly smoothed terrain weight for 'water' and 'corrupted' so lakes & wastelands have curved organic borders
  const sampleTerrainWeight = (mx, my, targetTerrain) => {
    const gx = mx / 32 - 0.5;
    const gy = my / 32 - 0.5;
    const c0 = Math.floor(gx);
    const r0 = Math.floor(gy);
    const fx = gx - c0;
    const fy = gy - r0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);

    const getVal = (cc, rr) => {
      const clampedC = Math.max(0, Math.min(cols - 1, cc));
      const clampedR = Math.max(0, Math.min(rows - 1, rr));
      const t = tileByCoord.get(`${clampedC},${clampedR}`) || 'grass';
      if (targetTerrain === 'corrupted') {
        return t === 'corrupted' || (t === 'mountain' && clampedC >= 9 && clampedR >= 7) ? 1.0 : 0.0;
      }
      return t === targetTerrain ? 1.0 : 0.0;
    };

    const w00 = getVal(c0, r0);
    const w10 = getVal(c0 + 1, r0);
    const w01 = getVal(c0, r0 + 1);
    const w11 = getVal(c0 + 1, r0 + 1);
    return (w00 * (1 - sx) + w10 * sx) * (1 - sy) + (w01 * (1 - sx) + w11 * sx) * sy;
  };

  const beachTile = ground32Tiles[415];
  const dirtTileA = ground32Tiles[337];
  const dirtTileB = ground32Tiles[338];
  const lavaTileA = ground32Tiles[246];
  const lavaTileB = ground32Tiles[399];
  const waterTileA = ground32Tiles[16];
  const waterTileB = ground32Tiles[17];

  for (let my = 0; my < rows * 32; my++) {
    for (let mx = 0; mx < cols * 32; mx++) {
      const tx = mx & 31;
      const ty = my & 31;
      const pIdx = (ty * 32 + tx) * 4;
      const n1 = (valueNoise(mx, my, 9) - 0.5) * 0.28;
      const dither = ((mx + my) & 1) * 0.04;

      // 1b. Organic Corrupted / Volcanic Badlands transition (Grass -> Dirt -> Scorched Lava Rock)
      const corrW = sampleTerrainWeight(mx, my, 'corrupted') + n1 + dither;
      if (corrW > 0.62) {
        const src = ((Math.floor(mx / 32) + Math.floor(my / 32)) & 1) === 0 ? lavaTileA : lavaTileB;
        setPixel(mapSurf, mx, my, src.data[pIdx], src.data[pIdx + 1], src.data[pIdx + 2], 255);
      } else if (corrW > 0.34) {
        const src = ((Math.floor(mx / 32) + Math.floor(my / 32)) & 1) === 0 ? dirtTileA : dirtTileB;
        setPixel(mapSurf, mx, my, src.data[pIdx], src.data[pIdx + 1], src.data[pIdx + 2], 255);
      }

      // 1c. Organic Water Lakes with Golden HoMM2 Sandy Shoreline (Grass -> Sand Beach -> Deep Water)
      const waterW = sampleTerrainWeight(mx, my, 'water') + n1 * 0.85;
      if (waterW > 0.54) {
        const src = ((Math.floor(mx / 32) + Math.floor(my / 32)) & 1) === 0 ? waterTileA : waterTileB;
        setPixel(mapSurf, mx, my, src.data[pIdx], src.data[pIdx + 1], src.data[pIdx + 2], 255);
      } else if (waterW > 0.36) {
        setPixel(mapSurf, mx, my, beachTile.data[pIdx], beachTile.data[pIdx + 1], beachTile.data[pIdx + 2], 255);
      }
    }
  }

  // 2. Seamless Connected Cobblestone Roads (sampling ROAD.ICN & dirt shoulder along road graph segments)
  const isRoadLike = (c, r) => {
    const t = tileByCoord.get(`${c},${r}`);
    return t === 'road' || t === 'citadel';
  };

  const roadSegments = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isRoadLike(c, r)) continue;
      const x0 = c * 32 + 16;
      const y0 = r * 32 + 16;
      if (isRoadLike(c + 1, r)) {
        roadSegments.push([x0, y0, (c + 1) * 32 + 16, y0]);
      }
      if (isRoadLike(c, r + 1)) {
        roadSegments.push([x0, y0, x0, (r + 1) * 32 + 16]);
      }
    }
  }

  const distToSegment = (px, py, x1, y1, x2, y2) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  };

  for (let my = 0; my < rows * 32; my++) {
    for (let mx = 0; mx < cols * 32; mx++) {
      let minDist = 999;
      for (const [x1, y1, x2, y2] of roadSegments) {
        const d = distToSegment(mx, my, x1, y1, x2, y2);
        if (d < minDist) minDist = d;
      }
      const edgeNoise = (valueNoise(mx, my, 5) - 0.5) * 2.2;
      const d = minDist + edgeNoise;
      if (d <= 5.6) {
        // Authentic HoMM2 cobblestone road surface
        const tx = mx & 31;
        const ty = my & 31;
        const pIdx = (ty * 32 + tx) * 4;
        const cobbleHash = ((mx * 7 + my * 13) ^ (mx >> 1)) & 3;
        if (cobbleHash === 0) {
          setPixel(mapSurf, mx, my, 188, 152, 104, 255);
        } else if (cobbleHash === 1) {
          setPixel(mapSurf, mx, my, 164, 128, 82, 255);
        } else if (cobbleHash === 2) {
          setPixel(mapSurf, mx, my, 206, 174, 124, 255);
        } else {
          setPixel(mapSurf, mx, my, dirtTileA.data[pIdx], dirtTileA.data[pIdx + 1], dirtTileA.data[pIdx + 2], 255);
        }
      } else if (d <= 7.4) {
        // Warm worn dirt road shoulder
        const tx = mx & 31;
        const ty = my & 31;
        const pIdx = (ty * 32 + tx) * 4;
        setPixel(mapSurf, mx, my, dirtTileA.data[pIdx], dirtTileA.data[pIdx + 1], dirtTileA.data[pIdx + 2], 255);
      }
    }
  }

  savePNG(path.join(OUT_DIR, 'overworld_ground.png'), mapSurf);
}

console.log('Successfully extracted and composited HoMM2 assets to', OUT_DIR);
