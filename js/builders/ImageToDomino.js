/**
 * Domino Shen — 圖片自動解析與 3D 骨牌陣列產生器
 * 支援圖片取樣、去背／濾白／畫布補齊、鮮豔增強，以及「波浪引信齊倒」與「蛇形一筆連倒」雙模式。
 */

import { MAX_DOMINOES } from '../engine/PhysicsWorld.js';

/**
 * 將 RGB 數值轉換為十六進位色碼，並依需求強化色彩飽和度
 */
function rgbToHex(r, g, b, vivid = false) {
  let nr = r;
  let ng = g;
  let nb = b;

  if (vivid) {
    // 簡易 HSL 飽和度增強，使 3D 光照下色彩更顯眼
    const avg = (nr + ng + nb) / 3;
    const boost = 1.28;
    nr = Math.max(0, Math.min(255, Math.round(avg + (nr - avg) * boost)));
    ng = Math.max(0, Math.min(255, Math.round(avg + (ng - avg) * boost)));
    nb = Math.max(0, Math.min(255, Math.round(avg + (nb - avg) * boost)));
  }

  return (
    '#' +
    ((1 << 24) | (nr << 16) | (ng << 8) | nb)
      .toString(16)
      .slice(1)
  );
}

/**
 * 從圖片／Canvas 擷取像素網格資料
 */
export function sampleImageGrid(source, options = {}) {
  const {
    cols = 28,
    layout = 'wave',
    fillBackground = true,
    skipWhite = false,
    vividColor = true
  } = options;

  const srcW = source.naturalWidth || source.videoWidth || source.width || 1;
  const srcH = source.naturalHeight || source.videoHeight || source.height || 1;
  const aspect = srcH / srcW;

  // 依據不同排陣方式調整長寬比例，確保骨牌倒塌後畫面無變形
  let targetCols = Math.max(8, Math.min(46, Math.round(cols)));
  let targetRows;
  if (layout === 'snake') {
    // 蛇形排法列距較寬（供 U 型彎道轉彎），自動換算對應列數維持原圖比例
    targetRows = Math.max(6, Math.round(targetCols * aspect * (0.56 / 1.65)));
  } else {
    targetRows = Math.max(6, Math.round(targetCols * aspect * (0.62 / 0.56)));
  }

  // 安全上限檢查，為引信與轉彎保留充足名額
  const maxGridCells = MAX_DOMINOES - 320;
  while (targetCols * targetRows > maxGridCells && targetRows > 6) {
    targetRows--;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetCols;
  canvas.height = targetRows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, targetCols, targetRows);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, targetCols, targetRows);

  const imgData = ctx.getImageData(0, 0, targetCols, targetRows).data;
  const grid = [];
  let activePixels = 0;

  for (let r = 0; r < targetRows; r++) {
    const rowArr = [];
    for (let c = 0; c < targetCols; c++) {
      const idx = (r * targetCols + c) * 4;
      const red = imgData[idx];
      const green = imgData[idx + 1];
      const blue = imgData[idx + 2];
      const alpha = imgData[idx + 3];

      const isTransparent = alpha < 72;
      const isWhiteBg = skipWhite && red > 236 && green > 236 && blue > 236;

      if (isTransparent || isWhiteBg) {
        if (fillBackground && !skipWhite) {
          // 以柔和淺灰白畫布骨牌補齊，保證 100% 純物理不間斷全倒
          rowArr.push({ solid: true, color: '#dde5f0', isBg: true });
          activePixels++;
        } else if (fillBackground && skipWhite && isTransparent) {
          rowArr.push({ solid: true, color: '#dde5f0', isBg: true });
          activePixels++;
        } else {
          rowArr.push({ solid: false, color: null, isBg: true });
        }
      } else {
        rowArr.push({
          solid: true,
          color: rgbToHex(red, green, blue, vividColor),
          isBg: false
        });
        activePixels++;
      }
    }
    grid.push(rowArr);
  }

  return {
    cols: targetCols,
    rows: targetRows,
    grid,
    activePixels
  };
}

/**
 * 將取樣結果即時繪製至側邊欄像素預覽畫布，並回傳預估骨牌總數
 */
export function renderPixelPreview(previewCanvas, source, options = {}) {
  const sampled = sampleImageGrid(source, options);
  const { cols, rows, grid, activePixels } = sampled;

  const cellPx = Math.max(4, Math.floor(220 / Math.max(cols, rows)));
  previewCanvas.width = cols * cellPx;
  previewCanvas.height = rows * cellPx;
  const ctx = previewCanvas.getContext('2d');
  ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = grid[r][c];
      if (!cell.solid) continue;
      ctx.fillStyle = cell.color;
      ctx.fillRect(c * cellPx, r * cellPx, cellPx - 0.5, cellPx - 0.5);
    }
  }

  // 估算含引信或轉彎骨牌之總片數
  const extraCount = options.layout === 'snake'
    ? Math.max(0, (rows - 1) * 5)
    : Math.ceil(cols * 1.45);

  return {
    estimatedTotal: Math.min(MAX_DOMINOES, activePixels + extraCount),
    cols,
    rows
  };
}

/**
 * 依據圖片像素網格產生 3D 骨牌藍圖、起點索引與智慧波浪保底排程
 * @returns {{ dominoes: Array<{x:number,z:number,yaw:number,color:string}>, starters: number[], waveSchedule: Array<{delay:number,index:number}>, preferTopDown: boolean }}
 */
export function buildDominoesFromImage(source, options = {}) {
  const sampled = sampleImageGrid(source, options);
  const { cols, rows, grid } = sampled;
  const layout = options.layout || 'wave';

  if (layout === 'snake') {
    return buildSnakeLayout(cols, rows, grid);
  }
  return buildWaveLayout(cols, rows, grid);
}

