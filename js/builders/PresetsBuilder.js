/**
 * Domino Shen — 6 大預設範例 3D 骨牌陣型產生器
 * 嚴格使用等弧長取樣與幾何分叉校正，確保每一組範例具備極高連鎖推倒成功率。
 */

import { buildDominoesFromImage } from './ImageToDomino.js';

/**
 * 將原始多點路徑以固定弧長間距重新取樣並計算指向下一片的 yaw 角度
 */
export function samplePathToDominoes(rawPoints, spacing = 0.57, colorFn = null) {
  if (!rawPoints || rawPoints.length < 2) return [];

  // 1. 計算累積弧長
  const cumLen = [0];
  for (let i = 1; i < rawPoints.length; i++) {
    const dx = rawPoints[i].x - rawPoints[i - 1].x;
    const dz = rawPoints[i].z - rawPoints[i - 1].z;
    cumLen.push(cumLen[i - 1] + Math.hypot(dx, dz));
  }

  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < spacing * 0.5) return [];

  // 2. 等距插值出精準中心座標
  const sampled = [];
  let segIdx = 0;
  for (let dist = 0; dist <= totalLen; dist += spacing) {
    while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < dist) {
      segIdx++;
    }
    const segStart = cumLen[segIdx];
    const segEnd = cumLen[segIdx + 1];
    const ratio = segEnd > segStart ? (dist - segStart) / (segEnd - segStart) : 0;
    const p0 = rawPoints[segIdx];
    const p1 = rawPoints[segIdx + 1];
    sampled.push({
      x: p0.x + (p1.x - p0.x) * ratio,
      z: p0.z + (p1.z - p0.z) * ratio
    });
  }

  // 3. 計算每片朝向（局部 +Z 精確對準下一片中心）
  const result = [];
  for (let i = 0; i < sampled.length; i++) {
    let dx;
    let dz;
    if (i < sampled.length - 1) {
      dx = sampled[i + 1].x - sampled[i].x;
      dz = sampled[i + 1].z - sampled[i].z;
    } else {
      dx = sampled[i].x - sampled[i - 1].x;
      dz = sampled[i].z - sampled[i - 1].z;
    }
    const yaw = Math.atan2(dx, dz);
    const t = sampled.length > 1 ? i / (sampled.length - 1) : 0;
    const color = colorFn ? colorFn(t, i) : `hsl(${Math.round(t * 320)}, 92%, 60%)`;
    result.push({ x: sampled[i].x, z: sampled[i].z, yaw, color });
  }

  return result;
}

/**
 * 範例 1：彩虹直線衝刺
 */
function buildRainbowLine() {
  const count = 48;
  const spacing = 0.57;
  const startZ = -((count - 1) * spacing) * 0.5;
  const dominoes = [];

  for (let i = 0; i < count; i++) {
    const hue = Math.round((i / (count - 1)) * 330);
    dominoes.push({
      x: 0,
      z: startZ + i * spacing,
      yaw: 0,
      color: `hsl(${hue}, 92%, 60%)`
    });
  }
  return { dominoes, starters: [0], waveSchedule: [], preferTopDown: false };
}

/**
 * 範例 2：S 型流暢彎道
 */
function buildSCurve() {
  const raw = [];
  const steps = 260;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = -15 + t * 30;
    const x = Math.sin(t * Math.PI * 3.0) * 5.2;
    raw.push({ x, z });
  }
  const dominoes = samplePathToDominoes(raw, 0.57, (t) => {
    const hue = Math.round(180 + t * 165) % 360;
    return `hsl(${hue}, 90%, 62%)`;
  });
  return { dominoes, starters: [0], waveSchedule: [], preferTopDown: false };
}

/**
 * 範例 3：分叉連鎖樹（1 幹 -> 2 枝 -> 4 條彩色匯流平行軌道）
 */
function buildBranchTree() {
  const dominoes = [];

  // 主幹（z: -12 -> -6.8）
  const trunk = samplePathToDominoes(
    [{ x: 0, z: -12.0 }, { x: 0, z: -6.8 }],
    0.56,
    (t) => `hsl(${Math.round(45 - t * 20)}, 96%, 60%)`
  );
  dominoes.push(...trunk);

  // 輔助建立平滑 S 彎分支的函式
  const makeCurveBranch = (x0, z0, x1, z1, hueStart, hueEnd) => {
    const pts = [];
    const n = 80;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // 使用 smoothstep 讓起訖端皆平滑對準 +Z，不會產生突兀銳角
      const ease = t * t * (3 - 2 * t);
      const x = x0 + (x1 - x0) * ease;
      const z = z0 + (z1 - z0) * t;
      pts.push({ x, z });
    }
    return samplePathToDominoes(pts, 0.56, (t) => {
      const hue = Math.round(hueStart + (hueEnd - hueStart) * t);
      return `hsl(${hue}, 92%, 60%)`;
    });
  };

  // 第一階左右兩分支（緊貼主幹末片左右兩側 ±0.23，確保 1 打 2 同步分叉）
  const leftMid = makeCurveBranch(-0.23, -6.26, -3.6, 0.2, 165, 215);
  const rightMid = makeCurveBranch(0.23, -6.26, 3.6, 0.2, 315, 355);
  dominoes.push(...leftMid, ...rightMid);

  // 第二階由 2 枝再分為 4 條華麗彩色終點軌道
  const l1 = makeCurveBranch(-3.83, 0.74, -6.4, 9.6, 175, 130);
  const l2 = makeCurveBranch(-3.37, 0.74, -1.6, 9.6, 200, 260);
  const r1 = makeCurveBranch(3.37, 0.74, 1.6, 9.6, 275, 315);
  const r2 = makeCurveBranch(3.83, 0.74, 6.4, 9.6, 340, 390);
  dominoes.push(...l1, ...l2, ...r1, ...r2);

  return { dominoes, starters: [0], waveSchedule: [], preferTopDown: false };
}

