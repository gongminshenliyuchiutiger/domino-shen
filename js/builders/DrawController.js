/**
 * Domino Shen — 3D 自由創作、手繪排牌、直線／圓環工具、橡皮擦與推倒／鋼珠互動控制器
 */

import * as THREE from 'three';
import { samplePathToDominoes } from './PresetsBuilder.js';

export class DrawController {
  constructor({ sceneManager, physicsWorld, soundManager, onLayoutMutated, onDominoCountChange }) {
    this.sceneManager = sceneManager;
    this.physicsWorld = physicsWorld;
    this.soundManager = soundManager;
    this.onLayoutMutated = onLayoutMutated;
    this.onDominoCountChange = onDominoCountChange;

    this.tool = 'push'; // 'orbit' | 'push' | 'ball' | 'brush' | 'single' | 'line' | 'circle' | 'eraser'
    this.color = '#ff3b6b';
    this.rainbowMode = true;
    this.rainbowHue = 0;
    this.singleAngleDeg = 0;
    this.spacing = 0.58;

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.intersectPt = new THREE.Vector3();

    // 繪製狀態紀錄
    this.isDrawing = false;
    this.activePointerId = null;
    this.startWorldPt = null;
    this.lastBrushPt = null;
    this.brushIndices = [];
    this.pendingPreview = [];
    this.erasedAny = false;

    // 推倒拖曳輔助
    this.pushStartIndex = -1;
    this.pushStartWorld = null;

    this._bindEvents();
    this.setTool('push');
  }

  _bindEvents() {
    const dom = this.sceneManager.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    dom.addEventListener('pointermove', (e) => this._onPointerMove(e));
    dom.addEventListener('pointerup', (e) => this._onPointerUp(e));
    dom.addEventListener('pointercancel', (e) => this._onPointerUp(e));
  }

  setTool(toolName) {
    this.tool = toolName;
    this.isDrawing = false;
    this.pendingPreview = [];
    this.sceneManager.setGhostPreview(false);
    this.sceneManager.setBatchPreview([]);
    this.sceneManager.setDominoHighlight(null);

    const container = this.sceneManager.container;
    container.classList.remove('cursor-crosshair', 'cursor-pointer', 'cursor-grabbing');

    // 在繪製與橡皮擦模式下暫停左鍵軌道旋轉，保留右鍵與雙指縮放
    const isEditTool = ['brush', 'single', 'line', 'circle', 'eraser'].includes(toolName);
    this.sceneManager.controls.enableRotate = !isEditTool;

    if (isEditTool || toolName === 'ball') {
      container.classList.add('cursor-crosshair');
    } else if (toolName === 'push') {
      container.classList.add('cursor-pointer');
    }
  }

  setColor(hex) {
    this.color = hex;
  }

  setRainbowMode(flag) {
    this.rainbowMode = Boolean(flag);
  }

  setSingleAngle(deg) {
    this.singleAngleDeg = ((deg % 360) + 360) % 360;
  }

  setSpacing(val) {
    this.spacing = Math.max(0.46, Math.min(0.8, val));
  }

  _nextColor() {
    if (!this.rainbowMode) return this.color;
    const c = `hsl(${this.rainbowHue % 360}, 92%, 60%)`;
    this.rainbowHue = (this.rainbowHue + 11) % 360;
    return c;
  }

