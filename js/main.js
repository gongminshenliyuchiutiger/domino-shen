/**
 * Domino Shen — 主應用程式進入點與全域狀態協調器
 */

import { SoundManager } from './engine/SoundManager.js';
import { PhysicsWorld } from './engine/PhysicsWorld.js';
import { SceneManager } from './engine/SceneManager.js';
import { buildPreset } from './builders/PresetsBuilder.js';
import { renderPixelPreview, buildDominoesFromImage } from './builders/ImageToDomino.js';
import { DrawController } from './builders/DrawController.js';
import { MascotDragger } from './ui/MascotDragger.js';
import { CaptureManager } from './ui/CaptureManager.js';

const THEME_LABELS = {
  neon: '霓虹深空舞臺',
  studio: '極簡白棚舞臺',
  wood: '質感木桌舞臺'
};

class DominoApp {
  constructor() {
    this.soundManager = new SoundManager();
    this.physicsWorld = new PhysicsWorld(this.soundManager);
    this.sceneManager = null;
    this.drawController = null;

    // 當前「站立藍圖」與觸發配置（供復原站立與歷史記錄使用）
    this.currentBlueprint = [];
    this.currentStarters = [0];
    this.currentWaveSchedule = [];
    this.preferTopDown = false;

    // Undo / Redo 堆疊
    this.history = [];
    this.historyIndex = -1;
    this.maxHistory = 35;

    // 圖片上傳暫存狀態
    this.uploadedImage = null;
    this.imageOptions = {
      cols: 28,
      layout: 'wave',
      fillBackground: true,
      skipWhite: false,
      vividColor: true
    };

    this.lastFrameTime = performance.now();
    this.lastStatsUpdate = 0;

    this._cacheElements();
    this._initMascot();
    this._initResponsivePanelState();
  }

  _cacheElements() {
    this.el = {
      canvasContainer: document.getElementById('canvas-container'),
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingStatus: document.getElementById('loading-status'),

      // 頂部控制按鈕
      btnTogglePanel: document.getElementById('btn-toggle-panel'),
      btnToppleStart: document.getElementById('btn-topple-start'),
      btnResetStand: document.getElementById('btn-reset-stand'),
      btnUndoTop: document.getElementById('btn-undo-top'),
      btnRedoTop: document.getElementById('btn-redo-top'),
      speedBtns: document.querySelectorAll('.speed-btn'),
      btnPhotoTop: document.getElementById('btn-photo-top'),
      btnRecordTop: document.getElementById('btn-record-top'),
      btnCameraFollow: document.getElementById('btn-camera-follow'),
      btnCameraTop: document.getElementById('btn-camera-top'),
      btnCameraReset: document.getElementById('btn-camera-reset'),
      btnSoundToggle: document.getElementById('btn-sound-toggle'),
      btnThemeCycle: document.getElementById('btn-theme-cycle'),

      // 拍攝與錄影面板控制
      btnToggleFrame: document.getElementById('btn-toggle-frame'),
      ratioBtns: document.querySelectorAll('[data-capture-ratio]'),
      btnPhotoPanel: document.getElementById('btn-photo-panel'),
      btnRecordPanel: document.getElementById('btn-record-panel'),
      recordPanelLabel: document.getElementById('record-panel-label'),
      chkWmFb: document.getElementById('chk-wm-fb'),
      chkWmCopy: document.getElementById('chk-wm-copy'),

      // 控制面板與頁籤
      controlPanel: document.getElementById('control-panel'),
      panelDragHandle: document.getElementById('panel-drag-handle'),
      modeTabs: document.querySelectorAll('.mode-tab'),
      tabContents: document.querySelectorAll('.tab-content'),

      // 範例與互動工具
      presetCards: document.querySelectorAll('.preset-card'),
      toolChips: document.querySelectorAll('.tool-chip'),
      pillBtns: document.querySelectorAll('.pill-btn'),

      // 自行排陣設定
      chkRainbowBrush: document.getElementById('chk-rainbow-brush'),
      swatches: document.querySelectorAll('.swatch[data-color]'),
      inputCustomColor: document.getElementById('input-custom-color'),
      rangeAngle: document.getElementById('range-angle'),
      valAngle: document.getElementById('val-angle'),
      rangeSpacing: document.getElementById('range-spacing'),
      valSpacing: document.getElementById('val-spacing'),
      btnUndo: document.getElementById('btn-undo'),
      btnRedo: document.getElementById('btn-redo'),
      btnClearAll: document.getElementById('btn-clear-all'),

      // 圖像轉陣設定
      imageDropzone: document.getElementById('image-dropzone'),
      inputImageFile: document.getElementById('input-image-file'),
      dropzonePlaceholder: document.getElementById('dropzone-placeholder'),
      dropzonePreview: document.getElementById('dropzone-preview'),
      imagePreviewCanvas: document.getElementById('image-preview-canvas'),
      previewFilename: document.getElementById('preview-filename'),
      previewCountBadge: document.getElementById('preview-count-badge'),
      btnReupload: document.getElementById('btn-reupload'),
      rangeImgCols: document.getElementById('range-img-cols'),
      valImgCols: document.getElementById('val-img-cols'),
      imgColChips: document.querySelectorAll('[data-img-cols]'),
      imgLayoutChips: document.querySelectorAll('[data-img-layout]'),
      chkFillBg: document.getElementById('chk-fill-bg'),
      chkSkipWhite: document.getElementById('chk-skip-white'),
      chkVividColor: document.getElementById('chk-vivid-color'),
      btnGenerateImage: document.getElementById('btn-generate-image'),

      // 統計 HUD 與吐司
      statTotal: document.getElementById('stat-total'),
      statFallen: document.getElementById('stat-fallen'),
      statProgressBar: document.getElementById('stat-progress-bar'),
      toastContainer: document.getElementById('toast-container'),

      // 吉祥物
      mascotWidget: document.getElementById('mascot-widget'),
      mascotImg: document.getElementById('mascot-img')
    };
  }

