/**
 * Domino Shen — 網頁左下角吉祥物全螢幕自由拖曳控制與優雅備援
 * 支援滑鼠與觸控自由移動至任意角落，自動限制邊界防止拖出視窗，並保留 image/LiyuChillGuy.svg 原始路徑。
 */

/**
 * 當工作區尚未放入 image/LiyuChillGuy.svg 時的暫代向量圖示（待使用者放入實檔即自動取代）
 */
const FALLBACK_MASCOT_SVG = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ff9f1c"/>
      <stop offset="55%" stop-color="#ff2e93"/>
      <stop offset="100%" stop-color="#7c3aed"/>
    </linearGradient>
    <linearGradient id="glass" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00f5d4"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>
  <circle cx="60" cy="62" r="46" fill="url(#bg)" stroke="#ffffff" stroke-width="4"/>
  <!-- 可愛虎耳 -->
  <circle cx="28" cy="28" r="13" fill="#ff9f1c" stroke="#ffffff" stroke-width="3.5"/>
  <circle cx="92" cy="28" r="13" fill="#ff9f1c" stroke="#ffffff" stroke-width="3.5"/>
  <circle cx="28" cy="28" r="6" fill="#ffd166"/>
  <circle cx="92" cy="28" r="6" fill="#ffd166"/>
  <!-- 額頭虎紋 -->
  <path d="M52 24 L60 32 L68 24 M54 33 L60 39 L66 33" fill="none" stroke="#1e1b4b" stroke-width="3.5" stroke-linecap="round"/>
  <!-- 酷炫 Chill 霓虹墨鏡 -->
  <rect x="26" y="47" width="30" height="19" rx="6" fill="#0f172a" stroke="url(#glass)" stroke-width="3"/>
  <rect x="64" y="47" width="30" height="19" rx="6" fill="#0f172a" stroke="url(#glass)" stroke-width="3"/>
  <line x1="56" y1="55" x2="64" y2="55" stroke="#00f5d4" stroke-width="3.5"/>
  <line x1="33" y1="53" x2="43" y2="53" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>
  <line x1="71" y1="53" x2="81" y2="53" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" opacity="0.75"/>
  <!-- 悠閒微笑與腮紅 -->
  <ellipse cx="32" cy="74" rx="7" ry="4" fill="#ff6b6b" opacity="0.7"/>
  <ellipse cx="88" cy="74" rx="7" ry="4" fill="#ff6b6b" opacity="0.7"/>
  <path d="M47 77 Q60 88 73 77" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
</svg>
`)}`;

export class MascotDragger {
  constructor(widgetEl, imgEl) {
    this.widget = widgetEl;
    this.img = imgEl;
    if (!this.widget) return;

    this.isDragging = false;
    this.pointerId = null;
    this.offsetX = 0;
    this.offsetY = 0;
    this.hasMoved = false;

    this._setupFallback();
    this._bindEvents();
  }

  /**
   * 保留 image/LiyuChillGuy.svg 路徑；若該圖檔尚未放置則啟用平滑備援 SVG
   */
  _setupFallback() {
    if (!this.img) return;
    const applyFallback = () => {
      if (this.img.dataset.fallbackApplied) return;
      this.img.dataset.fallbackApplied = 'true';
      this.img.src = FALLBACK_MASCOT_SVG;
    };

    this.img.addEventListener('error', applyFallback);
    // 若在模組初始化前即已載入失敗，立即套用備援
    if (this.img.complete && this.img.naturalWidth === 0) {
      applyFallback();
    }
  }

  _bindEvents() {
    this.widget.addEventListener('pointerdown', (e) => this._onDown(e));
    window.addEventListener('pointermove', (e) => this._onMove(e));
    window.addEventListener('pointerup', (e) => this._onUp(e));
    window.addEventListener('pointercancel', (e) => this._onUp(e));
    window.addEventListener('resize', () => this._clampToViewport());
  }

  _onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = this.widget.getBoundingClientRect();
    // 轉為明確 left / top 絕對定位，讓元素可無縫拖曳至螢幕任一處
    this.widget.style.left = `${rect.left}px`;
    this.widget.style.top = `${rect.top}px`;
    this.widget.style.bottom = 'auto';
    this.widget.style.right = 'auto';

    this.isDragging = true;
    this.pointerId = e.pointerId;
    this.offsetX = e.clientX - rect.left;
    this.offsetY = e.clientY - rect.top;
    this.hasMoved = true;

    this.widget.classList.add('is-dragging');
    try {
      this.widget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略少數不支援的瀏覽器情況
    }
  }

  _onMove(e) {
    if (!this.isDragging || e.pointerId !== this.pointerId) return;
    e.preventDefault();

    const rawX = e.clientX - this.offsetX;
    const rawY = e.clientY - this.offsetY;
    const { x, y } = this._clampCoords(rawX, rawY);

    this.widget.style.left = `${x}px`;
    this.widget.style.top = `${y}px`;
  }

  _onUp(e) {
    if (!this.isDragging || e.pointerId !== this.pointerId) return;
    this.isDragging = false;
    this.pointerId = null;
    this.widget.classList.remove('is-dragging');
    try {
      this.widget.releasePointerCapture(e.pointerId);
    } catch {
      // 忽略
    }
  }

  _clampCoords(x, y) {
    const margin = 6;
    const w = this.widget.offsetWidth || 80;
    const h = this.widget.offsetHeight || 80;
    const maxX = Math.max(margin, window.innerWidth - w - margin);
    const maxY = Math.max(margin, window.innerHeight - h - margin);
    return {
      x: Math.max(margin, Math.min(maxX, x)),
      y: Math.max(margin, Math.min(maxY, y))
    };
  }

  _clampToViewport() {
    if (!this.hasMoved) return;
    const rect = this.widget.getBoundingClientRect();
    const { x, y } = this._clampCoords(rect.left, rect.top);
    this.widget.style.left = `${x}px`;
    this.widget.style.top = `${y}px`;
  }
}
