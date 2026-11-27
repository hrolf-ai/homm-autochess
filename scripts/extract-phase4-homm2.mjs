import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const AGG_PATH = path.resolve('.cache/homm2_demo/extracted/DATA/HEROES2.AGG');
const MP2_PATH = path.resolve('.cache/homm2_demo/extracted/MAPS/BROKENA.MP2');
const OUT_DIR = path.resolve('public/assets/homm2');
const DATA_DIR = path.resolve('src/data');

if (!fs.existsSync(AGG_PATH)) {
  throw new Error(`Missing HEROES2.AGG at ${AGG_PATH}`);
}

for (const sub of ['atlases', 'maps', 'sprites', 'hero', 'ui']) {
  fs.mkdirSync(path.join(OUT_DIR, sub), { recursive: true });
}

// ============================================================================
// 1. Minimal RGBA PNG Encoder
// ============================================================================
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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
function savePNG(filePath, surf) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(surf.width, 0);
  ihdr.writeUInt32BE(surf.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = surf.width * 4;
  const raw = Buffer.alloc((stride + 1) * surf.height);
  for (let y = 0; y < surf.height; y++) {
    raw[y * (stride + 1)] = 0;
    surf.data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

function createSurface(width, height) {
  return { width, height, data: Buffer.alloc(width * height * 4, 0) };
}

function setPixel(surf, x, y, r, g, b, a = 255) {
  if (x < 0 || x >= surf.width || y < 0 || y >= surf.height || a <= 0) return;
  const idx = (y * surf.width + x) * 4;
  if (a === 255 || surf.data[idx + 3] === 0) {
    surf.data[idx] = r;
    surf.data[idx + 1] = g;
    surf.data[idx + 2] = b;
    surf.data[idx + 3] = a;
  } else {
    const srcA = a / 255;
    const dstA = surf.data[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    surf.data[idx] = Math.round((r * srcA + surf.data[idx] * dstA * (1 - srcA)) / outA);
    surf.data[idx + 1] = Math.round((g * srcA + surf.data[idx + 1] * dstA * (1 - srcA)) / outA);
    surf.data[idx + 2] = Math.round((b * srcA + surf.data[idx + 2] * dstA * (1 - srcA)) / outA);
    surf.data[idx + 3] = Math.round(outA * 255);
  }
}

function blitSurface(dst, src, dx, dy, flipX = false, flipY = false) {
  if (!src) return;
  for (let sy = 0; sy < src.height; sy++) {
    const ty = dy + (flipY ? src.height - 1 - sy : sy);
    if (ty < 0 || ty >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const tx = dx + (flipX ? src.width - 1 - sx : sx);
      if (tx < 0 || tx >= dst.width) continue;
      const sIdx = (sy * src.width + sx) * 4;
      const a = src.data[sIdx + 3];
      if (a > 0) {
        setPixel(dst, tx, ty, src.data[sIdx], src.data[sIdx + 1], src.data[sIdx + 2], a);
      }
    }
  }
}

// ============================================================================
// 2. AGG Archive, KB.PAL, TIL & ICN Decoders (fheroes2 specification)
// ============================================================================
const aggBuf = fs.readFileSync(AGG_PATH);
const fileCount = aggBuf.readUInt16LE(0);
const nameTableOffset = aggBuf.length - fileCount * 15;
const aggFiles = new Map();
for (let i = 0; i < fileCount; i++) {
  const recOff = 2 + i * 12;
  const offset = aggBuf.readUInt32LE(recOff + 4);
  const size = aggBuf.readUInt32LE(recOff + 8);
  const nameOff = nameTableOffset + i * 15;
  const name = aggBuf.subarray(nameOff, nameOff + 15).toString('ascii').split('\0')[0].toUpperCase();
  aggFiles.set(name, aggBuf.subarray(offset, offset + size));
}

const palBuf = aggFiles.get('KB.PAL');
const palette = new Array(256);
for (let i = 0; i < 256; i++) {
  palette[i] = [
    Math.min(255, Math.round((palBuf[i * 3] * 255) / 63)),
    Math.min(255, Math.round((palBuf[i * 3 + 1] * 255) / 63)),
    Math.min(255, Math.round((palBuf[i * 3 + 2] * 255) / 63)),
  ];
}

function decodeTIL(name) {
  const buf = aggFiles.get(name);
  const count = buf.readUInt16LE(0);
  const w = buf.readUInt16LE(2);
  const h = buf.readUInt16LE(4);
  const tiles = [];
  let pos = 6;
  for (let i = 0; i < count; i++) {
    const surf = createSurface(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [r, g, b] = palette[buf[pos++]];
        setPixel(surf, x, y, r, g, b, 255);
      }
    }
    tiles.push(surf);
  }
  return tiles;
}

const icnSpriteCache = new Map();
function decodeICNSprite(icnName, index, isShadowLayer = false) {
  const cacheKey = `${icnName}:${index}:${isShadowLayer ? 1 : 0}`;
  if (icnSpriteCache.has(cacheKey)) return icnSpriteCache.get(cacheKey);

  const buf = aggFiles.get(icnName);
  if (!buf) return null;
  const count = buf.readUInt16LE(0);
  if (index < 0 || index >= count) return null;

  const hOff = 6 + index * 13;
  const offsetX = buf.readInt16LE(hOff);
  const offsetY = buf.readInt16LE(hOff + 2);
  const width = buf.readUInt16LE(hOff + 4);
  const height = buf.readUInt16LE(hOff + 6);
  const spriteType = buf.readUInt8(hOff + 8);
  const dataOffset = 6 + buf.readUInt32LE(hOff + 9);
  const endOffset = index + 1 < count ? 6 + buf.readUInt32LE(hOff + 13 + 9) : buf.length;

  const surf = createSurface(Math.max(1, width), Math.max(1, height));
  surf.offsetX = offsetX;
  surf.offsetY = offsetY;

  let cur = dataOffset;
  let x = 0;
  let y = 0;

  if (( spriteType & 0x20 ) !== 0) {
    while (cur < endOffset && y < height) {
      const cmd = buf[cur++];
      if (cmd === 0x00) {
        x = 0;
        y++;
      } else if (cmd < 0x80) {
        for (let i = 0; i < cmd && x < width; i++, x++) {
          setPixel(surf, x, y, 0, 0, 0, 105);
        }
      } else if (cmd === 0x80) {
        break;
      } else {
        x += cmd - 0x80;
      }
    }
  } else {
    while (cur < endOffset && y < height) {
      const cmd = buf[cur++];
      if (cmd === 0x00) {
        x = 0;
        y++;
      } else if (cmd < 0x80) {
        for (let i = 0; i < cmd && cur < endOffset; i++, x++) {
          const palIdx = buf[cur++];
          if (isShadowLayer) {
            setPixel(surf, x, y, 0, 0, 0, 95);
          } else {
            const [r, g, b] = palette[palIdx];
            setPixel(surf, x, y, r, g, b, 255);
          }
        }
      } else if (cmd === 0x80) {
        break;
      } else if (cmd < 0xc0) {
        x += cmd - 0x80;
      } else if (cmd === 0xc0) {
        if (cur >= endOffset) break;
        const transformValue = buf[cur++];
        const countValue = transformValue & 0x03;
        let len = countValue;
        if (countValue === 0) {
          if (cur >= endOffset) break;
          len = buf[cur++];
        }
        const transformType = ((transformValue & 0x3c) >> 2) + 2;
        const alpha = transformType === 2 ? 155 : transformType === 3 ? 125 : transformType === 4 ? 95 : 65;
        for (let i = 0; i < len; i++, x++) {
          if (x < width && y < height && (transformValue & 0x40)) {
            setPixel(surf, x, y, 0, 0, 0, alpha);
          }
        }
      } else if (cmd === 0xc1) {
        if (cur + 1 >= endOffset) break;
        const len = buf[cur++];
        const palIdx = buf[cur++];
        const [r, g, b] = palette[palIdx];
        for (let i = 0; i < len; i++, x++) {
          if (isShadowLayer) setPixel(surf, x, y, 0, 0, 0, 95);
          else setPixel(surf, x, y, r, g, b, 255);
        }
      } else {
        if (cur >= endOffset) break;
        const len = cmd - 0xc0;
        const palIdx = buf[cur++];
        const [r, g, b] = palette[palIdx];
        for (let i = 0; i < len; i++, x++) {
          if (isShadowLayer) setPixel(surf, x, y, 0, 0, 0, 95);
          else setPixel(surf, x, y, r, g, b, 255);
        }
      }
    }
  }

  icnSpriteCache.set(cacheKey, surf);
  return surf;
}

// ============================================================================
// 3. Export Full GROUND32.TIL (432 tiles) + ROAD.ICN (32) + STREAM.ICN (13) Atlases
// ============================================================================
const ground32 = decodeTIL('GROUND32.TIL');
const ATLAS_COLS = 24;
const ATLAS_ROWS = Math.ceil(ground32.length / ATLAS_COLS); // 18 rows
const groundAtlas = createSurface(ATLAS_COLS * 32, ATLAS_ROWS * 32);
for (let i = 0; i < ground32.length; i++) {
  const c = i % ATLAS_COLS;
  const r = Math.floor(i / ATLAS_COLS);
  blitSurface(groundAtlas, ground32[i], c * 32, r * 32);
}
savePNG(path.join(OUT_DIR, 'atlases/ground32.png'), groundAtlas);

const roadAtlas = createSurface(8 * 32, 4 * 32);
for (let i = 0; i < 32; i++) {
  const spr = decodeICNSprite('ROAD.ICN', i);
  if (!spr) continue;
  const c = i % 8;
  const r = Math.floor(i / 8);
  blitSurface(roadAtlas, spr, c * 32 + spr.offsetX, r * 32 + spr.offsetY);
}
savePNG(path.join(OUT_DIR, 'atlases/roads.png'), roadAtlas);

const streamAtlas = createSurface(8 * 32, 2 * 32);
for (let i = 0; i < 13; i++) {
  const spr = decodeICNSprite('STREAM.ICN', i);
  if (!spr) continue;
  const c = i % 8;
  const r = Math.floor(i / 8);
  blitSurface(streamAtlas, spr, c * 32 + spr.offsetX, r * 32 + spr.offsetY);
}
savePNG(path.join(OUT_DIR, 'atlases/streams.png'), streamAtlas);

// ============================================================================
// 4. Full 9-Frame Hero Gallop + Animated Overworld Objects & Monsters
// ============================================================================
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
  for (let frame = 0; frame < 9; frame++) {
    const surf = createSurface(64, 64);
    const shSpr = decodeICNSprite('SHADOW32.ICN', dir.shadowBase + frame);
    const heroSpr = decodeICNSprite('KNGT32.ICN', dir.base + frame);
    const flagSpr = decodeICNSprite('B-FLAG32.ICN', dir.base + frame);
    const ox = 16;
    const oy = 24;
    if (shSpr) blitSurface(surf, shSpr, ox + shSpr.offsetX, oy + shSpr.offsetY + 32);
    if (heroSpr) {
      const hx = dir.reflect ? ox + (33 - heroSpr.offsetX - heroSpr.width) : ox + heroSpr.offsetX;
      blitSurface(surf, heroSpr, hx, oy + heroSpr.offsetY + 31, dir.reflect, false);
    }
    if (flagSpr) {
      const fx = dir.reflect ? ox + (33 - flagSpr.offsetX - flagSpr.width) : ox + flagSpr.offsetX;
      blitSurface(surf, flagSpr, fx, oy + flagSpr.offsetY + 31, dir.reflect, false);
    }
    savePNG(path.join(OUT_DIR, `hero/knight_${dir.name}_${frame}.png`), surf);
  }
}

// 6-frame Monsters (MINIMON.ICN)
const monsterExports = [
  { key: 'pikeman', id: 4 },
  { key: 'archer', id: 2 },
  { key: 'raider', id: 5 },
  { key: 'cavalry', id: 8 },
  { key: 'mage', id: 33 },
  { key: 'lich', id: 51 },
  { key: 'umbral', id: 53 },
  { key: 'dreadlord', id: 37 },
];
for (const m of monsterExports) {
  const baseIdx = m.id * 9;
  const baseSpr = decodeICNSprite('MINIMON.ICN', baseIdx);
  for (let f = 0; f < 6; f++) {
    const animSpr = decodeICNSprite('MINIMON.ICN', baseIdx + 1 + f);
    const surf = createSurface(64, 64);
    if (baseSpr) blitSurface(surf, baseSpr, 32 + baseSpr.offsetX, 46 + baseSpr.offsetY);
    if (animSpr) blitSurface(surf, animSpr, 32 + animSpr.offsetX, 46 + animSpr.offsetY);
    savePNG(path.join(OUT_DIR, `sprites/monster_${m.key}_${f}.png`), surf);
  }
}

// Resource Piles (OBJNRSRC.ICN: 0/1=Wood, 2/3=Mercury, 4/5=Ore, 6/7=Sulfur, 8/9=Crystal, 10/11=Gems, 12/13=Gold)
const resourcePiles = [
  { name: 'pile_wood', idx: 1 },
  { name: 'pile_ore', idx: 5 },
  { name: 'pile_crystal', idx: 9 },
  { name: 'pile_gems', idx: 11 },
  { name: 'pile_gold', idx: 13 },
];
for (const rp of resourcePiles) {
  const sh = decodeICNSprite('OBJNRSRC.ICN', rp.idx - 1, false);
  const fg = decodeICNSprite('OBJNRSRC.ICN', rp.idx, false);
  const surf = createSurface(64, 32);
  if (sh) blitSurface(surf, sh, sh.offsetX, sh.offsetY);
  if (fg) blitSurface(surf, fg, 32 + fg.offsetX, fg.offsetY);
  savePNG(path.join(OUT_DIR, `sprites/${rp.name}.png`), surf);
}

// Animated Campfire (OBJNMULT.ICN: 130=shadow, 131=base, 132..137=flames!)
for (let f = 0; f < 4; f++) {
  const sh = decodeICNSprite('OBJNMULT.ICN', 130, false);
  const base = decodeICNSprite('OBJNMULT.ICN', 131, false);
  const flame = decodeICNSprite('OBJNMULT.ICN', 132 + f, false);
  const surf = createSurface(64, 48);
  if (sh) blitSurface(surf, sh, sh.offsetX, 16 + sh.offsetY);
  if (base) blitSurface(surf, base, 32 + base.offsetX, 16 + base.offsetY);
  if (flame) blitSurface(surf, flame, 32 + flame.offsetX, 16 + flame.offsetY);
  savePNG(path.join(OUT_DIR, `sprites/campfire_${f}.png`), surf);
}

// Map Relic Artifacts (OBJNARTI.ICN: odd indices are artifacts, even are shadows)
const relicMapSprites = [
  { name: 'relic_aegis', idx: 29 },
  { name: 'relic_cinderblade', idx: 17 },
  { name: 'relic_vampiric', idx: 51 },
  { name: 'relic_soul_harvester', idx: 37 },
];
for (const rm of relicMapSprites) {
  const sh = decodeICNSprite('OBJNARTI.ICN', rm.idx - 1, false);
  const fg = decodeICNSprite('OBJNARTI.ICN', rm.idx, false);
  const surf = createSurface(64, 32);
  if (sh) blitSurface(surf, sh, sh.offsetX, sh.offsetY);
  if (fg) blitSurface(surf, fg, 32 + fg.offsetX, fg.offsetY);
  savePNG(path.join(OUT_DIR, `sprites/${rm.name}.png`), surf);
}

// Animated Windmill (OBJNGRA2.ICN: base tiles + rotating sails 0x17 + 1..3, etc.)
function compositeParts(cols, rows, ax, ay, parts) {
  const surf = createSurface(cols * 32, rows * 32);
  for (const p of parts) {
    const spr = decodeICNSprite(p.icn, p.index, p.shadow);
    if (spr) {
      blitSurface(surf, spr, (ax + p.dx) * 32 + spr.offsetX, (ay + p.dy) * 32 + spr.offsetY);
    }
  }
  return surf;
}

const wmGrid = [
  { base: 23, dx: 0, dy: -2 },
  { base: 27, dx: 1, dy: -2 },
  { base: 35, dx: -1, dy: -1 },
  { base: 39, dx: 0, dy: -1 },
  { base: 43, dx: 1, dy: -1 },
  { base: 51, dx: -1, dy: 0 },
  { base: 55, dx: 0, dy: 0 },
  { base: 59, dx: 1, dy: 0 },
];
for (let f = 0; f < 4; f++) {
  const sOff = (f % 3) + 1;
  const parts = [];
  for (const g of wmGrid) {
    parts.push({ icn: 'OBJNGRA2.ICN', index: g.base, dx: g.dx, dy: g.dy });
    parts.push({ icn: 'OBJNGRA2.ICN', index: g.base + sOff, dx: g.dx, dy: g.dy });
  }
  const wmSurf = compositeParts(3, 3, 1, 2, parts);
  savePNG(path.join(OUT_DIR, `sprites/windmill_${f}.png`), wmSurf);
}

// Observation Watchtower (OBJNMULT.ICN: 97..104)
savePNG(
  path.join(OUT_DIR, 'sprites/observatory.png'),
  compositeParts(2, 3, 1, 2, [
    { icn: 'OBJNMULT.ICN', index: 75, dx: 0, dy: -2 },
    { icn: 'OBJNMULT.ICN', index: 76, dx: 0, dy: -1 },
    { icn: 'OBJNMULT.ICN', index: 77, dx: -1, dy: 0, shadow: true },
    { icn: 'OBJNMULT.ICN', index: 78, dx: 0, dy: 0 },
  ])
);

// ============================================================================
// 5. Authentic HoMM2 UI Chrome & Interactive 640x256 Knight Castle Panorama
// ============================================================================
function saveRawUI(icnName, idx, outName) {
  const spr = decodeICNSprite(icnName, idx);
  if (!spr) return;
  const s = createSurface(spr.width, spr.height);
  blitSurface(s, spr, 0, 0);
  savePNG(path.join(OUT_DIR, `ui/${outName}`), s);
}

saveRawUI('STONBACK.ICN', 0, 'stone_bg.png');
saveRawUI('REQBKG.ICN', 0, 'dialog_bg.png');
saveRawUI('ADVBORD.ICN', 0, 'advbord_full.png');
for (let i = 0; i < 5; i++) {
  saveRawUI('SUNMOON.ICN', i, `sunmoon_${i}.png`);
}
for (let i = 0; i < 16; i++) {
  saveRawUI('ADVBTNS.ICN', i, `advbtn_${i}.png`);
}

// Full 640x256 Knight Castle Panorama + Positioned Building Layers
const townBgSpr = decodeICNSprite('TOWNBKG0.ICN', 0);
const townBaseSurf = createSurface(640, 256);
if (townBgSpr) blitSurface(townBaseSurf, townBgSpr, 0, 0);
// Add static scenery (river/trees/well/tavern) so the town looks lush and alive
for (const extraIcn of ['TWNKEXT0.ICN', 'TWNKTVRN.ICN', 'TWNKWELL.ICN', 'TWNKSTAT.ICN']) {
  const spr = decodeICNSprite(extraIcn, 0);
  if (spr) blitSurface(townBaseSurf, spr, spr.offsetX, spr.offsetY);
}
savePNG(path.join(OUT_DIR, 'ui/town_panorama_bg.png'), townBaseSurf);

const townLayerDefs = [
  { key: 'citadel', icn: 'TWNKCSTL.ICN', idx: 0 },
  { key: 'barracks', icn: 'TWNKDW_0.ICN', idx: 0 },
  { key: 'archery', icn: 'TWNKUP_1.ICN', idx: 0 },
  { key: 'guild', icn: 'TWNKUP_2.ICN', idx: 0 },
  { key: 'cathedral', icn: 'TWNKUP_5.ICN', idx: 0 },
];
const townLayerMeta = {};
for (const ld of townLayerDefs) {
  const spr = decodeICNSprite(ld.icn, ld.idx);
  if (!spr) continue;
  const layerSurf = createSurface(640, 256);
  blitSurface(layerSurf, spr, spr.offsetX, spr.offsetY);
  savePNG(path.join(OUT_DIR, `ui/town_layer_${ld.key}.png`), layerSurf);
  townLayerMeta[ld.key] = {
    x: spr.offsetX,
    y: spr.offsetY,
    w: spr.width,
    h: spr.height,
  };
}
fs.writeFileSync(
  path.join(OUT_DIR, 'ui/town_panorama_meta.json'),
  JSON.stringify(townLayerMeta, null, 2)
);

// ============================================================================
// 6. Decode Official BROKENA.MP2 ("Broken Alliance" 72x72) Map & Static Layer!
// ============================================================================
// ObjectIcnType -> ICN filename table from mp2.h / mp2_helper.cpp
const OBJ_ICN_TYPE_MAP = {
  6: 'BOAT32.ICN',
  10: 'OBJNHAUN.ICN',
  11: 'OBJNARTI.ICN',
  12: 'MONS32.ICN',
  14: 'FLAG32.ICN',
  20: 'MINIMON.ICN',
  21: 'MINIHERO.ICN',
  22: 'MTNSNOW.ICN',
  23: 'MTNSWMP.ICN',
  24: 'MTNLAVA.ICN',
  25: 'MTNDSRT.ICN',
  26: 'MTNDIRT.ICN',
  27: 'MTNMULT.ICN',
  29: 'EXTRAOVR.ICN',
  30: 'ROAD.ICN',
  31: 'MTNCRCK.ICN',
  32: 'MTNGRAS.ICN',
  33: 'TREJNGL.ICN',
  34: 'TREEVIL.ICN',
  35: 'OBJNTOWN.ICN',
  36: 'OBJNTWBA.ICN',
  37: 'OBJNTWSH.ICN',
  38: 'OBJNTWRD.ICN',
  39: 'OBJNXTRA.ICN',
  40: 'OBJNWAT2.ICN',
  41: 'OBJNMUL2.ICN',
  42: 'TRESNOW.ICN',
  43: 'TREFIR.ICN',
  44: 'TREFALL.ICN',
  45: 'STREAM.ICN',
  46: 'OBJNRSRC.ICN',
  48: 'OBJNGRA2.ICN',
  49: 'TREDECI.ICN',
  50: 'OBJNWATR.ICN',
  51: 'OBJNGRAS.ICN',
  52: 'OBJNSNOW.ICN',
  53: 'OBJNSWMP.ICN',
  54: 'OBJNLAVA.ICN',
  55: 'OBJNDSRT.ICN',
  56: 'OBJNDIRT.ICN',
  57: 'OBJNCRCK.ICN',
  58: 'OBJNLAV3.ICN',
  59: 'OBJNMULT.ICN',
  60: 'OBJNLAV2.ICN',
};

// Exact shadow sprite bitsets from fheroes2 maps_tiles.cpp
const SHADOW_SETS = {
  'MTNDSRT.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNGRAS.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNLAVA.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNMULT.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNSNOW.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNSWMP.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 45, 49, 52, 55, 59, 62, 65, 68, 71, 74, 75, 79, 80]),
  'MTNCRCK.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 47, 53, 62, 68, 72, 75, 79, 82, 85, 89, 92, 95, 98, 101, 104, 105, 109, 110]),
  'MTNDIRT.ICN': new Set([0, 5, 11, 17, 21, 26, 32, 38, 42, 47, 53, 62, 68, 72, 75, 79, 82, 85, 89, 92, 95, 98, 101, 104, 105, 109, 110]),
  'TREDECI.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'TREEVIL.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'TREFALL.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'TREFIR.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'TREJNGL.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'TRESNOW.ICN': new Set([0, 3, 7, 10, 13, 17, 20, 23, 26, 29, 32, 34]),
  'OBJNTWSH.ICN': 'ALL',
  'OBJNTWRD.ICN': 'GT31',
};

function isShadowPart(icnFile, idx) {
  const rule = SHADOW_SETS[icnFile];
  if (!rule) return false;
  if (rule === 'ALL') return true;
  if (rule === 'GT31') return idx > 31;
  return rule.has(idx);
}

if (fs.existsSync(MP2_PATH)) {
  const mp2 = fs.readFileSync(MP2_PATH);
  const w = mp2.readUInt32LE(420);
  const h = mp2.readUInt32LE(424);
  const worldSize = w * h;
  const addonPos = 428 + worldSize * 20;
  const addonCount = mp2.readUInt32LE(addonPos);

  const addons = new Array(addonCount);
  for (let i = 0; i < addonCount; i++) {
    const aOff = addonPos + 4 + i * 15;
    addons[i] = {
      nextAddonIndex: mp2.readUInt16LE(aOff),
      objectNameN1: mp2.readUInt8(aOff + 2) * 2,
      bottomIcnImageIndex: mp2.readUInt8(aOff + 3),
      quantityN: mp2.readUInt8(aOff + 4),
      objectNameN2: mp2.readUInt8(aOff + 5),
      topIcnImageIndex: mp2.readUInt8(aOff + 6),
    };
  }

  // Dynamic pickup/actor object types NOT baked into the static terrain canvas
  const DYNAMIC_ACTOR_TYPES = new Set([
    134, // OBJ_TREASURE_CHEST
    136, // OBJ_CAMPFIRE
    152, // OBJ_MONSTER
    155, // OBJ_RESOURCE
    173, // OBJ_ARTIFACT
    174, // OBJ_RANDOM_RESOURCE
    175, // OBJ_RANDOM_MONSTER
    179, // OBJ_RANDOM_MONSTER_WEAK
    180, // OBJ_RANDOM_MONSTER_MEDIUM
    181, // OBJ_RANDOM_MONSTER_STRONG
    182, // OBJ_RANDOM_MONSTER_VERY_STRONG
    183, // OBJ_HERO
    244, // OBJ_RANDOM_ARTIFACT_TREASURE
    245, // OBJ_RANDOM_ARTIFACT_MINOR
    246, // OBJ_RANDOM_ARTIFACT_MAJOR
  ]);

  const DYNAMIC_ACTOR_ICNS = new Set([
    'MONS32.ICN',
    'MINIMON.ICN',
    'MINIHERO.ICN',
    'OBJNRSRC.ICN',
    'OBJNARTI.ICN',
  ]);

  const mapCanvas = createSurface(w * 32, h * 32);
  const tilesOut = [];
  const poisOut = [];

  // Pass 1: Exact GROUND32.TIL base terrain with MP2 flip flags
  const parsedTiles = new Array(worldSize);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const off = 428 + idx * 20;
      const tilIdx = mp2.readUInt16LE(off);
      const objName1 = mp2.readUInt8(off + 2);
      const bIdx = mp2.readUInt8(off + 3);
      const q1 = mp2.readUInt8(off + 4);
      const objName2 = mp2.readUInt8(off + 6);
      const tIdx = mp2.readUInt8(off + 7);
      const terrainFlags = mp2.readUInt8(off + 8);
      const mapObjType = mp2.readUInt8(off + 9);
      const nextAddon = mp2.readUInt16LE(off + 10);

      const shape = terrainFlags & 0x03;
      const flipY = (shape & 0x01) !== 0;
      const flipX = (shape & 0x02) !== 0;
      const gSurf = ground32[tilIdx] || ground32[68];
      blitSurface(mapCanvas, gSurf, x * 32, y * 32, flipX, flipY);

      parsedTiles[idx] = {
        x,
        y,
        tilIdx,
        flipX,
        flipY,
        objName1,
        bIdx,
        layer1: q1 & 0x03,
        objName2,
        tIdx,
        mapObjType,
        nextAddon,
      };
    }
  }

  // Pass 2: Roads, Streams, Shadows, Trees, Mountains & Static Buildings in Y-sorted order
  const drawPart = (x, y, objTypeByte, imgIdx) => {
    if (imgIdx === 255) return;
    const icnType = objTypeByte >> 2;
    const icnFile = OBJ_ICN_TYPE_MAP[icnType];
    if (!icnFile || DYNAMIC_ACTOR_ICNS.has(icnFile)) return;
    // Convert OBJNTWRD (random castle placeholder) to OBJNTOWN (Knight/Warlock/Necro castles)
    let resolvedIcn = icnFile;
    let resolvedIdx = imgIdx;
    if (icnFile === 'OBJNTWRD.ICN') {
      if (imgIdx < 32) {
        resolvedIcn = 'OBJNTOWN.ICN';
        const raceIdx = ((Math.floor(x / 20) + Math.floor(y / 20)) % 4);
        resolvedIdx = raceIdx * 32 + (imgIdx % 32);
      } else {
        resolvedIcn = 'OBJNTWSH.ICN';
        const raceIdx = ((Math.floor(x / 20) + Math.floor(y / 20)) % 4);
        resolvedIdx = raceIdx * 16 + ((imgIdx - 32) % 16);
      }
    }
    // Skip campfire (OBJNMULT 130..137) and windmills so they render as animated POIs
    if (resolvedIcn === 'OBJNMULT.ICN' && resolvedIdx >= 130 && resolvedIdx <= 137) return;
    if (resolvedIcn === 'OBJNGRA2.ICN' && resolvedIdx >= 23 && resolvedIdx <= 62) return;
    if (resolvedIcn === 'OBJNSNOW.ICN' && resolvedIdx >= 96 && resolvedIdx <= 135) return;
    if (resolvedIcn === 'OBJNDIRT.ICN' && resolvedIdx >= 153 && resolvedIdx <= 192) return;
    const spr = decodeICNSprite(resolvedIcn, resolvedIdx, false);
    if (spr) {
      blitSurface(mapCanvas, spr, x * 32 + spr.offsetX, y * 32 + spr.offsetY);
    }
  };

  // First draw TERRAIN/BACKGROUND/SHADOW layers (roads, streams, shadows, town basements), then OBJECT/TOP layers
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pt = parsedTiles[y * w + x];

        const bottomChain = [{ obj: pt.objName1, idx: pt.bIdx, layer: pt.layer1 }];
        const topChain = [{ obj: pt.objName2, idx: pt.tIdx }];
        let curAdd = pt.nextAddon;
        let guard = 0;
        while (curAdd > 0 && curAdd < addons.length && guard++ < 32) {
          const ad = addons[curAdd];
          bottomChain.push({ obj: ad.objectNameN1, idx: ad.bottomIcnImageIndex, layer: ad.quantityN & 0x03 });
          topChain.push({ obj: ad.objectNameN2, idx: ad.topIcnImageIndex });
          curAdd = ad.nextAddonIndex;
        }

        if (pass === 0) {
          // Roads, Streams, Town Basements & Shadows
          for (const b of bottomChain) {
            const icnFile = OBJ_ICN_TYPE_MAP[b.obj >> 2];
            if (!icnFile) continue;
            if (
              icnFile === 'ROAD.ICN' ||
              icnFile === 'STREAM.ICN' ||
              icnFile === 'OBJNTWBA.ICN' ||
              isShadowPart(icnFile, b.idx)
            ) {
              drawPart(x, y, b.obj, b.idx);
            }
          }
        } else if (pass === 1) {
          // Main Ground Objects (Trees, Mountains, Mines, Castles, Windmills)
          for (const b of bottomChain) {
            const icnFile = OBJ_ICN_TYPE_MAP[b.obj >> 2];
            if (!icnFile) continue;
            if (
              icnFile !== 'ROAD.ICN' &&
              icnFile !== 'STREAM.ICN' &&
              icnFile !== 'OBJNTWBA.ICN' &&
              !isShadowPart(icnFile, b.idx)
            ) {
              drawPart(x, y, b.obj, b.idx);
            }
          }
        } else {
          // Top Layer Roofs / Mountain Peaks / Tree Canopies
          for (const tp of topChain) {
            drawPart(x, y, tp.obj, tp.idx);
          }
        }
      }
    }
  }

  savePNG(path.join(OUT_DIR, 'maps/broken_alliance_static.png'), mapCanvas);

  // Build compact tile & POI definition for Broken Alliance (72x72)
  // Player starts at central Knight Castle (28, 25) with Lord Vaelen at (28, 27)!
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const pt = parsedTiles[y * w + x];
      const isWater = pt.tilIdx < 30;
      const t = pt.mapObjType;
      const isAction = t >= 128;
      const baseT = isAction ? t - 128 : t;

      // Check if tile has road sprite
      let hasRoad = false;
      if ((OBJ_ICN_TYPE_MAP[pt.objName1 >> 2] === 'ROAD.ICN' && pt.bIdx !== 255)) {
        hasRoad = true;
      } else {
        let curAdd = pt.nextAddon;
        let g = 0;
        while (curAdd > 0 && curAdd < addons.length && g++ < 16) {
          const ad = addons[curAdd];
          if (OBJ_ICN_TYPE_MAP[ad.objectNameN1 >> 2] === 'ROAD.ICN' && ad.bottomIcnImageIndex !== 255) {
            hasRoad = true;
            break;
          }
          curAdd = ad.nextAddonIndex;
        }
      }

      // Compute terrain category & passability from MP2 object type
      let terrain = 'grass';
      if (isWater) terrain = 'water';
      else if (hasRoad) terrain = 'road';
      else if (pt.tilIdx >= 208 && pt.tilIdx < 262) terrain = 'corrupted';
      else if (pt.tilIdx >= 361 && pt.tilIdx < 415) terrain = 'corrupted';

      // Non-action solid obstacles (trees=99, mountains=100, volcano=101, rock=103, lake=104, deadtree=106, stump=107, crater=108, non-action castle=35/48/49, non-action mine=23/29/1, etc.)
      let hasSolidNonActionPart = false;
      if (!isAction && t !== 0 && t !== 28 && t !== 56 && t !== 102 && t !== 113) {
        // Verify it's not purely shadow
        const icn1 = OBJ_ICN_TYPE_MAP[pt.objName1 >> 2];
        if (!icn1 || !isShadowPart(icn1, pt.bIdx)) {
          hasSolidNonActionPart = true;
        }
      }

      const passable = !isWater && !hasSolidNonActionPart;
      if (terrain !== 'grass' || !passable) {
        tilesOut.push({
          col: x,
          row: y,
          terrain: !passable && !isWater ? 'mountain' : terrain,
          moveCost: hasRoad ? 1 : pt.tilIdx >= 146 && pt.tilIdx < 208 ? 2 : 1,
          passable,
        });
      }

      // Convert MP2 Action Objects into live Auto-Battler POIs!
      if (isAction) {
        const idSuffix = `${x}_${y}`;
        if (x === 28 && y === 25) {
          poisOut.push({
            id: 'town_haven',
            name: 'Haven Citadel (Broken Alliance)',
            type: 'town',
            col: x,
            row: y,
            description: 'Your starting royal stronghold in Broken Alliance.',
            icon: '🏰',
          });
        } else if (t === 163 || t === 176 || t === 177) {
          // Rival Castles -> Boss / Elite Stronghold Sieges!
          const dist = Math.hypot(x - 28, y - 27);
          const isBoss = dist > 30;
          poisOut.push({
            id: `siege_castle_${idSuffix}`,
            name: isBoss ? 'Dreadlord Sovereign Citadel' : 'Rival Warlord Keep',
            type: 'enemy_army',
            col: x,
            row: y,
            description: 'Fortified rival castle! Conquer its garrison to claim massive spoils.',
            icon: '🏰',
            enemyDifficulty: isBoss ? 'Boss' : 'Elite',
            victoryGoldReward: isBoss ? 2500 : 1400,
            victoryCrystalsReward: isBoss ? 8 : 4,
            victoryXpReward: isBoss ? 300 : 180,
            enemyStacks: isBoss
              ? [
                  { unitDefId: 'royal_pikeman', stackSize: 16, col: 2, row: 5 },
                  { unitDefId: 'royal_pikeman', stackSize: 14, col: 4, row: 5 },
                  { unitDefId: 'shadow_stalker', stackSize: 8, col: 1, row: 6 },
                  { unitDefId: 'elven_longbow', stackSize: 11, col: 5, row: 7 },
                  { unitDefId: 'sun_cleric', stackSize: 7, col: 3, row: 6 },
                ]
              : [
                  { unitDefId: 'royal_pikeman', stackSize: 11, col: 3, row: 5 },
                  { unitDefId: 'shadow_stalker', stackSize: 5, col: 1, row: 6 },
                  { unitDefId: 'elven_longbow', stackSize: 8, col: 5, row: 7 },
                  { unitDefId: 'sun_cleric', stackSize: 4, col: 3, row: 6 },
                ],
          });
        } else if (t === 151 || t === 157 || t === 129 || t === 150 || t === 168) {
          // Mines, Sawmills, Alchemist Labs, Water Wheels, Windmills
          const isCrystal = (x + y) % 2 === 0 || t === 129;
          poisOut.push({
            id: `mine_${idSuffix}`,
            name: t === 168 ? 'Royal Windmill' : isCrystal ? 'Crystal & Gem Mine' : 'Gold & Ore Mine',
            type: isCrystal ? 'mine_crystal' : 'mine_gold',
            col: x,
            row: y,
            description: isCrystal ? 'Yields +2 Crystals/day when flagged.' : 'Yields +400 Gold/day when flagged.',
            icon: t === 168 ? '⚙️' : isCrystal ? '💎' : '⛏️',
            spriteVariant: t === 168 ? 'windmill' : undefined,
            dailyGoldIncome: isCrystal ? 0 : 400,
            dailyCrystalIncome: isCrystal ? 2 : 0,
          });
        } else if ([141, 142, 143, 144, 186, 198, 202, 203].includes(t)) {
          const unitPool = ['royal_pikeman', 'elven_longbow', 'shadow_stalker', 'sun_cleric'];
          const unitDefId = unitPool[(x + y) % unitPool.length];
          poisOut.push({
            id: `dwelling_${idSuffix}`,
            name: t === 141 ? "Ranger's Archery House" : t === 198 ? 'Sanctuary Temple' : 'Frontier Garrison',
            type: 'dwelling',
            col: x,
            row: y,
            description: 'Recruits free troops and boosts weekly Haven Citadel growth.',
            icon: '🛡️',
            dwellingUnitDefId: unitDefId,
            dwellingFreeRecruits: 4,
            dwellingBonusGrowth: 2,
          });
        } else if (t === 134 || t === 136 || t === 155 || t === 174) {
          poisOut.push({
            id: `treasure_${idSuffix}`,
            name: t === 136 ? 'Traveler Campfire' : t === 134 ? 'Treasure Chest' : 'Resource Cache',
            type: 'treasure_chest',
            col: x,
            row: y,
            description: 'Collect Gold & Hero XP (Stay-Front pickup).',
            icon: t === 136 ? '🔥' : '📦',
            spriteVariant: t === 136 ? 'campfire' : t === 155 || t === 174 ? 'pile_gold' : undefined,
            chestGoldReward: t === 134 ? 600 : 350,
            chestXpReward: t === 134 ? 65 : 30,
          });
        } else if ([159, 202, 203, 173, 244, 245, 246, 213, 224].includes(t)) {
          const arts = ['soul_harvester', 'aegis_of_thorns', 'cinderblade', 'vampiric_banner'];
          poisOut.push({
            id: `shrine_${idSuffix}`,
            name: t === 224 ? 'Observation Watchtower' : 'Ancient Relic Shrine',
            type: 'shrine_artifact',
            col: x,
            row: y,
            description: t === 224 ? 'Reveals wide Fog of War radius and grants ancient insight.' : 'Unlocks a powerful stack Relic.',
            icon: t === 224 ? '🔭' : '💀',
            artifactId: arts[(x * 3 + y) % arts.length],
          });
        } else if ([152, 175, 179, 180, 181, 182].includes(t)) {
          const isStrong = t === 181 || t === 182;
          const isWeak = t === 179;
          poisOut.push({
            id: `monster_${idSuffix}`,
            name: isStrong ? 'Veteran Dread Guard' : isWeak ? 'Roaming Brigands' : 'Frontier Warband',
            type: 'enemy_army',
            col: x,
            row: y,
            description: 'Hostile monster stack projecting an 8-tile Zone of Control!',
            icon: '⚔️',
            enemyDifficulty: isStrong ? 'Elite' : 'Normal',
            victoryGoldReward: isStrong ? 1100 : 650,
            victoryCrystalsReward: isStrong ? 4 : 2,
            victoryXpReward: isStrong ? 160 : 95,
            enemyStacks: isStrong
              ? [
                  { unitDefId: 'royal_pikeman', stackSize: 10, col: 3, row: 5 },
                  { unitDefId: 'shadow_stalker', stackSize: 5, col: 1, row: 6 },
                  { unitDefId: 'elven_longbow', stackSize: 7, col: 5, row: 7 },
                ]
              : isWeak
                ? [
                    { unitDefId: 'royal_pikeman', stackSize: 6, col: 3, row: 5 },
                    { unitDefId: 'elven_longbow', stackSize: 4, col: 4, row: 7 },
                  ]
                : [
                    { unitDefId: 'royal_pikeman', stackSize: 8, col: 3, row: 5 },
                    { unitDefId: 'elven_longbow', stackSize: 5, col: 5, row: 7 },
                    { unitDefId: 'shadow_stalker', stackSize: 3, col: 1, row: 6 },
                  ],
          });
        }
      }
    }
  }

  // Ensure hero starting tile (28, 27) and castle gate (28, 25..26) are passable road
  for (const [cx, cy, ter] of [[28, 25, 'citadel'], [28, 26, 'road'], [28, 27, 'road']]) {
    const existingIdx = tilesOut.findIndex((t) => t.col === cx && t.row === cy);
    const entry = { col: cx, row: cy, terrain: ter, moveCost: 1, passable: true };
    if (existingIdx >= 0) tilesOut[existingIdx] = entry;
    else tilesOut.push(entry);
  }

  const baseOverworld = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'overworld.json'), 'utf8'));
  const brokenAllianceDef = {
    id: 'mp2_broken_alliance',
    name: 'Broken Alliance (HoMM2 MP2)',
    subtitle: 'The alliance has crumbled and all are at war (72×72 Classic Map)',
    cols: w,
    rows: h,
    hexRadius: 1.0,
    staticMapUrl: '/assets/homm2/maps/broken_alliance_static.png',
    startingHero: {
      ...baseOverworld.startingHero,
      col: 28,
      row: 27,
      maxMovementPoints: 18,
    },
    town: baseOverworld.town,
    tiles: tilesOut,
    pois: poisOut,
  };

  fs.writeFileSync(
    path.join(DATA_DIR, 'broken_alliance.json'),
    JSON.stringify(brokenAllianceDef, null, 2)
  );
  console.log(
    `Exported Broken Alliance (${w}x${h}): ${tilesOut.length} custom tiles, ${poisOut.length} interactive POIs!`
  );
}

console.log('Phase 4 HoMM2 Atlases, Town Panorama, UI Chrome & Broken Alliance extracted!');
