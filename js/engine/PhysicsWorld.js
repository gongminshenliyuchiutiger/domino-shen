/**
 * Domino Shen — Rapier3D WASM 高效能剛體物理引擎模組
 * 負責骨牌剛體建立、休眠最佳化、推力與鋼珠碰撞模擬、以及倒塌波前追蹤。
 */

export const DOMINO_W = 0.50;
export const DOMINO_H = 1.00;
export const DOMINO_D = 0.14;
export const MAX_DOMINOES = 3000;
export const BALL_RADIUS = 0.34;
const MAX_BALLS = 14;

/**
 * 依 Y 軸旋轉角計算四元數
 */
function yawToQuat(yaw) {
  const half = yaw * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

export class PhysicsWorld {
  constructor(soundManager) {
    this.RAPIER = null;
    this.world = null;
    this.soundManager = soundManager;

    /** @type {Array<{body:any, collider:any, x:number, z:number, yaw:number, color:string, fallen:boolean, soundPlayed:boolean}>} */
    this.dominoes = [];
    /** @type {Array<{body:any, collider:any}>} */
    this.balls = [];

    // 排程波浪輔助觸發清單（供純去背圖片孤立區段使用）
    this.scheduledPushes = [];
    this.simElapsed = 0;

    this.timeScale = 1.0;
    this.accumulator = 0;
    this.fixedStep = 1 / 90;

    this.fallenCount = 0;
    this.wavefrontPos = null;
    this.lastWavefrontUpdate = 0;
  }

  /**
   * 載入 Rapier3D WASM（含雙 CDN 備援確保高可用性）
   */
  async init(onStatus) {
    const cdnSources = [
      'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.14.0/+esm',
      'https://esm.sh/@dimforge/rapier3d-compat@0.14.0'
    ];

    let module = null;
    let lastError = null;
    for (const url of cdnSources) {
      try {
        if (onStatus) onStatus('正在載入高精度 3D 物理核心...');
        module = await import(url);
        if (module) break;
      } catch (err) {
        lastError = err;
        console.warn('物理引擎來源載入失敗，嘗試備援來源：', url, err);
      }
    }

    if (!module) {
      throw new Error(`無法載入 Rapier3D 物理引擎：${lastError?.message || '未知錯誤'}`);
    }

    const RAPIER = module.default || module;
    await RAPIER.init();
    this.RAPIER = RAPIER;

    this._createWorld();
  }

  _createWorld() {
    const R = this.RAPIER;
    if (this.world) {
      this.world.free();
    }
    // 略高於 9.81 的虛擬重力，讓 1 單位高的骨牌具備真實俐落的倒塌節奏
    this.world = new R.World({ x: 0.0, y: -18.5, z: 0.0 });
    this.world.integrationParameters.dt = this.fixedStep;
    this.world.integrationParameters.numSolverIterations = 6;

    // 建立穩固的高摩擦地面（頂面精確於 y = 0）
    const groundBodyDesc = R.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0);
    const groundBody = this.world.createRigidBody(groundBodyDesc);
    const groundColliderDesc = R.ColliderDesc.cuboid(260, 0.5, 260)
      .setFriction(0.78)
      .setRestitution(0.05);
    this.world.createCollider(groundColliderDesc, groundBody);

    this.dominoes = [];
    this.balls = [];
    this.scheduledPushes = [];
    this.simElapsed = 0;
    this.fallenCount = 0;
    this.wavefrontPos = null;
  }

  setTimeScale(scale) {
    this.timeScale = Math.max(0.1, Math.min(2.0, scale));
  }

  /**
   * 批次重建全部骨牌（載入範例、圖片或復原站立時呼叫）
   * @param {Array<{x:number, z:number, yaw:number, color:string}>} blueprints
   */
  loadLayout(blueprints) {
    this._createWorld();
    const limit = Math.min(blueprints.length, MAX_DOMINOES);
    for (let i = 0; i < limit; i++) {
      const bp = blueprints[i];
      this.addDomino(bp.x, bp.z, bp.yaw, bp.color, true);
    }
  }

  /**
   * 新增單片骨牌剛體
   * @param {boolean} startAsleep 是否初始進入休眠狀態以維持大陣列絕對穩定
   */
  addDomino(x, z, yaw, color, startAsleep = true) {
    if (!this.world || this.dominoes.length >= MAX_DOMINOES) return -1;
    const R = this.RAPIER;

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, DOMINO_H * 0.5 + 0.002, z)
      .setRotation(yawToQuat(yaw))
      .setCanSleep(true)
      .setLinearDamping(0.06)
      .setAngularDamping(0.06);

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = R.ColliderDesc.cuboid(DOMINO_W * 0.5, DOMINO_H * 0.5, DOMINO_D * 0.5)
      .setDensity(1.6)
      .setFriction(0.52)
      .setRestitution(0.10);

    const collider = this.world.createCollider(colliderDesc, body);

    if (startAsleep) {
      body.sleep();
    }

    const index = this.dominoes.length;
    this.dominoes.push({
      body,
      collider,
      x,
      z,
      yaw,
      color,
      fallen: false,
      soundPlayed: false,
      thudPlayed: false
    });
    return index;
  }

  /**
   * 移除指定索引之骨牌剛體
   */
  removeDomino(index) {
    if (index < 0 || index >= this.dominoes.length) return;
    const item = this.dominoes[index];
    if (item.fallen) {
      this.fallenCount = Math.max(0, this.fallenCount - 1);
    }
    this.world.removeRigidBody(item.body);
    this.dominoes.splice(index, 1);
  }

  /**
   * 給予特定骨牌精準的頂部推力，確保順暢傾倒
   */
  pushDomino(index, dirX = null, dirZ = null, impulseStrength = 0.34) {
    if (index < 0 || index >= this.dominoes.length) return;
    const d = this.dominoes[index];
    const body = d.body;

    // 若未指定方向，預設沿該骨牌局部 +Z 朝向推進
    let nx = dirX;
    let nz = dirZ;
    if (nx === null || nz === null) {
      nx = Math.sin(d.yaw);
      nz = Math.cos(d.yaw);
    } else {
      const len = Math.hypot(nx, nz) || 1;
      nx /= len;
      nz /= len;
    }

    body.wakeUp();
    const pos = body.translation();
    // 在骨牌偏上方施加脈衝產生最佳翻倒轉矩
    body.applyImpulseAtPoint(
      { x: nx * impulseStrength, y: 0, z: nz * impulseStrength },
      { x: pos.x, y: pos.y + DOMINO_H * 0.42, z: pos.z },
      true
    );

    if (this.soundManager) {
      const panX = Math.max(-0.85, Math.min(0.85, pos.x / 14));
      this.soundManager.playClack(0.75, panX);
    }
  }

  /**
   * 啟動起點連鎖推倒（支援多起點與延遲波浪排程）
   * @param {Array<number>} starterIndices
   * @param {Array<{delay:number, index:number}>} waveSchedule
   */
  triggerTopple(starterIndices = [0], waveSchedule = []) {
    if (this.dominoes.length === 0) return;

    const validStarters = (starterIndices && starterIndices.length > 0)
      ? starterIndices.filter((i) => i >= 0 && i < this.dominoes.length)
      : [0];

    for (const idx of validStarters) {
      this.pushDomino(idx, null, null, 0.38);
    }

    // 設定延遲觸發清單（例如去背圖片中獨立孤島的首片補推）
    this.scheduledPushes = waveSchedule.map((item) => ({
      triggerAt: this.simElapsed + item.delay,
      index: item.index,
      fired: false
    }));
  }

  /**
   * 發射實體鋼珠撞擊骨牌
   */
  spawnBall(origin, velocity) {
    if (!this.world) return;
    const R = this.RAPIER;

    // 超過上限時回收最早一顆鋼珠
    if (this.balls.length >= MAX_BALLS) {
      const oldest = this.balls.shift();
      this.world.removeRigidBody(oldest.body);
    }

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(origin.x, origin.y, origin.z)
      .setLinvel(velocity.x, velocity.y, velocity.z)
      .setCcdEnabled(true);

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = R.ColliderDesc.ball(BALL_RADIUS)
      .setDensity(4.8)
      .setFriction(0.35)
      .setRestitution(0.32);

    const collider = this.world.createCollider(colliderDesc, body);
    this.balls.push({ body, collider });

    if (this.soundManager) {
      this.soundManager.playLaunch();
    }
  }

  /**
   * 固定步長推進物理模擬並偵測倒塌狀態與音效
   */
  step(deltaSeconds) {
    if (!this.world) return;

    const clampedDt = Math.min(deltaSeconds, 0.05) * this.timeScale;
    this.accumulator += clampedDt;

    let substeps = 0;
    const maxSubsteps = 5;
    while (this.accumulator >= this.fixedStep && substeps < maxSubsteps) {
      this.world.step();
      this.simElapsed += this.fixedStep;
      this.accumulator -= this.fixedStep;
      substeps++;

      // 檢查是否有排程波浪推力到期
      if (this.scheduledPushes.length > 0) {
        let pending = false;
        for (const task of this.scheduledPushes) {
          if (!task.fired) {
            if (this.simElapsed >= task.triggerAt) {
              task.fired = true;
              const d = this.dominoes[task.index];
              if (d && !d.fallen && !d.soundPlayed) {
                this.pushDomino(task.index, null, null, 0.36);
              }
            } else {
              pending = true;
            }
          }
        }
        if (!pending) this.scheduledPushes = [];
      }
    }

    // 偵測倒塌狀態與最新倒塌波前座標
    let newlyFallenSumX = 0;
    let newlyFallenSumZ = 0;
    let newlyFallenCount = 0;

    for (let i = 0; i < this.dominoes.length; i++) {
      const d = this.dominoes[i];
      if (d.fallen) continue;

      const body = d.body;
      if (body.isSleeping()) continue;

      const rot = body.rotation();
      // 計算骨牌局部 Y 軸於世界 Y 軸之投影：1 = 垂直站立，0 = 水平倒地
      const upY = 1 - 2 * (rot.x * rot.x + rot.z * rot.z);

      // 第一層音效：開始傾倒並撞擊前一片骨牌 → 清脆「喀」
      if (!d.soundPlayed && upY < 0.87) {
        d.soundPlayed = true;
        const vel = body.angvel();
        const speed = Math.hypot(vel.x, vel.y, vel.z);
        if (this.soundManager) {
          const panX = Math.max(-0.85, Math.min(0.85, d.x / 14));
          this.soundManager.playClack(Math.min(1, 0.42 + speed * 0.085), panX);
        }
      }

      // 第二層音效：骨牌幾乎完全躺平撞擊桌面 → 溫厚「叩」
      if (!d.thudPlayed && upY < 0.36) {
        d.thudPlayed = true;
        const vel = body.angvel();
        const speed = Math.hypot(vel.x, vel.y, vel.z);
        if (this.soundManager) {
          const panX = Math.max(-0.85, Math.min(0.85, d.x / 14));
          this.soundManager.playThud(Math.min(1, 0.32 + speed * 0.07), panX);
        }
      }

      if (upY < 0.56) {
        d.fallen = true;
        this.fallenCount++;
        const pos = body.translation();
        newlyFallenSumX += pos.x;
        newlyFallenSumZ += pos.z;
        newlyFallenCount++;
      }
    }

    if (newlyFallenCount > 0) {
      this.wavefrontPos = {
        x: newlyFallenSumX / newlyFallenCount,
        z: newlyFallenSumZ / newlyFallenCount
      };
      this.lastWavefrontUpdate = performance.now();
    }
  }
}