  _initMascot() {
    this.mascotDragger = new MascotDragger(this.el.mascotWidget, this.el.mascotImg);
  }

  _initResponsivePanelState() {
    // 行動裝置預設先收合底部抽屜，讓 3D 舞臺一眼完整呈現
    if (window.innerWidth <= 768) {
      this.el.controlPanel.classList.add('collapsed');
    }
  }

  async start() {
    try {
      this.el.loadingStatus.textContent = '正在建置 3D 攝影棚與燈光...';
      this.sceneManager = new SceneManager(this.el.canvasContainer);

      await this.physicsWorld.init((msg) => {
        this.el.loadingStatus.textContent = msg;
      });

      this.drawController = new DrawController({
        sceneManager: this.sceneManager,
        physicsWorld: this.physicsWorld,
        soundManager: this.soundManager,
        onLayoutMutated: () => this._captureLayoutFromPhysics(),
        onDominoCountChange: () => this._updateStatsHUD(true)
      });

      this.captureManager = new CaptureManager({
        sceneManager: this.sceneManager,
        soundManager: this.soundManager,
        onToast: (icon, msg) => this.showToast(icon, msg),
        onRecordStateChange: (recording, timeText) => this._updateRecordUI(recording, timeText)
      });

      this._bindUIEvents();
      this._bindKeyboardShortcuts();

      // 預設載入第一組彩虹直線範例
      this.loadPreset('rainbow-line', false);

      // 淡出載入遮罩並啟動主渲染迴圈
      this.el.loadingOverlay.classList.add('fade-out');
      this.lastFrameTime = performance.now();
      this._loop();
    } catch (err) {
      console.error('Domino Shen 初始化失敗：', err);
      this.el.loadingStatus.innerHTML =
        `<i class="fa-solid fa-triangle-exclamation"></i> 初始化失敗，請重新整理頁面（${err.message}）`;
    }
  }

