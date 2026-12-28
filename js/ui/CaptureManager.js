/**
 * Domino Shen — 拍照、錄影與可視取景預覽範圍控制器
 *
 * 功能特色：
 * 1. 可開關式「預覽取景框」，支援 16:9 / 9:16 / 1:1 / 全畫面 四種比例
 * 2. 一鍵高畫質截圖拍照（自動依取景框精準裁切並下載 PNG）
 * 3. 一鍵錄影（依取景框即時裁切 3D 畫面並同步混入骨牌倒塌音效，停止即下載 WebM）
 */

const ASPECT_RATIOS = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  'full': null
};

export class CaptureManager {
  constructor({ sceneManager, soundManager, onToast, onRecordStateChange }) {
    this.sceneManager = sceneManager;
    this.soundManager = soundManager;
    this.onToast = onToast;
    this.onRecordStateChange = onRecordStateChange;

    this.frameVisible = false;
    this.aspectKey = '16:9';
    this.showWatermark = true;

    this.isRecording = false;
    this.recorder = null;
    this.recordedChunks = [];
    this.recordTimer = null;
    this.recordStartTime = 0;
    this.captureCanvas = document.createElement('canvas');
    this.captureCtx = this.captureCanvas.getContext('2d');
    this.drawLoopId = null;

    this._cacheElements();
    this._bindResize();
  }

  _cacheElements() {
    this.overlay = document.getElementById('capture-frame-overlay');
    this.frameBox = document.getElementById('capture-frame-box');
    this.frameLabel = document.getElementById('capture-frame-label');
    this.watermarkPreview = document.getElementById('capture-watermark-preview');
    this.ratioBtns = document.querySelectorAll('[data-capture-ratio]');
  }

  /**
   * 設定是否於拍出的照片與錄製的影片上顯示 FB 粉專與版權浮水印
   */
  setShowWatermark(flag) {
    this.showWatermark = Boolean(flag);
    if (this.watermarkPreview) {
      this.watermarkPreview.classList.toggle('hidden', !this.showWatermark);
    }
  }

  _bindResize() {
    window.addEventListener('resize', () => {
      if (this.frameVisible) this._layoutFrameBox();
    });
  }

  /**
   * 顯示或隱藏取景預覽框
   */
  toggleFrame(forceState = null) {
    this.frameVisible = forceState === null ? !this.frameVisible : Boolean(forceState);
    if (this.overlay) {
      this.overlay.classList.toggle('hidden', !this.frameVisible);
    }
    if (this.frameVisible) {
      this._layoutFrameBox();
    }
    return this.frameVisible;
  }