  _updateRaycaster(e) {
    const rect = this.sceneManager.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.sceneManager.camera);
  }

  _raycastGround(e) {
    this._updateRaycaster(e);
    const hit = this.raycaster.ray.intersectPlane(this.sceneManager.groundPlane, this.intersectPt);
    if (!hit) return null;
    // 限制在合理舞臺範圍內避免滑到無限遠
    if (Math.abs(hit.x) > 85 || Math.abs(hit.z) > 85) return null;
    return { x: hit.x, z: hit.z };
  }

  /**
   * 射線精準命中場上骨牌實例索引
   */
  _raycastDominoIndex(e) {
    this._updateRaycaster(e);
    const hits = this.raycaster.intersectObject(this.sceneManager.dominoMesh, false);
    if (hits.length > 0 && hits[0].instanceId !== undefined) {
      return hits[0].instanceId;
    }
    return -1;
  }

  _onPointerDown(e) {
    // 僅針對滑鼠主鍵或觸控主指處理創作動作，保留右鍵旋轉與中鍵平移
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.soundManager) this.soundManager.unlock();

    if (this.tool === 'orbit') return;

    // 推倒模式：偵測是否點中骨牌
    if (this.tool === 'push') {
      const idx = this._raycastDominoIndex(e);
      if (idx >= 0) {
        this.pushStartIndex = idx;
        this.pushStartWorld = this._raycastGround(e);
        this.activePointerId = e.pointerId;
        // 暫停旋轉，避免推牌時畫面亂甩
        this.sceneManager.controls.enableRotate = false;
      }
      return;
    }

    // 鋼珠彈射模式：從鏡頭朝點擊目標高速發射實體鋼珠
    if (this.tool === 'ball') {
      this._updateRaycaster(e);
      const origin = this.sceneManager.camera.position.clone()
        .addScaledVector(this.raycaster.ray.direction, 2.0);
      const speed = 26;
      const velocity = this.raycaster.ray.direction.clone().multiplyScalar(speed);
      this.physicsWorld.spawnBall(origin, velocity);
      return;
    }

    const pt = this._raycastGround(e);
    if (!pt) return;

    // 單片放置模式
    if (this.tool === 'single') {
      const yaw = (this.singleAngleDeg * Math.PI) / 180;
      const col = this._nextColor();
      const addedIdx = this.physicsWorld.addDomino(pt.x, pt.z, yaw, col, true);
      if (addedIdx >= 0) {
        this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
        this.soundManager?.playPlace(pt.x / 14);
        this.onLayoutMutated?.();
      }
      return;
    }

    // 手繪曲線排牌模式
    if (this.tool === 'brush') {
      this.isDrawing = true;
      this.activePointerId = e.pointerId;
      this.lastBrushPt = { x: pt.x, z: pt.z };
      this.brushIndices = [];
      return;
    }

    // 直線或圓環拖曳繪製
    if (this.tool === 'line' || this.tool === 'circle') {
      this.isDrawing = true;
      this.activePointerId = e.pointerId;
      this.startWorldPt = { x: pt.x, z: pt.z };
      this.pendingPreview = [];
      return;
    }

    // 橡皮擦模式
    if (this.tool === 'eraser') {
      this.isDrawing = true;
      this.activePointerId = e.pointerId;
      this.erasedAny = false;
      this._eraseAtPointer(e, pt);
    }
  }

  _onPointerMove(e) {
    // 處理推倒模式高亮外框
    if (this.tool === 'push' && this.pushStartIndex < 0) {
      const idx = this._raycastDominoIndex(e);
      if (idx >= 0 && this.physicsWorld.dominoes[idx]) {
        this.sceneManager.setDominoHighlight(this.physicsWorld.dominoes[idx].body, 0x00f5d4);
      } else {
        this.sceneManager.setDominoHighlight(null);
      }
      return;
    }

    // 橡皮擦懸停高亮（紅色警戒外框）
    if (this.tool === 'eraser' && !this.isDrawing) {
      const idx = this._raycastDominoIndex(e);
      if (idx >= 0 && this.physicsWorld.dominoes[idx]) {
        this.sceneManager.setDominoHighlight(this.physicsWorld.dominoes[idx].body, 0xef4444);
      } else {
        this.sceneManager.setDominoHighlight(null);
      }
      return;
    }

    const pt = this._raycastGround(e);

    // 單片放置半透明幽靈骨牌預覽
    if (this.tool === 'single') {
      if (pt) {
        const yaw = (this.singleAngleDeg * Math.PI) / 180;
        const previewColor = this.rainbowMode ? `hsl(${this.rainbowHue % 360}, 92%, 60%)` : this.color;
        this.sceneManager.setGhostPreview(true, pt.x, pt.z, yaw, previewColor);
      } else {
        this.sceneManager.setGhostPreview(false);
      }
      return;
    }

    if (!this.isDrawing || e.pointerId !== this.activePointerId || !pt) return;

    // 手繪曲線即時放牌
    if (this.tool === 'brush' && this.lastBrushPt) {
      const dx = pt.x - this.lastBrushPt.x;
      const dz = pt.z - this.lastBrushPt.z;
      const dist = Math.hypot(dx, dz);

      if (dist >= this.spacing) {
        const yaw = Math.atan2(dx, dz);
        const steps = Math.floor(dist / this.spacing);
        const ux = dx / dist;
        const uz = dz / dist;

        for (let s = 0; s < steps; s++) {
          const px = this.lastBrushPt.x + ux * (s * this.spacing);
          const pz = this.lastBrushPt.z + uz * (s * this.spacing);
          const col = this._nextColor();
          const idx = this.physicsWorld.addDomino(px, pz, yaw, col, true);
          if (idx >= 0) {
            this.brushIndices.push(idx);
          }
        }

        this.lastBrushPt = {
          x: this.lastBrushPt.x + ux * (steps * this.spacing),
          z: this.lastBrushPt.z + uz * (steps * this.spacing)
        };
        this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
        this.soundManager?.playPlace(pt.x / 14);
        this.onDominoCountChange?.();
      }
      return;
    }

    // 直線工具即時批量預覽
    if (this.tool === 'line' && this.startWorldPt) {
      const startHue = this.rainbowHue;
      this.pendingPreview = samplePathToDominoes(
        [this.startWorldPt, pt],
        this.spacing,
        (_, i) => this.rainbowMode ? `hsl(${(startHue + i * 11) % 360}, 92%, 60%)` : this.color
      );
      this.sceneManager.setBatchPreview(this.pendingPreview);
      return;
    }

    // 圓環工具即時批量預覽
    if (this.tool === 'circle' && this.startWorldPt) {
      const r = Math.hypot(pt.x - this.startWorldPt.x, pt.z - this.startWorldPt.z);
      if (r >= 1.1) {
        const circumference = 2 * Math.PI * r;
        const count = Math.max(8, Math.min(260, Math.floor(circumference / this.spacing)));
        const items = [];
        const startHue = this.rainbowHue;

        for (let i = 0; i < count; i++) {
          const angle = (i / count) * Math.PI * 2;
          const cx = this.startWorldPt.x + Math.cos(angle) * r;
          const cz = this.startWorldPt.z + Math.sin(angle) * r;
          // 切線方向指向下一片形成封閉連鎖圓環
          const yaw = Math.atan2(-Math.sin(angle), Math.cos(angle));
          const col = this.rainbowMode
            ? `hsl(${(startHue + Math.round((i / count) * 360)) % 360}, 92%, 60%)`
            : this.color;
          items.push({ x: cx, z: cz, yaw, color: col });
        }
        this.pendingPreview = items;
        this.sceneManager.setBatchPreview(items);
      } else {
        this.pendingPreview = [];
        this.sceneManager.setBatchPreview([]);
      }
      return;
    }

    // 橡皮擦滑過刪除
    if (this.tool === 'eraser') {
      this._eraseAtPointer(e, pt);
    }
  }

  _onPointerUp(e) {
    // 結算點擊／拖曳推倒骨牌
    if (this.tool === 'push' && this.pushStartIndex >= 0 && e.pointerId === this.activePointerId) {
      const endPt = this._raycastGround(e);
      let dirX = null;
      let dirZ = null;
      if (endPt && this.pushStartWorld) {
        const dx = endPt.x - this.pushStartWorld.x;
        const dz = endPt.z - this.pushStartWorld.z;
        // 拖曳距離大於 0.45 單位時依使用者手勢方向推動，否則依骨牌正面朝向推動
        if (Math.hypot(dx, dz) > 0.45) {
          dirX = dx;
          dirZ = dz;
        }
      }
      this.physicsWorld.pushDomino(this.pushStartIndex, dirX, dirZ, 0.38);
      this.pushStartIndex = -1;
      this.pushStartWorld = null;
      this.activePointerId = null;
      this.sceneManager.controls.enableRotate = true;
      return;
    }

    if (!this.isDrawing || e.pointerId !== this.activePointerId) return;
    this.isDrawing = false;
    this.activePointerId = null;

    if (this.tool === 'brush') {
      if (this.brushIndices.length > 0) {
        this.onLayoutMutated?.();
      }
      this.brushIndices = [];
      this.lastBrushPt = null;
      return;
    }

    if ((this.tool === 'line' || this.tool === 'circle') && this.pendingPreview.length > 0) {
      for (const item of this.pendingPreview) {
        this.physicsWorld.addDomino(item.x, item.z, item.yaw, item.color, true);
      }
      if (this.rainbowMode) {
        this.rainbowHue = (this.rainbowHue + this.pendingPreview.length * 11) % 360;
      }
      this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
      this.sceneManager.setBatchPreview([]);
      this.pendingPreview = [];
      this.soundManager?.playPlace();
      this.onLayoutMutated?.();
      return;
    }

    if (this.tool === 'eraser' && this.erasedAny) {
      this.erasedAny = false;
      this.onLayoutMutated?.();
    }
  }

  _eraseAtPointer(e, groundPt) {
    // 優先使用精準射線命中，其次以地面半徑掃描方便快速滑擦
    let idx = this._raycastDominoIndex(e);
    if (idx < 0 && groundPt) {
      let bestDist = 0.55;
      const list = this.physicsWorld.dominoes;
      for (let i = 0; i < list.length; i++) {
        const pos = list[i].body.translation();
        const d = Math.hypot(pos.x - groundPt.x, pos.z - groundPt.z);
        if (d < bestDist) {
          bestDist = d;
          idx = i;
        }
      }
    }

    if (idx >= 0) {
      this.physicsWorld.removeDomino(idx);
      this.sceneManager.syncDominoColors(this.physicsWorld.dominoes);
      this.sceneManager.setDominoHighlight(null);
      this.erasedAny = true;
      this.onDominoCountChange?.();
    }
  }
}