/**
 * 範例 4：黃金螺旋渦流（由外圈向中心旋入）
 */
function buildSpiral() {
  const raw = [];
  const totalTurns = 3.2;
  const maxTheta = totalTurns * Math.PI * 2;
  const steps = 620;

  // 從外圈 (r = 10.6) 平滑旋入內圈 (r = 1.65)
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const theta = (1 - u) * maxTheta;
    const r = 1.65 + (1 - u) * 8.95;
    raw.push({
      x: Math.cos(theta) * r,
      z: Math.sin(theta) * r
    });
  }

  const dominoes = samplePathToDominoes(raw, 0.56, (t) => {
    const hue = Math.round(35 + t * 290) % 360;
    return `hsl(${hue}, 94%, 60%)`;
  });

  return { dominoes, starters: [0], waveSchedule: [], preferTopDown: false };
}

/**
 * 範例 5：雙線交會愛心（底部點火左右同時展開，於頂部匯合）
 */
function buildDoubleHeart() {
  const dominoes = [];

  // 底部進場直線助跑（從 z = +10.2 往 -Z 衝向愛心尖端 z = +6.5）
  const stem = samplePathToDominoes(
    [{ x: 0, z: 10.2 }, { x: 0, z: 6.5 }],
    0.55,
    (t) => `hsl(${Math.round(320 + t * 25)}, 95%, 64%)`
  );
  dominoes.push(...stem);

  // 建立對稱左右心形曲線（起點於愛心底端左右 ±0.23，流暢繞上頂部凹點會合）
  const buildHeartSide = (sideSign) => {
    const pts = [];
    const n = 160;
    for (let i = 0; i <= n; i++) {
      // u 從 0（底端）到 1（頂部中央）
      const u = i / n;
      const theta = Math.PI * (1 - u); // PI -> 0
      // 經典心形方程式縮放，保證底端角度平順易連倒
      const hx = 16 * Math.pow(Math.sin(theta), 3) * 0.48;
      const hy = (13 * Math.cos(theta) - 5 * Math.cos(2 * theta) - 2 * Math.cos(3 * theta) - Math.cos(4 * theta)) * 0.45;
      // 將 Y 映對到 -Z（使愛心正對鏡頭）
      const x = sideSign * (Math.abs(hx) + (1 - u) * 0.24);
      const z = -hy - 1.05;
      pts.push({ x, z });
    }
    // 確保起始點精確緊貼進場主幹末端
    pts[0] = { x: sideSign * 0.23, z: 5.96 };

    return samplePathToDominoes(pts, 0.56, (t) => {
      const hue = sideSign < 0
        ? Math.round(335 + t * 30) % 360
        : Math.round(320 - t * 40 + 360) % 360;
      return `hsl(${hue}, 94%, 62%)`;
    });
  };

  dominoes.push(...buildHeartSide(-1));
  dominoes.push(...buildHeartSide(1));

  return { dominoes, starters: [0], waveSchedule: [], preferTopDown: false };
}

/**
 * 範例 6：內建彩圖骨牌範例牆（程式繪製高質感像素霓虹愛心徽章，免上傳即體驗圖片全倒！）
 */
function buildPixelDemo() {
  const w = 24;
  const h = 20;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // 深邃星夜漸層背景
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#1e1b4b');
  grad.addColorStop(0.5, '#312e81');
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 四角霓虹邊框點綴
  ctx.strokeStyle = '#00f5d4';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(0.6, 0.6, w - 1.2, h - 1.2);

  // 中央繪製高飽和漸層大愛心
  const heartGrad = ctx.createLinearGradient(4, 3, 20, 17);
  heartGrad.addColorStop(0, '#ff2e93');
  heartGrad.addColorStop(0.55, '#ff6b6b');
  heartGrad.addColorStop(1, '#ffd166');
  ctx.fillStyle = heartGrad;
  ctx.beginPath();
  ctx.moveTo(12, 16.5);
  ctx.bezierCurveTo(3.5, 11.2, 3.5, 4.2, 8.2, 4.2);
  ctx.bezierCurveTo(10.4, 4.2, 11.6, 5.8, 12, 7.2);
  ctx.bezierCurveTo(12.4, 5.8, 13.6, 4.2, 15.8, 4.2);
  ctx.bezierCurveTo(20.5, 4.2, 20.5, 11.2, 12, 16.5);
  ctx.fill();

  // 愛心左上方高光與星光點綴
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(7, 6, 2, 2);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(3, 3, 2, 2);
  ctx.fillRect(19, 15, 2, 2);

  return buildDominoesFromImage(canvas, {
    cols: 24,
    layout: 'wave',
    fillBackground: true,
    skipWhite: false,
    vividColor: true
  });
}

/**
 * 依據範例名稱產生完整陣型資料
 */
export function buildPreset(presetId) {
  switch (presetId) {
    case 'rainbow-line':
      return buildRainbowLine();
    case 's-curve':
      return buildSCurve();
    case 'branch-tree':
      return buildBranchTree();
    case 'spiral':
      return buildSpiral();
    case 'double-heart':
      return buildDoubleHeart();
    case 'pixel-demo':
      return buildPixelDemo();
    default:
      return buildRainbowLine();
  }
}