  setAspectRatio(ratioKey) {
    if (!(ratioKey in ASPECT_RATIOS)) return;
    this.aspectKey = ratioKey;
    this.ratioBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.captureRatio === ratioKey);
    });
    if (this.frameLabel) {
      this.frameLabel.textContent = ratioKey === 'full' ? '全畫面取景' : `${ratioKey} 預覽範圍`;
    }
    if (this.frameVisible) {
      this._layoutFrameBox();
    }
  }

  /**
   * 計算目前視窗下取景框的實際 CSS 像素座標
   */
  _computeFrameRect() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ratio = ASPECT_RATIOS[this.aspectKey];

    if (!ratio) {
      return { left: 0, top: 0, width: vw, height: vh };
    }

    // 留出頂部與底部工具列的安全空間，方便預覽
    const safeTop = vw <= 768 ? 116 : 96;
    const safeBottom = vw <= 768 ? 82 : 84;
    const safeSide = vw <= 768 ? 16 : 36;
    const maxW = Math.max(120, vw - safeSide * 2);
    const maxH = Math.max(120, vh - safeTop - safeBottom);

    let width = maxW;
    let height = width / ratio;
    if (height > maxH) {
      height = maxH;
      width = height * ratio;
    }

    const left = Math.round((vw - width) * 0.5);
    const top = Math.round(safeTop + (maxH - height) * 0.5);
    return {
      left,
      top,
      width: Math.round(width),
      height: Math.round(height)
    };
  }

  _layoutFrameBox() {
    if (!this.frameBox) return;
    const r = this._computeFrameRect();
    this.frameBox.style.left = `${r.left}px`;
    this.frameBox.style.top = `${r.top}px`;
    this.frameBox.style.width = `${r.width}px`;
    this.frameBox.style.height = `${r.height}px`;
  }

  /**
   * 將 WebGL 畫布依目前取景比例裁切並繪製到離屏擷取畫布
   */
  _blitToCaptureCanvas() {
    const srcCanvas = this.sceneManager.renderer.domElement;
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const scaleX = srcW / vw;
    const scaleY = srcH / vh;

    const rect = this._computeFrameRect();
    const sx = Math.max(0, Math.round(rect.left * scaleX));
    const sy = Math.max(0, Math.round(rect.top * scaleY));
    const sw = Math.max(1, Math.min(srcW - sx, Math.round(rect.width * scaleX)));
    const sh = Math.max(1, Math.min(srcH - sy, Math.round(rect.height * scaleY)));

    // 限制輸出解析度確保偶數寬高且錄影穩定流暢
    const targetW = sw % 2 === 0 ? sw : sw - 1;
    const targetH = sh % 2 === 0 ? sh : sh - 1;
    if (this.captureCanvas.width !== targetW || this.captureCanvas.height !== targetH) {
      this.captureCanvas.width = Math.max(2, targetW);
      this.captureCanvas.height = Math.max(2, targetH);
    }

    this.captureCtx.drawImage(
      srcCanvas,
      sx,
      sy,
      sw,
      sh,
      0,
      0,
      this.captureCanvas.width,
      this.captureCanvas.height
    );

    if (this.showWatermark) {
      this._drawWatermark(this.captureCtx, this.captureCanvas.width, this.captureCanvas.height);
    }
  }

  /**
   * 於輸出照片或影片底部中央繪製高清晰度向量浮水印（FB 圖示＋快樂鯉魚秋老虎＋Copyright）
   */
  _drawWatermark(ctx, cw, ch) {
    const base = Math.min(cw, ch);
    const scale = Math.max(0.65, Math.min(1.6, base / 720));

    const fbFontPx = Math.round(18 * scale);
    const copyFontPx = Math.round(14 * scale);
    const iconRadius = Math.round(10 * scale);
    const padX = Math.round(18 * scale);
    const padY = Math.round(9 * scale);
    const gapRow = Math.round(5 * scale);
    const iconGap = Math.round(7 * scale);
    const bottomMargin = Math.round(18 * scale);

    ctx.save();
    ctx.textBaseline = 'middle';

    const fbText = '快樂鯉魚秋老虎';
    const copyText = 'Copyright © Liyuchiutiger Gongminshen';

    ctx.font = `700 ${fbFontPx}px "Noto Sans TC", sans-serif`;
    const fbTextW = ctx.measureText(fbText).width;
    const fbRowW = iconRadius * 2 + iconGap + fbTextW;

    ctx.font = `500 ${copyFontPx}px "Outfit", "Noto Sans TC", sans-serif`;
    const copyTextW = ctx.measureText(copyText).width;

    const boxW = Math.max(fbRowW, copyTextW) + padX * 2;
    const boxH = padY * 2 + Math.max(iconRadius * 2, fbFontPx) + gapRow + copyFontPx;
    const boxX = (cw - boxW) * 0.5;
    const boxY = ch - boxH - bottomMargin;
    const radius = Math.round(12 * scale);

    // 柔和半透明圓角襯底膠囊（確保亮暗舞臺皆清晰易讀）
    ctx.fillStyle = 'rgba(7, 11, 20, 0.58)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = Math.max(1, scale);
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, radius);
    ctx.fill();
    ctx.stroke();

    // 第一列：Facebook 藍色圓形 f 圖示 + 快樂鯉魚秋老虎
    const row1CenterY = boxY + padY + Math.max(iconRadius * 2, fbFontPx) * 0.5;
    const row1StartX = (cw - fbRowW) * 0.5;
    const iconCx = row1StartX + iconRadius;

    ctx.fillStyle = '#1877f2';
    ctx.beginPath();
    ctx.arc(iconCx, row1CenterY, iconRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(iconRadius * 1.48)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('f', iconCx + Math.round(0.6 * scale), row1CenterY + Math.round(1.6 * scale));

    ctx.textAlign = 'left';
    ctx.font = `700 ${fbFontPx}px "Noto Sans TC", sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(fbText, row1StartX + iconRadius * 2 + iconGap, row1CenterY + Math.round(0.5 * scale));

    // 第二列：Copyright © Liyuchiutiger Gongminshen
    const row2CenterY = boxY + padY + Math.max(iconRadius * 2, fbFontPx) + gapRow + copyFontPx * 0.5;
    ctx.textAlign = 'center';
    ctx.font = `500 ${copyFontPx}px "Outfit", "Noto Sans TC", sans-serif`;
    ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
    ctx.fillText(copyText, cw * 0.5, row2CenterY);

    ctx.restore();
  }

  _timestampName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `DominoShen_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /**
   * 立即拍攝目前取景範圍的高畫質 PNG 照片
   */
  takePhoto() {
    try {
      // 同步強制渲染當幀，確保 preserveDrawingBuffer:false 下絕不會截到黑畫面
      this.sceneManager.renderNow();
      this._blitToCaptureCanvas();

      this.captureCanvas.toBlob((blob) => {
        if (!blob) {
          this.onToast?.('fa-solid fa-circle-exclamation', '拍照失敗，請再試一次');
          return;
        }
        const filename = `${this._timestampName()}.png`;
        this._downloadBlob(blob, filename);
        this.onToast?.('fa-solid fa-camera', `已拍下高畫質照片：${filename}`);
      }, 'image/png');
    } catch (err) {
      console.error('拍照失敗：', err);
      this.onToast?.('fa-solid fa-circle-exclamation', '瀏覽器不支援此截圖操作');
    }
  }

  /**
   * 切換開始／停止錄影（含骨牌倒塌音軌）
   */
  toggleRecording() {
    if (this.isRecording) {
      this.stopRecording();
    } else {
      this.startRecording();
    }
  }

  startRecording() {
    if (this.isRecording) return;
    if (typeof MediaRecorder === 'undefined') {
      this.onToast?.('fa-solid fa-circle-exclamation', '目前瀏覽器不支援內建錄影功能');
      return;
    }

    // 開始錄影時若未顯示預覽範圍，保留使用者決定，僅在背景精準擷取設定比例
    this.sceneManager.renderNow();
    this._blitToCaptureCanvas();

    const videoStream = this.captureCanvas.captureStream(30);
    const combinedTracks = [...videoStream.getVideoTracks()];

    // 同步將骨牌擬真倒塌立體聲混入錄影檔
    const audioStream = this.soundManager?.getAudioStream?.();
    if (audioStream) {
      audioStream.getAudioTracks().forEach((track) => combinedTracks.push(track));
    }

    const combinedStream = new MediaStream(combinedTracks);

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm'
    ];
    let selectedMime = '';
    for (const mime of mimeCandidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        selectedMime = mime;
        break;
      }
    }

    try {
      this.recorder = selectedMime
        ? new MediaRecorder(combinedStream, { mimeType: selectedMime, videoBitsPerSecond: 4500000 })
        : new MediaRecorder(combinedStream);
    } catch (err) {
      console.error('建立錄影器失敗：', err);
      this.onToast?.('fa-solid fa-circle-exclamation', '無法啟動錄影，請確認瀏覽器權限');
      return;
    }

    this.recordedChunks = [];
    this.recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        this.recordedChunks.push(evt.data);
      }
    };
    this.recorder.onstop = () => {
      const blob = new Blob(this.recordedChunks, { type: selectedMime || 'video/webm' });
      const filename = `${this._timestampName()}.webm`;
      this._downloadBlob(blob, filename);
      this.onToast?.('fa-solid fa-clapperboard', `錄影已完成並下載：${filename}`);
      this.recordedChunks = [];
    };

    this.recorder.start(200);
    this.isRecording = true;
    this.recordStartTime = performance.now();

    // 同步更新錄影用離屏畫布
    const pumpFrame = () => {
      if (!this.isRecording) return;
      this._blitToCaptureCanvas();
      this.drawLoopId = requestAnimationFrame(pumpFrame);
    };
    pumpFrame();

    // 更新秒數 UI
    this.onRecordStateChange?.(true, '00:00');
    this.recordTimer = setInterval(() => {
      const sec = Math.floor((performance.now() - this.recordStartTime) / 1000);
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      this.onRecordStateChange?.(true, `${mm}:${ss}`);
    }, 500);

    this.onToast?.('fa-solid fa-circle-dot', '已開始錄影（含骨牌倒塌音效），再按一次停止並下載');
  }

  stopRecording() {
    if (!this.isRecording) return;
    this.isRecording = false;

    if (this.drawLoopId) {
      cancelAnimationFrame(this.drawLoopId);
      this.drawLoopId = null;
    }
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = null;
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
    this.onRecordStateChange?.(false, '00:00');
  }
}