  _bindUIEvents() {
    // 面板開合切換
    this.el.btnTogglePanel.addEventListener('click', () => {
      this.el.controlPanel.classList.toggle('collapsed');
    });
    this.el.panelDragHandle.addEventListener('click', () => {
      this.el.controlPanel.classList.add('collapsed');
    });

    // 三大模式頁籤切換
    this.el.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        this.el.modeTabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        this.el.tabContents.forEach((sec) => {
          sec.classList.toggle('active', sec.id === `tab-${target}`);
        });

        // 切至「自行排陣」分頁時，若目前為推倒或視角模式，貼心自動切換為手繪排牌
        if (target === 'build' && ['push', 'orbit'].includes(this.drawController.tool)) {
          this.setActiveTool('brush');
          this.showToast('fa-solid fa-paintbrush', '已切換為手繪排牌，在地面拖曳即可自動排骨牌');
        }
      });
    });

    // 頂部推倒、復原站立、快捷復原／重做與倍速
    this.el.btnToppleStart.addEventListener('click', () => this.toppleStart());
    this.el.btnResetStand.addEventListener('click', () => this.resetStand());
    this.el.btnUndoTop?.addEventListener('click', () => this.undo());
    this.el.btnRedoTop?.addEventListener('click', () => this.redo());

    // 拍照、錄影與預覽取景框控制（拍照與錄影皆會先確認，避免過於突然）
    this.el.btnPhotoTop?.addEventListener('click', () => this.captureManager.requestPhoto());
    this.el.btnPhotoPanel?.addEventListener('click', () => this.captureManager.requestPhoto());
    this.el.btnRecordTop?.addEventListener('click', () => this.captureManager.toggleRecording());
    this.el.btnRecordPanel?.addEventListener('click', () => this.captureManager.toggleRecording());
    this.el.btnToggleFrame?.addEventListener('click', () => {
      const visible = this.captureManager.toggleFrame();
      this.el.btnToggleFrame.classList.toggle('active', visible);
      const label = this.el.btnToggleFrame.querySelector('span');
      if (label) label.textContent = visible ? '隱藏框線' : '顯示框線';
      this.showToast(
        'fa-solid fa-crop-simple',
        visible ? '已顯示拍照／錄影預覽範圍（可直接拖曳旋轉鏡頭構圖）' : '已隱藏預覽範圍框線'
      );
    });
    this.el.ratioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const ratio = btn.dataset.captureRatio;
        this.captureManager.setAspectRatio(ratio);
        if (!this.captureManager.frameVisible) {
          this.captureManager.toggleFrame(true);
          this.el.btnToggleFrame?.classList.add('active');
          const label = this.el.btnToggleFrame?.querySelector('span');
          if (label) label.textContent = '隱藏框線';
        }
      });
    });

    // 照片／影片浮水印獨立切換：FB 粉專與版權宣告各自決定是否顯示
    this.el.chkWmFb?.addEventListener('change', (e) => {
      const show = e.target.checked;
      this.captureManager.setShowFbWatermark(show);
      this.showToast(
        show ? 'fa-brands fa-facebook' : 'fa-solid fa-eye-slash',
        show ? '照片與影片將顯示「快樂鯉魚秋老虎」' : '已隱藏照片與影片的 FB 粉專浮水印'
      );
    });
    this.el.chkWmCopy?.addEventListener('change', (e) => {
      const show = e.target.checked;
      this.captureManager.setShowCopyWatermark(show);
      this.showToast(
        show ? 'fa-solid fa-copyright' : 'fa-solid fa-eye-slash',
        show ? '照片與影片將顯示版權宣告' : '已隱藏照片與影片的版權宣告浮水印'
      );
    });

    this.el.speedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const speed = parseFloat(btn.dataset.speed) || 1;
        this.physicsWorld.setTimeScale(speed);
        this.el.speedBtns.forEach((b) => b.classList.toggle('active', b === btn));
        this.showToast('fa-solid fa-gauge-high', `物理速度已切換為 ${speed}x`);
      });
    });

    // 鏡頭追焦、高空俯視、視角重設
    this.el.btnCameraFollow.addEventListener('click', () => {
      this.sceneManager.followWavefront = !this.sceneManager.followWavefront;
      this.el.btnCameraFollow.classList.toggle('active', this.sceneManager.followWavefront);
      this.showToast(
        'fa-solid fa-video',
        this.sceneManager.followWavefront ? '已開啟鏡頭自動追焦倒塌波前' : '已關閉鏡頭自動追焦'
      );
    });

    this.el.btnCameraTop.addEventListener('click', () => {
      this.sceneManager.fitCameraToBlueprints(this.currentBlueprint, true);
      this.showToast('fa-solid fa-eye', '已切換至高空俯視角度');
    });

    this.el.btnCameraReset.addEventListener('click', () => {
      this.sceneManager.fitCameraToBlueprints(this.currentBlueprint, this.preferTopDown);
    });

    // 音效與舞臺主題切換
    this.el.btnSoundToggle.addEventListener('click', () => {
      const enabled = this.soundManager.toggle();
      this.el.btnSoundToggle.classList.toggle('active', enabled);
      const icon = this.el.btnSoundToggle.querySelector('i');
      icon.className = enabled ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
      this.showToast(
        enabled ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark',
        enabled ? '已開啟骨牌撞擊音效' : '已靜音'
      );
    });

    this.el.btnThemeCycle.addEventListener('click', () => {
      const nextTheme = this.sceneManager.cycleTheme();
      const soundLabel = this.soundManager.setMaterialByTheme(nextTheme);
      this.showToast('fa-solid fa-palette', `已切換為「${THEME_LABELS[nextTheme]}」｜${soundLabel}`);
    });

    // 6 組預設範例卡片
    this.el.presetCards.forEach((card) => {
      card.addEventListener('click', () => {
        const presetId = card.dataset.preset;
        this.el.presetCards.forEach((c) => c.classList.toggle('active', c === card));
        this.loadPreset(presetId, true);
        this.setActiveTool('push');
        if (window.innerWidth <= 768) {
          this.el.controlPanel.classList.add('collapsed');
        }
      });
    });

    // 所有工具晶片與行動端浮動快捷膠囊
    this.el.toolChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        this.setActiveTool(chip.dataset.tool);
      });
    });

    this.el.pillBtns.forEach((pill) => {
      pill.addEventListener('click', () => {
        this.setActiveTool(pill.dataset.quickTool);
      });
    });

    // 自行排陣顏色、彩虹模式、角度與間距
    this.el.chkRainbowBrush.addEventListener('change', (e) => {
      this.drawController.setRainbowMode(e.target.checked);
    });

    this.el.swatches.forEach((sw) => {
      sw.addEventListener('click', () => {
        this.el.swatches.forEach((s) => s.classList.remove('active'));
        sw.classList.add('active');
        this.el.chkRainbowBrush.checked = false;
        this.drawController.setRainbowMode(false);
        this.drawController.setColor(sw.dataset.color);
      });
    });

    this.el.inputCustomColor.addEventListener('input', (e) => {
      this.el.swatches.forEach((s) => s.classList.remove('active'));
      this.el.chkRainbowBrush.checked = false;
      this.drawController.setRainbowMode(false);
      this.drawController.setColor(e.target.value);
    });

    this.el.rangeAngle.addEventListener('input', (e) => {
      const deg = Number(e.target.value);
      this.el.valAngle.textContent = `${deg}°`;
      this.drawController.setSingleAngle(deg);
    });

    this.el.rangeSpacing.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      this.el.valSpacing.textContent = val.toFixed(2);
      this.drawController.setSpacing(val);
    });

    // Undo / Redo / 清空
    this.el.btnUndo.addEventListener('click', () => this.undo());
    this.el.btnRedo.addEventListener('click', () => this.redo());
    this.el.btnClearAll.addEventListener('click', () => {
      this.applyBlueprint([], [0], [], false, true);
      this.showToast('fa-solid fa-broom', '已清空舞臺，開始自由排列您的專屬陣型吧！');
    });

    // 圖片上傳與拖放事件
    this._bindImageUploadEvents();
  }

  _bindImageUploadEvents() {
    const dropzone = this.el.imageDropzone;
    const fileInput = this.el.inputImageFile;

    dropzone.addEventListener('click', (e) => {
      if (e.target.closest('#btn-reupload')) return;
      fileInput.click();
    });

    this.el.btnReupload.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });

    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });

    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('drag-over');
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) this._handleImageFile(file);
    });

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this._handleImageFile(file);
      // 允許重複上傳同一檔案
      fileInput.value = '';
    });

    // 解析度滑桿與快捷晶片
    const updateCols = (val) => {
      const cols = Math.max(12, Math.min(46, Number(val)));
      this.imageOptions.cols = cols;
      this.el.rangeImgCols.value = String(cols);
      this.el.valImgCols.textContent = `${cols} 欄`;
      this.el.imgColChips.forEach((c) => {
        c.classList.toggle('active', Number(c.dataset.imgCols) === cols);
      });
      this._refreshImagePreview();
    };

    this.el.rangeImgCols.addEventListener('input', (e) => updateCols(e.target.value));
    this.el.imgColChips.forEach((chip) => {
      chip.addEventListener('click', () => updateCols(chip.dataset.imgCols));
    });

    // 波浪引信 vs 蛇形一筆連倒切換
    this.el.imgLayoutChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        this.imageOptions.layout = chip.dataset.imgLayout;
        this.el.imgLayoutChips.forEach((c) => c.classList.toggle('active', c === chip));
        this._refreshImagePreview();
      });
    });

    this.el.chkFillBg.addEventListener('change', (e) => {
      this.imageOptions.fillBackground = e.target.checked;
      this._refreshImagePreview();
    });

    this.el.chkSkipWhite.addEventListener('change', (e) => {
      this.imageOptions.skipWhite = e.target.checked;
      this._refreshImagePreview();
    });

    this.el.chkVividColor.addEventListener('change', (e) => {
      this.imageOptions.vividColor = e.target.checked;
      this._refreshImagePreview();
    });

    // 執行圖片自動排骨牌
    this.el.btnGenerateImage.addEventListener('click', () => {
      if (!this.uploadedImage) return;
      const result = buildDominoesFromImage(this.uploadedImage, this.imageOptions);
      if (result.dominoes.length === 0) {
        this.showToast('fa-solid fa-circle-exclamation', '圖片去背後沒有可排列的像素，請取消略過白底再試');
        return;
      }

      this.applyBlueprint(
        result.dominoes,
        result.starters,
        result.waveSchedule,
        result.preferTopDown,
        true
      );
      this.setActiveTool('push');
      this.showToast(
        'fa-solid fa-wand-sparkles',
        `已為您自動排好 ${result.dominoes.length} 片彩色骨牌！按「推倒開始」即可欣賞`
      );
      if (window.innerWidth <= 768) {
        this.el.controlPanel.classList.add('collapsed');
      }
    });
  }

  _handleImageFile(file) {
    if (!file.type.startsWith('image/')) {
      this.showToast('fa-solid fa-circle-exclamation', '請選擇圖片格式檔案（PNG / JPG / WebP / SVG）');
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        this.uploadedImage = img;
        this.el.previewFilename.textContent = file.name;
        this.el.dropzonePlaceholder.classList.add('hidden');
        this.el.dropzonePreview.classList.remove('hidden');
        this.el.btnGenerateImage.disabled = false;
        this._refreshImagePreview();
        this.showToast('fa-solid fa-image', '圖片解析完成！可微調解析度後點擊「自動幫我排骨牌」');
      };
      img.onerror = () => {
        this.showToast('fa-solid fa-circle-exclamation', '無法讀取這張圖片，請嘗試其他檔案');
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  }

  _refreshImagePreview() {
    if (!this.uploadedImage) return;
    const stats = renderPixelPreview(
      this.el.imagePreviewCanvas,
      this.uploadedImage,
      this.imageOptions
    );
    this.el.previewCountBadge.innerHTML =
      `<i class="fa-solid fa-cubes"></i> 預估 ${stats.estimatedTotal} 片`;
  }

  _bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        this.toppleStart();
      } else if (e.key === 'r' || e.key === 'R') {
        this.resetStand();
      } else if (e.key === 'q' || e.key === 'Q') {
        const next = (Number(this.el.rangeAngle.value) - 15 + 360) % 360;
        this.el.rangeAngle.value = String(next);
        this.el.valAngle.textContent = `${next}°`;
        this.drawController.setSingleAngle(next);
      } else if (e.key === 'e' || e.key === 'E') {
        const next = (Number(this.el.rangeAngle.value) + 15) % 360;
        this.el.rangeAngle.value = String(next);
        this.el.valAngle.textContent = `${next}°`;
        this.drawController.setSingleAngle(next);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.redo();
      }
    });
  }

  setActiveTool(toolName) {
    this.drawController.setTool(toolName);
    this.el.toolChips.forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.tool === toolName);
    });
    this.el.pillBtns.forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.quickTool === toolName);
    });
  }

  loadPreset(presetId, notify = true) {
    const preset = buildPreset(presetId);
    this.applyBlueprint(
      preset.dominoes,
      preset.starters,
      preset.waveSchedule,
      preset.preferTopDown,
      true
    );
    if (notify) {
      this.showToast('fa-solid fa-wand-magic-sparkles', `已載入範例陣型（共 ${preset.dominoes.length} 片骨牌）`);
    }
  }

  applyBlueprint(dominoes, starters = [0], waveSchedule = [], preferTopDown = false, recordHistory = true) {
    this.currentBlueprint = dominoes.map((d) => ({ x: d.x, z: d.z, yaw: d.yaw, color: d.color }));
    this.currentStarters = [...starters];
    this.currentWaveSchedule = waveSchedule.map((w) => ({ ...w }));
    this.preferTopDown = Boolean(preferTopDown);

    this.physicsWorld.loadLayout(this.currentBlueprint);
    this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
    this.sceneManager.syncFromPhysics(this.physicsWorld, true);
    this.sceneManager.fitCameraToBlueprints(this.currentBlueprint, this.preferTopDown);

    if (recordHistory) {
      this._pushHistory();
    }
    this._updateStatsHUD(true);
  }

  /**
   * 手動新增或刪除骨牌後，將最新站立座標同步進藍圖並寫入復原堆疊
   */
  _captureLayoutFromPhysics() {
    this.currentBlueprint = this.physicsWorld.dominoes.map((d) => ({
      x: d.x,
      z: d.z,
      yaw: d.yaw,
      color: d.color
    }));
    this.currentStarters = this.currentBlueprint.length > 0 ? [0] : [];
    this.currentWaveSchedule = [];
    this._pushHistory();
    this._updateStatsHUD(true);
  }

  _pushHistory() {
    // 若先前執行過 Undo，裁切掉分叉後的未來紀錄
    if (this.historyIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.historyIndex + 1);
    }
    this.history.push({
      blueprint: this.currentBlueprint.map((d) => ({ ...d })),
      starters: [...this.currentStarters],
      waveSchedule: this.currentWaveSchedule.map((w) => ({ ...w })),
      preferTopDown: this.preferTopDown
    });
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    this.historyIndex = this.history.length - 1;
    this._updateHistoryButtons();
  }

  _updateHistoryButtons() {
    const canUndo = this.historyIndex > 0;
    const canRedo = this.historyIndex < this.history.length - 1;
    this.el.btnUndo.disabled = !canUndo;
    this.el.btnRedo.disabled = !canRedo;
    if (this.el.btnUndoTop) this.el.btnUndoTop.disabled = !canUndo;
    if (this.el.btnRedoTop) this.el.btnRedoTop.disabled = !canRedo;
  }

  _updateRecordUI(recording, timeText) {
    this.el.btnRecordTop?.classList.toggle('is-recording', recording);
    this.el.btnRecordPanel?.classList.toggle('is-recording', recording);
    if (this.el.recordPanelLabel) {
      this.el.recordPanelLabel.textContent = recording ? `停止 ${timeText}` : '錄影';
    }
    const topIcon = this.el.btnRecordTop?.querySelector('i');
    const panelIcon = this.el.btnRecordPanel?.querySelector('i');
    if (topIcon) topIcon.className = recording ? 'fa-solid fa-stop' : 'fa-solid fa-circle-dot';
    if (panelIcon) panelIcon.className = recording ? 'fa-solid fa-stop' : 'fa-solid fa-circle-dot';
  }

  undo() {
    if (this.historyIndex <= 0) return;
    this.historyIndex--;
    const snap = this.history[this.historyIndex];
    this._restoreSnapshot(snap);
    this.showToast('fa-solid fa-arrow-rotate-left', '已復原上一步');
  }

  redo() {
    if (this.historyIndex >= this.history.length - 1) return;
    this.historyIndex++;
    const snap = this.history[this.historyIndex];
    this._restoreSnapshot(snap);
    this.showToast('fa-solid fa-arrow-rotate-right', '已重做操作');
  }

  _restoreSnapshot(snap) {
    this.currentBlueprint = snap.blueprint.map((d) => ({ ...d }));
    this.currentStarters = [...snap.starters];
    this.currentWaveSchedule = snap.waveSchedule.map((w) => ({ ...w }));
    this.preferTopDown = snap.preferTopDown;
    this.physicsWorld.loadLayout(this.currentBlueprint);
    this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
    this.sceneManager.syncFromPhysics(this.physicsWorld, true);
    this._updateHistoryButtons();
    this._updateStatsHUD(true);
  }

  toppleStart() {
    this.soundManager.unlock();
    if (this.physicsWorld.dominoes.length === 0) {
      this.showToast('fa-solid fa-circle-info', '目前舞臺上沒有骨牌，請先選範例、自行排陣或圖像轉陣！');
      return;
    }
    // 若全部都已經倒完了，自動先立起來再推倒，體貼流暢！
    if (this.physicsWorld.fallenCount >= this.physicsWorld.dominoes.length * 0.92) {
      this.physicsWorld.loadLayout(this.currentBlueprint);
      this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
      this.sceneManager.syncFromPhysics(this.physicsWorld, true);
    }
    this.physicsWorld.triggerTopple(this.currentStarters, this.currentWaveSchedule);
  }

  resetStand() {
    this.physicsWorld.loadLayout(this.currentBlueprint);
    this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
    this.sceneManager.syncFromPhysics(this.physicsWorld, true);
    this._updateStatsHUD(true);
    this.soundManager.playReset();
    this.showToast('fa-solid fa-rotate-left', '已將所有骨牌復原站立');
  }

  _updateStatsHUD(force = false) {
    const now = performance.now();
    if (!force && now - this.lastStatsUpdate < 90) return;
    this.lastStatsUpdate = now;

    const total = this.physicsWorld.dominoes.length;
    const fallen = this.physicsWorld.fallenCount;
    const pct = total > 0 ? Math.min(100, Math.round((fallen / total) * 100)) : 0;

    this.el.statTotal.textContent = String(total);
    this.el.statFallen.textContent = String(fallen);
    this.el.statProgressBar.style.width = `${pct}%`;
  }

  showToast(iconClass, message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<i class="${iconClass}"></i><span>${message}</span>`;
    this.el.toastContainer.appendChild(toast);

    // 限制同時最多顯示 3 則提示避免堆疊過長
    while (this.el.toastContainer.children.length > 3) {
      this.el.toastContainer.firstChild.remove();
    }

    setTimeout(() => {
      toast.classList.add('fade-out');
      setTimeout(() => toast.remove(), 260);
    }, 2800);
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    const now = performance.now();
    const dt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;

    this.physicsWorld.step(dt);
    this.sceneManager.syncFromPhysics(this.physicsWorld, false);
    this.sceneManager.render(this.physicsWorld, dt);
    this._updateStatsHUD(false);
  }
}

// 啟動應用程式
const app = new DominoApp();
app.start();