/**
 * 模式 A：波浪引信齊倒（每一縱列往 +Z 倒下，前方配置斜角引信橫排依序點燃各欄）
 */
function buildWaveLayout(cols, rows, grid) {
  const colStep = 0.62;
  const rowStep = 0.56;
  const totalW = (cols - 1) * colStep;
  const totalD = (rows - 1) * rowStep;
  const startX = -totalW * 0.5;
  const startZ = -totalD * 0.5;

  const dominoes = [];
  const waveSchedule = [];
  const starters = [];

  // 1. 先鋪設圖片前方斜角引信橫排（從左到右往 (+X, +Z) 推進，同時擊發每一縱列首片）
  const fuseZ = startZ - 0.56;
  const fuseStep = 0.44;
  const fuseStartX = startX - 1.1;
  const fuseEndX = startX + totalW + 0.15;
  const fuseYaw = Math.atan2(0.84, 0.54); // 同時傳遞橫向動能與往前掃擊圖片首列

  const fuseCount = Math.max(2, Math.floor((fuseEndX - fuseStartX) / fuseStep) + 1);
  for (let i = 0; i < fuseCount; i++) {
    const fx = fuseStartX + i * fuseStep;
    const hue = Math.round((i / Math.max(1, fuseCount - 1)) * 320);
    dominoes.push({
      x: fx,
      z: fuseZ,
      yaw: fuseYaw,
      color: `hsl(${hue}, 92%, 62%)`
    });
  }
  starters.push(0);

  // 2. 依序排列圖片每一欄像素骨牌（全部面向 +Z 倒下，倒塌後自然平鋪展現像素畫）
  for (let c = 0; c < cols; c++) {
    const x = startX + c * colStep;
    for (let r = 0; r < rows; r++) {
      const cell = grid[r][c];
      if (!cell.solid) continue;

      const z = startZ + r * rowStep;
      const idx = dominoes.length;
      if (idx >= MAX_DOMINOES) break;

      dominoes.push({
        x,
        z,
        yaw: 0, // local +Z 朝世界 +Z 倒下
        color: cell.color
      });

      // 判斷是否為該欄最前端或去背空洞後的獨立區段首片：加入智慧波浪保底時間點
      const prevSolid = r > 0 && grid[r - 1][c].solid;
      if (!prevSolid) {
        const delay = 0.14 + c * 0.042 + r * 0.036;
        waveSchedule.push({ delay, index: idx });
      }
    }
  }

  return {
    dominoes,
    starters,
    waveSchedule,
    preferTopDown: true
  };
}

/**
 * 模式 B：蛇形一筆畫連倒（單一起點貫穿左右折返＋半圓平滑 U 型彎道）
 */
function buildSnakeLayout(cols, rows, grid) {
  const colStep = 0.56;
  const rowStep = 1.65;
  const radius = rowStep * 0.5;
  const totalW = (cols - 1) * colStep;
  const totalD = (rows - 1) * rowStep;
  const startX = -totalW * 0.5;
  const startZ = -totalD * 0.5;

  const dominoes = [];
  const waveSchedule = [];

  for (let r = 0; r < rows; r++) {
    const leftToRight = r % 2 === 0;
    const z = startZ + r * rowStep;
    const rowYaw = leftToRight ? Math.PI * 0.5 : -Math.PI * 0.5;

    for (let step = 0; step < cols; step++) {
      const c = leftToRight ? step : cols - 1 - step;
      const cell = grid[r][c];
      if (!cell.solid) continue;
      if (dominoes.length >= MAX_DOMINOES) break;

      const x = startX + c * colStep;
      const idx = dominoes.length;
      dominoes.push({ x, z, yaw: rowYaw, color: cell.color });

      // 若是去背圖造成同行出現中斷，排入自動接續保底推力
      const prevStepSolid = step > 0 && grid[r][leftToRight ? step - 1 : cols - step].solid;
      if (step > 0 && !prevStepSolid) {
        waveSchedule.push({ delay: 0.15 + idx * 0.032, index: idx });
      }
    }

    // 繪製 U 型半圓迴轉骨牌銜接下一列
    if (r < rows - 1 && dominoes.length + 6 < MAX_DOMINOES) {
      const turnSegments = 5;
      const centerZ = z + radius;
      const centerX = leftToRight ? startX + totalW + 0.12 : startX - 0.12;
      const turnColor = '#94a3b8';

      for (let k = 1; k <= turnSegments; k++) {
        const frac = k / (turnSegments + 1);
        let angle;
        let tx;
        let tz;
        let yaw;

        if (leftToRight) {
          // 右側順時針從 -PI/2 轉到 +PI/2
          angle = -Math.PI * 0.5 + frac * Math.PI;
          tx = centerX + Math.cos(angle) * radius;
          tz = centerZ + Math.sin(angle) * radius;
          // 切線方向 d/dAngle (cos, sin) = (-sin, cos)
          yaw = Math.atan2(-Math.sin(angle), Math.cos(angle));
        } else {
          // 左側逆時針從 -PI/2 轉到 -3PI/2
          angle = -Math.PI * 0.5 - frac * Math.PI;
          tx = centerX + Math.cos(angle) * radius;
          tz = centerZ + Math.sin(angle) * radius;
          // 切線方向 -d/dAngle = (sin, -cos)
          yaw = Math.atan2(Math.sin(angle), -Math.cos(angle));
        }
        dominoes.push({ x: tx, z: tz, yaw, color: turnColor });
      }
    }
  }

  return {
    dominoes,
    starters: dominoes.length > 0 ? [0] : [],
    waveSchedule,
    preferTopDown: true
  };
}
