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
    this.showFbWatermark = true;
    this.showCopyWatermark = true;

    this.isRecording = false;
    this.isCountingDown = false;
    this.recorder = null;
    this.recordedChunks = [];
    this.recordTimer = null;
    this.recordStartTime = 0;
    this.captureCanvas = document.createElement('canvas');
    this.captureCtx = this.captureCanvas.getContext('2d');
    this.drawLoopId = null;
    this.pendingModalConfirm = null;
    this.previewObjectUrl = null;

    this._cacheElements();
    this._bindModalEvents();
    this._bindResize();
  }

  _cacheElements() {
    this.overlay = document.getElementById('capture-frame-overlay');
    this.frameBox = document.getElementById('capture-frame-box');
    this.frameLabel = document.getElementById('capture-frame-label');
    this.watermarkPreview = document.getElementById('capture-watermark-preview');
    this.wmFbPreview = document.getElementById('wm-fb-preview');
    this.wmCopyPreview = document.getElementById('wm-copy-preview');
    this.ratioBtns = document.querySelectorAll('[data-capture-ratio]');

    // 確認彈窗與倒數元件
    this.modal = document.getElementById('capture-modal');
    this.modalIcon = document.getElementById('capture-modal-icon');
    this.modalTitleText = document.getElementById('capture-modal-title-text');
    this.modalPhoto = document.getElementById('modal-photo-preview');
    this.modalVideo = document.getElementById('modal-video-preview');
    this.modalInfo = document.getElementById('modal-info-box');
    this.modalAdjustControls = document.getElementById('modal-adjust-controls');
    this.modalRatioBtns = document.querySelectorAll('[data-modal-ratio]');
    this.modalChkWmFb = document.getElementById('modal-chk-wm-fb');
    this.modalChkWmCopy = document.getElementById('modal-chk-wm-copy');
    this.modalSoundRow = document.getElementById('modal-sound-row');
    this.modalChkSound = document.getElementById('modal-chk-sound');
    this.modalCountdownRow = document.getElementById('modal-countdown-row');
    this.chkRecordCountdown = document.getElementById('chk-record-countdown');

    this.panelChkWmFb = document.getElementById('chk-wm-fb');
    this.panelChkWmCopy = document.getElementById('chk-wm-copy');
    this.btnToggleFrame = document.getElementById('btn-toggle-frame');

    // 不遮擋 3D 畫面的浮動取景範圍調整列
    this.dock = document.getElementById('capture-dock');
    this.dockTitle = document.getElementById('capture-dock-title');
    this.dockRatioBtns = document.querySelectorAll('[data-dock-ratio]');
    this.dockChkWmFb = document.getElementById('dock-chk-wm-fb');
    this.dockChkWmCopy = document.getElementById('dock-chk-wm-copy');
    this.dockCountdownWrap = document.getElementById('dock-countdown-wrap');
    this.dockChkCountdown = document.getElementById('dock-chk-countdown');
    this.btnDockCancel = document.getElementById('btn-dock-cancel');
    this.btnDockConfirm = document.getElementById('btn-dock-confirm');
    this.btnDockConfirmIcon = document.getElementById('btn-dock-confirm-icon');
    this.btnDockConfirmText = document.getElementById('btn-dock-confirm-text');

    this.dockMode = null; // 'photo' | 'record'
    this.activeModalMode = null; // 'photo' | 'record-setup' | 'video-done'
    this.latestPhotoBlob = null;
    this.btnModalClose = document.getElementById('btn-modal-close');
    this.btnModalCancel = document.getElementById('btn-modal-cancel');
    this.btnModalCancelText = document.getElementById('btn-modal-cancel-text');
    this.btnModalConfirm = document.getElementById('btn-modal-confirm');
    this.btnModalConfirmIcon = document.getElementById('btn-modal-confirm-icon');
    this.btnModalConfirmText = document.getElementById('btn-modal-confirm-text');
    this.countdownOverlay = document.getElementById('countdown-overlay');
    this.countdownNumber = document.getElementById('countdown-number');
  }

  _bindModalEvents() {
    this.btnModalClose?.addEventListener('click', () => this.closeModal());
    this.btnModalCancel?.addEventListener('click', () => this.closeModal());
    this.btnModalConfirm?.addEventListener('click', () => {
      const fn = this.pendingModalConfirm;
      this.closeModal();
      if (fn) fn();
    });
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.closeModal();
    });

    // 彈窗內直接切換比例並即時重繪預覽
    this.modalRatioBtns?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setAspectRatio(btn.dataset.modalRatio);
        this._refreshModalPreview();
      });
    });

    // 彈窗內直接切換 FB／版權浮水印並同步左側面板
    this.modalChkWmFb?.addEventListener('change', (e) => {
      this.setShowFbWatermark(e.target.checked);
      if (this.panelChkWmFb) this.panelChkWmFb.checked = e.target.checked;
      this._refreshModalPreview();
    });
    this.modalChkWmCopy?.addEventListener('change', (e) => {
      this.setShowCopyWatermark(e.target.checked);
      if (this.panelChkWmCopy) this.panelChkWmCopy.checked = e.target.checked;
      this._refreshModalPreview();
    });
    this.modalChkSound?.addEventListener('change', (e) => {
      this.soundManager?.setEnabled(e.target.checked);
      const topSoundBtn = document.getElementById('btn-sound-toggle');
      if (topSoundBtn) {
        topSoundBtn.classList.toggle('active', e.target.checked);
        const icon = topSoundBtn.querySelector('i');
        if (icon) icon.className = e.target.checked ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
      }
      this._refreshModalPreview();
    });

    // 浮動取景範圍預覽調整列事件
    this.dockRatioBtns?.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setAspectRatio(btn.dataset.dockRatio);
      });
    });
    this.dockChkWmFb?.addEventListener('change', (e) => {
      this.setShowFbWatermark(e.target.checked);
      if (this.panelChkWmFb) this.panelChkWmFb.checked = e.target.checked;
    });
    this.dockChkWmCopy?.addEventListener('change', (e) => {
      this.setShowCopyWatermark(e.target.checked);
      if (this.panelChkWmCopy) this.panelChkWmCopy.checked = e.target.checked;
    });
    this.btnDockCancel?.addEventListener('click', () => this.closeDock(true));
    this.btnDockConfirm?.addEventListener('click', () => this._confirmFromDock());
  }

  _syncDockControls() {
    this.dockRatioBtns?.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dockRatio === this.aspectKey);
    });
    if (this.dockChkWmFb) this.dockChkWmFb.checked = this.showFbWatermark;
    if (this.dockChkWmCopy) this.dockChkWmCopy.checked = this.showCopyWatermark;
  }

  openDock(mode) {
    this.dockMode = mode;
    this._syncDockControls();
    this.toggleFrame(true);
    document.body.classList.add('capture-preview-active');
    this._layoutFrameBox();
    if (this.btnToggleFrame) {
      this.btnToggleFrame.classList.add('active');
      const label = this.btnToggleFrame.querySelector('span');
      if (label) label.textContent = '隱藏框線';
    }

    if (mode === 'photo') {
      this.dockTitle.innerHTML = '<i class="fa-solid fa-camera"></i><span>拍照範圍預覽</span>';
      this.dockCountdownWrap?.classList.add('hidden');
      this.btnDockConfirmIcon.className = 'fa-solid fa-camera';
      this.btnDockConfirmText.textContent = '拍下照片';
      this.onToast?.('fa-solid fa-crop-simple', '已開啟拍照範圍預覽！可自由轉動鏡頭與調整比例');
    } else {
      this.dockTitle.innerHTML = '<i class="fa-solid fa-circle-dot"></i><span>錄影範圍預覽</span>';
      this.dockCountdownWrap?.classList.remove('hidden');
      this.btnDockConfirmIcon.className = 'fa-solid fa-circle-dot';
      this.btnDockConfirmText.textContent = '開始錄影';
      this.onToast?.('fa-solid fa-crop-simple', '已開啟錄影範圍預覽！可自由轉動鏡頭對好構圖');
    }

    this.dock?.classList.remove('hidden');
  }

  closeDock(hideFrame = false) {
    this.dockMode = null;
    this.dock?.classList.add('hidden');
    document.body.classList.remove('capture-preview-active');
    if (hideFrame) {
      this.toggleFrame(false);
      if (this.btnToggleFrame) {
        this.btnToggleFrame.classList.remove('active');
        const label = this.btnToggleFrame.querySelector('span');
        if (label) label.textContent = '顯示框線';
      }
    }
  }

  _confirmFromDock() {
    const mode = this.dockMode;
    this.closeDock(false);
    if (mode === 'photo') {
      this._captureAndDownloadPhoto();
    } else if (mode === 'record') {
      const useCountdown = Boolean(this.dockChkCountdown?.checked);
      if (useCountdown) {
        this._runCountdownThenRecord();
      } else {
        this.startRecording();
      }
    }
  }

  _captureAndDownloadPhoto() {
    try {
      this.sceneManager.renderNow();
      this._blitToCaptureCanvas();
      this.captureCanvas.toBlob((blob) => {
        if (!blob) {
          this.onToast?.('fa-solid fa-circle-exclamation', '拍照失敗，請再試一次');
          return;
        }
        const filename = `${this._timestampName()}.png`;
        this._downloadBlob(blob, filename);
        this.onToast?.('fa-solid fa-camera', `已拍下照片並下載：${filename}`);
      }, 'image/png');
    } catch (err) {
      console.error('拍照失敗：', err);
      this.onToast?.('fa-solid fa-circle-exclamation', '瀏覽器不支援此截圖操作');
    }
  }

  _syncModalAdjustControls() {
    this.modalRatioBtns?.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.modalRatio === this.aspectKey);
    });
    if (this.modalChkWmFb) this.modalChkWmFb.checked = this.showFbWatermark;
    if (this.modalChkWmCopy) this.modalChkWmCopy.checked = this.showCopyWatermark;
    if (this.modalChkSound) this.modalChkSound.checked = Boolean(this.soundManager?.enabled);
  }

  _refreshModalPreview() {
    if (this.activeModalMode === 'photo') {
      this._renderPhotoModalPreview();
    } else if (this.activeModalMode === 'record-setup') {
      this._renderRecordSetupInfo();
    }
  }

  closeModal() {
    this.pendingModalConfirm = null;
    if (this.modalVideo) {
      this.modalVideo.pause();
      this.modalVideo.src = '';
    }
    if (this.previewObjectUrl) {
      URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = null;
    }
    this.modal?.classList.add('hidden');
  }

  /**
   * 獨立控制照片／影片是否顯示 FB 粉專浮水印
   */
  setShowFbWatermark(flag) {
    this.showFbWatermark = Boolean(flag);
    this._syncWatermarkPreview();
  }

  /**
   * 獨立控制照片／影片是否顯示版權宣告浮水印
   */
  setShowCopyWatermark(flag) {
    this.showCopyWatermark = Boolean(flag);
    this._syncWatermarkPreview();
  }

  _syncWatermarkPreview() {
    if (this.wmFbPreview) {
      this.wmFbPreview.classList.toggle('hidden', !this.showFbWatermark);
    }
    if (this.wmCopyPreview) {
      this.wmCopyPreview.classList.toggle('hidden', !this.showCopyWatermark);
    }
    if (this.watermarkPreview) {
      this.watermarkPreview.classList.toggle(
        'hidden',
        !this.showFbWatermark && !this.showCopyWatermark
      );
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
    this.modalRatioBtns?.forEach((b) => {
      b.classList.toggle('active', b.dataset.modalRatio === ratioKey);
    });
    this.dockRatioBtns?.forEach((b) => {
      b.classList.toggle('active', b.dataset.dockRatio === ratioKey);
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

    // 留出頂部與底部工具列的安全空間（若浮動拍攝調整列開啟，則多預留高度避免遮擋取景框與浮水印）
    const safeTop = vw <= 768 ? 116 : 92;
    const dockExtra = this.dockMode ? (vw <= 768 ? 128 : 96) : 0;
    const safeBottom = (vw <= 768 ? 80 : 82) + dockExtra;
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

    if (this.showFbWatermark || this.showCopyWatermark) {
      this._drawWatermark(this.captureCtx, this.captureCanvas.width, this.captureCanvas.height);
    }
  }

  /**
   * 於輸出照片或影片底部中央繪製無黑框高清晰度浮水印（FB 粉專與版權可各自獨立顯示）
   */
  _drawWatermark(ctx, cw, ch) {
    const isLightTheme = document.body.dataset.theme === 'studio';
    const base = Math.min(cw, ch);
    const scale = Math.max(0.68, Math.min(1.65, base / 720));

    const fbFontPx = Math.round(19 * scale);
    const copyFontPx = Math.round(15 * scale);
    const iconRadius = Math.round(10.5 * scale);
    const gapRow = Math.round(6 * scale);
    const iconGap = Math.round(8 * scale);
    const bottomMargin = Math.round(20 * scale);

    ctx.save();
    ctx.textBaseline = 'middle';

    // 無黑框設計：改以柔和文字陰影確保任何舞臺背景皆清晰俐落
    ctx.shadowColor = isLightTheme ? 'rgba(255, 255, 255, 0.92)' : 'rgba(0, 0, 0, 0.78)';
    ctx.shadowBlur = Math.round(6 * scale);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.round(2 * scale);

    let currentBottomY = ch - bottomMargin;

    // 第二列：Copyright © Liyuchiutiger Gongminshen（獨立開關）
    if (this.showCopyWatermark) {
      const copyCenterY = currentBottomY - copyFontPx * 0.5;
      ctx.textAlign = 'center';
      ctx.font = `600 ${copyFontPx}px "Outfit", "Noto Sans TC", sans-serif`;
      ctx.fillStyle = isLightTheme ? '#0f172a' : 'rgba(255, 255, 255, 0.95)';
      ctx.fillText('Copyright © Liyuchiutiger Gongminshen', cw * 0.5, copyCenterY);
      currentBottomY -= copyFontPx + gapRow;
    }

    // 第一列：Facebook 藍色圓形 f 圖示 + 快樂鯉魚秋老虎（獨立開關）
    if (this.showFbWatermark) {
      const fbText = '快樂鯉魚秋老虎';
      const rowH = Math.max(iconRadius * 2, fbFontPx);
      const fbCenterY = currentBottomY - rowH * 0.5;

      ctx.font = `700 ${fbFontPx}px "Noto Sans TC", sans-serif`;
      const fbTextW = ctx.measureText(fbText).width;
      const fbRowW = iconRadius * 2 + iconGap + fbTextW;
      const startX = (cw - fbRowW) * 0.5;
      const iconCx = startX + iconRadius;

      // 繪製 FB 圓形藍底
      ctx.fillStyle = '#1877f2';
      ctx.beginPath();
      ctx.arc(iconCx, fbCenterY, iconRadius, 0, Math.PI * 2);
      ctx.fill();

      // 白色 f 字標（關閉陰影保持圖標銳利）
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.round(iconRadius * 1.48)}px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('f', iconCx + Math.round(0.6 * scale), fbCenterY + Math.round(1.6 * scale));
      ctx.restore();

      ctx.textAlign = 'left';
      ctx.font = `700 ${fbFontPx}px "Noto Sans TC", sans-serif`;
      ctx.fillStyle = isLightTheme ? '#0f172a' : '#ffffff';
      ctx.fillText(fbText, startX + iconRadius * 2 + iconGap, fbCenterY + Math.round(0.5 * scale));
    }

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

  _renderPhotoModalPreview() {
    this.sceneManager.renderNow();
    this._blitToCaptureCanvas();

    this.captureCanvas.toBlob((blob) => {
      if (!blob) return;
      this.latestPhotoBlob = blob;
      if (this.previewObjectUrl) URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = URL.createObjectURL(blob);
      this.modalPhoto.src = this.previewObjectUrl;
      if (this.activeModalMode === 'photo') {
        this.modalInfo.innerHTML =
          `調整上方比例或浮水印即可<strong>即時預覽效果</strong>。<br/><strong>比例：</strong>${this.aspectKey === 'full' ? '全畫面' : this.aspectKey}　<strong>尺寸：</strong>${this.captureCanvas.width} × ${this.captureCanvas.height}`;
      }
    }, 'image/png');
  }

  _renderRecordSetupInfo() {
    const ratioLabel = this.aspectKey === 'full' ? '全畫面' : this.aspectKey;
    const soundLabel = this.soundManager?.enabled ? '開啟（收錄骨牌倒塌音效）' : '靜音';
    this.modalInfo.innerHTML =
      `請先確認預覽範圍與設定，確認後即可開始錄影：<br/>` +
      `<strong>錄影範圍：</strong>${ratioLabel}　<strong>音效：</strong>${soundLabel}`;
  }

  /**
   * 按下「拍照」時直接跳出 3D 取景範圍預覽框＋浮動調整列，不擋畫面方便旋轉鏡頭構圖
   */
  requestPhoto() {
    this.openDock('photo');
  }

  /**
   * 切換錄影：未錄影時先跳出 3D 錄影範圍預覽框＋浮動調整列；錄影中則直接停止並跳出試看下載視窗
   */
  toggleRecording() {
    if (this.isCountingDown) return;
    if (this.isRecording) {
      this.stopRecording();
    } else {
      this.requestStartRecording();
    }
  }

  requestStartRecording() {
    if (typeof MediaRecorder === 'undefined') {
      this.onToast?.('fa-solid fa-circle-exclamation', '目前瀏覽器不支援內建錄影功能');
      return;
    }
    this.openDock('record');
  }

  _runCountdownThenRecord() {
    this.isCountingDown = true;
    let num = 3;
    this.countdownOverlay.classList.remove('hidden');

    const tick = () => {
      this.countdownNumber.textContent = String(num);
      // 重新觸發彈跳動畫
      this.countdownNumber.style.animation = 'none';
      void this.countdownNumber.offsetWidth;
      this.countdownNumber.style.animation = '';

      if (num <= 1) {
        setTimeout(() => {
          this.countdownOverlay.classList.add('hidden');
          this.isCountingDown = false;
          this.startRecording();
        }, 780);
      } else {
        num--;
        setTimeout(tick, 850);
      }
    };
    tick();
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
      this.recordedChunks = [];

      // 錄影結束後先提供試看預覽並詢問是否下載
      if (this.previewObjectUrl) URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = URL.createObjectURL(blob);

      this.activeModalMode = 'video-done';
      this.modalIcon.className = 'fa-solid fa-clapperboard';
      this.modalTitleText.textContent = '錄影完成！是否下載影片？';
      this.modalPhoto.classList.add('hidden');
      this.modalAdjustControls?.classList.add('hidden');
      this.modalCountdownRow.classList.add('hidden');
      this.modalVideo.src = this.previewObjectUrl;
      this.modalVideo.classList.remove('hidden');
      const mb = (blob.size / (1024 * 1024)).toFixed(2);
      this.modalInfo.innerHTML =
        `您可以先在上方試看剛錄好的骨牌影片。<br/><strong>檔案大小：</strong>約 ${mb} MB`;
      this.btnModalCancelText.textContent = '捨棄';
      this.btnModalConfirmIcon.className = 'fa-solid fa-download';
      this.btnModalConfirmText.textContent = '下載影片';

      this.pendingModalConfirm = () => {
        this._downloadBlob(blob, filename);
        this.onToast?.('fa-solid fa-clapperboard', `已下載影片：${filename}`);
      };
      this.modal.classList.remove('hidden');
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
