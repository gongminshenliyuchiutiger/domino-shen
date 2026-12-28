/**
 * Domino Shen — Three.js 精品級 3D 場景、環境反射 (IBL)、清漆骨牌渲染、主題舞臺與微塵氛圍
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DOMINO_W, DOMINO_H, DOMINO_D, MAX_DOMINOES, BALL_RADIUS } from './PhysicsWorld.js';

const MAX_PREVIEW_INSTANCES = 320;
const THEMES = ['neon', 'studio', 'wood'];
const DOMINO_STYLES = ['lacquer', 'wood', 'marble', 'acrylic', 'metal', 'obsidian'];

export class SceneManager {
  constructor(container) {
    this.container = container;
    this.themeIndex = 0;
    this.dominoStyle = 'lacquer';
    this.followWavefront = false;

    // 鏡頭平滑補間目標
    this.cameraTween = null;

    // 暫存矩陣與向量，避免每幀產生大量垃圾回收
    this._dummyPos = new THREE.Vector3();
    this._dummyQuat = new THREE.Quaternion();
    this._dummyScale = new THREE.Vector3(1, 1, 1);
    this._dummyMat = new THREE.Matrix4();
    this._dummyColor = new THREE.Color();

    this._initRenderer();
    this._initSceneAndLights();
    this._initStageGround();
    this._initAmbientParticles();
    this._initDominoInstancedMesh();
    this._initPreviewHelpers();
    this._initBallPool();
    this._initControls();

    this.applyTheme('neon');
    window.addEventListener('resize', () => this.onResize());
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // 電影級內斂曝光度，避免色彩發白過曝，讓骨牌飽和度更濃郁高級
    this.renderer.toneMappingExposure = 0.88;
    this.container.appendChild(this.renderer.domElement);
  }

  _initSceneAndLights() {
    this.scene = new THREE.Scene();

    // 建立真實攝影棚環境反射貼圖 (IBL)，讓骨牌圓角與金屬鋼珠呈現高級光澤
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.045);
    this.scene.environment = this.envRenderTarget.texture;
    // 關鍵：抑制 IBL 全域反射亮度，保留俐落邊緣高光同時防止骨牌泛白
    this.scene.environmentIntensity = 0.40;
    roomEnv.dispose();
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      44,
      window.innerWidth / window.innerHeight,
      0.1,
      420
    );
    this.camera.position.set(14, 14.5, 17.5);

    // 壓低環境半球光，拉開骨牌正面、側面與背光陰影的三面立體層次
    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.28);
    this.scene.add(this.hemiLight);

    // 主方向光（側斜 45° 打光，雕塑鮮明柔和的立體陰影）
    this.dirLight = new THREE.DirectionalLight(0xfff7ed, 1.22);
    this.dirLight.position.set(24, 28, 16);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 130;
    this.dirLight.shadow.bias = -0.00035;
    this.dirLight.shadow.normalBias = 0.025;
    this.dirLight.shadow.radius = 3.0;
    this._setShadowExtent(28);
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // 內斂雙色輪廓補光（僅細膩勾勒骨牌倒角邊緣，不搶主角飽和色）
    this.rimLightA = new THREE.DirectionalLight(0x00e5c8, 0.36);
    this.rimLightA.position.set(-24, 12, -18);
    this.scene.add(this.rimLightA);

    this.rimLightB = new THREE.DirectionalLight(0xf43f8e, 0.26);
    this.rimLightB.position.set(18, 10, -24);
    this.scene.add(this.rimLightB);
  }

  _setShadowExtent(radius) {
    const r = Math.max(18, Math.min(62, radius));
    const cam = this.dirLight.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.updateProjectionMatrix();
  }

  /**
   * 產生程式化胡桃木紋與凹凸貼圖（質感木桌主題）
   */
  _createWoodTextures() {
    const size = 512;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cCtx = colorCanvas.getContext('2d');

    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bCtx = bumpCanvas.getContext('2d');

    cCtx.fillStyle = '#5c3c24';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // 細膩多頻木紋
    for (let y = 0; y < size; y++) {
      const plankIdx = Math.floor(y / 128);
      const phase = plankIdx * 1.9;
      const grain =
        Math.sin(y * 0.09 + phase) * 10 +
        Math.cos(y * 0.023 + phase * 0.7) * 12 +
        Math.sin(y * 0.31) * 4;
      const noise = (Math.random() - 0.5) * 6;
      const shade = 78 + plankIdx * 3 + grain + noise;
      const r = Math.max(30, Math.min(220, Math.floor(shade * 1.24)));
      const g = Math.max(20, Math.min(180, Math.floor(shade * 0.84)));
      const b = Math.max(12, Math.min(140, Math.floor(shade * 0.52)));

      cCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      cCtx.fillRect(0, y, size, 1);

      const bv = Math.max(0, Math.min(255, Math.floor(128 + grain * 2.2 + noise)));
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(0, y, size, 1);
    }

    // 精緻木板接縫
    for (let i = 0; i < size; i += 128) {
      cCtx.fillStyle = 'rgba(22, 12, 5, 0.42)';
      cCtx.fillRect(0, i, size, 2);
      bCtx.fillStyle = '#202020';
      bCtx.fillRect(0, i, size, 2);
    }

    const colorMap = new THREE.CanvasTexture(colorCanvas);
    colorMap.wrapS = THREE.RepeatWrapping;
    colorMap.wrapT = THREE.RepeatWrapping;
    colorMap.repeat.set(20, 20);
    colorMap.colorSpace = THREE.SRGBColorSpace;

    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(20, 20);

    return { colorMap, bumpMap };
  }

  /**
   * 產生程式化深邃霧面石材／微紋理貼圖（霓虹深空與極簡白棚）
   */
  _createSubtleGrainTexture(baseHex, variance = 8, repeat = 32) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const baseColor = new THREE.Color(baseHex);
    const br = Math.round(baseColor.r * 255);
    const bg = Math.round(baseColor.g * 255);
    const bb = Math.round(baseColor.b * 255);

    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * variance * 2;
      d[i] = Math.max(0, Math.min(255, br + n));
      d[i + 1] = Math.max(0, Math.min(255, bg + n));
      d[i + 2] = Math.max(0, Math.min(255, bb + n));
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * 建立中央極致柔和的舞臺聚光光暈貼圖
   */
  _createStageHaloTexture() {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(0, 245, 212, 0.16)');
    g.addColorStop(0.45, 'rgba(124, 58, 237, 0.08)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _initStageGround() {
    this.woodTextures = this._createWoodTextures();
    this.darkGrainTex = this._createSubtleGrainTexture(0x0c1426, 7, 36);
    this.studioGrainTex = this._createSubtleGrainTexture(0xf1f5f9, 5, 28);

    // 地面接收陰影大平面
    const groundGeo = new THREE.PlaneGeometry(360, 360);
    this.groundMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.16
    });
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    // 霓虹舞臺中央柔和光暈層
    const haloGeo = new THREE.PlaneGeometry(54, 54);
    this.haloMat = new THREE.MeshBasicMaterial({
      map: this._createStageHaloTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.85
    });
    this.stageHalo = new THREE.Mesh(haloGeo, this.haloMat);
    this.stageHalo.rotation.x = -Math.PI / 2;
    this.stageHalo.position.y = 0.004;
    this.scene.add(this.stageHalo);

    // 精緻細線參考格網
    this.gridHelper = new THREE.GridHelper(160, 80, 0x00f5d4, 0x1e293b);
    this.gridHelper.position.y = 0.008;
    this.gridHelper.material.transparent = true;
    this.gridHelper.material.opacity = 0.22;
    this.scene.add(this.gridHelper);

    // 隱藏的數學地平面，供滑鼠／觸控精準射線相交定位
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  }

  /**
   * 輕量級漂浮環境微塵光點，提升電影級空間深度感
   */
  _initAmbientParticles() {
    const count = 180;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 62;
      positions[i * 3 + 1] = 0.6 + Math.random() * 18;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 62;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    this.dustMat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.14,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.dustPoints = new THREE.Points(geo, this.dustMat);
    this.scene.add(this.dustPoints);
  }

  /**
   * 產生骨牌專用的細緻直向實木紋理與凹凸貼圖
   */
  _createDominoWoodTextures() {
    const size = 256;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = size;
    cCanvas.height = size;
    const cCtx = cCanvas.getContext('2d');

    const bCanvas = document.createElement('canvas');
    bCanvas.width = size;
    bCanvas.height = size;
    const bCtx = bCanvas.getContext('2d');

    cCtx.fillStyle = '#d4b494';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    for (let x = 0; x < size; x++) {
      const wave =
        Math.sin(x * 0.14) * 14 +
        Math.cos(x * 0.045) * 18 +
        Math.sin(x * 0.41) * 5;
      const noise = (Math.random() - 0.5) * 8;
      const lum = Math.max(150, Math.min(242, Math.floor(204 + wave + noise)));
      // 保留暖白高亮度基底，讓骨牌仍可優雅融合彩色染木紋感
      cCtx.fillStyle = `rgb(${lum}, ${Math.floor(lum * 0.90)}, ${Math.floor(lum * 0.78)})`;
      cCtx.fillRect(x, 0, 1, size);

      const bv = Math.max(0, Math.min(255, Math.floor(128 + wave * 2.4 + noise)));
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(x, 0, 1, size);
    }

    const map = new THREE.CanvasTexture(cCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const bumpMap = new THREE.CanvasTexture(bCanvas);
    return { map, bumpMap };
  }

  /**
   * 產生奢華雲紋大理石骨牌貼圖（柔灰雲脈與細緻金線）
   */
  _createDominoMarbleTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f1f2f4';
    ctx.fillRect(0, 0, size, size);

    // 柔和雲霧層
    for (let i = 0; i < 42; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = 18 + Math.random() * 54;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, r);
      const tone = 188 + Math.floor(Math.random() * 44);
      grad.addColorStop(0, `rgba(${tone}, ${tone}, ${tone + 4}, 0.28)`);
      grad.addColorStop(1, 'rgba(241, 242, 244, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 流動灰色石脈
    ctx.lineCap = 'round';
    for (let v = 0; v < 9; v++) {
      ctx.beginPath();
      let x = Math.random() * size;
      let y = 0;
      ctx.moveTo(x, y);
      while (y < size) {
        y += 12 + Math.random() * 14;
        x += (Math.random() - 0.5) * 26;
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = v % 4 === 0
        ? 'rgba(196, 164, 108, 0.42)'
        : `rgba(110, 118, 130, ${0.18 + Math.random() * 0.26})`;
      ctx.lineWidth = v % 4 === 0 ? 1.4 : 1.0 + Math.random() * 2.2;
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * 產生極細緻水平拉絲金屬質感貼圖
   */
  _createBrushedMetalTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#d4d8df';
    ctx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y++) {
      const v = 186 + Math.floor((Math.random() - 0.5) * 34);
      ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 6})`;
      ctx.fillRect(0, y, size, 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _initDominoInstancedMesh() {
    // 預先產生各款精品骨牌材質貼圖
    this.dominoWoodTex = this._createDominoWoodTextures();
    this.dominoMarbleTex = this._createDominoMarbleTexture();
    this.dominoMetalTex = this._createBrushedMetalTexture();

    // 升級為 3 段細膩圓角倒角幾何體 + MeshPhysicalMaterial 清漆光澤
    this.dominoGeometry = new RoundedBoxGeometry(DOMINO_W, DOMINO_H, DOMINO_D, 3, 0.028);
    this.dominoMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.26,
      metalness: 0.08,
      clearcoat: 0.62,
      clearcoatRoughness: 0.18,
      reflectivity: 0.9,
      envMapIntensity: 0.58
    });

    this.dominoMesh = new THREE.InstancedMesh(
      this.dominoGeometry,
      this.dominoMaterial,
      MAX_DOMINOES
    );
    this.dominoMesh.count = 0;
    this.dominoMesh.castShadow = true;
    this.dominoMesh.receiveShadow = true;
    this.dominoMesh.frustumCulled = false;

    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_DOMINOES; i++) {
      this.dominoMesh.setColorAt(i, initColor);
    }
    this.dominoMesh.instanceColor.needsUpdate = true;

    this.scene.add(this.dominoMesh);
  }

  /**
   * 即時切換六大精品骨牌質感款式（不重設物理陣型，無縫即時套用）
   * @param {'lacquer'|'wood'|'marble'|'acrylic'|'metal'|'obsidian'} styleName
   */
  applyDominoStyle(styleName) {
    if (!DOMINO_STYLES.includes(styleName)) return;
    this.dominoStyle = styleName;
    const mat = this.dominoMaterial;

    // 先重置共用屬性，確保跨款式切換乾淨無殘留
    mat.map = null;
    mat.bumpMap = null;
    mat.bumpScale = 0;
    mat.transparent = false;
    mat.opacity = 1.0;
    mat.depthWrite = true;
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0;
    mat.color.setHex(0xffffff);

    if (styleName === 'lacquer') {
      // 彩虹緞面烤漆（依目前舞臺微調）
      if (this.themeIndex === 1) {
        mat.roughness = 0.32;
        mat.metalness = 0.04;
        mat.clearcoat = 0.45;
        mat.clearcoatRoughness = 0.22;
        mat.envMapIntensity = 0.50;
      } else if (this.themeIndex === 2) {
        mat.roughness = 0.38;
        mat.metalness = 0.02;
        mat.clearcoat = 0.30;
        mat.clearcoatRoughness = 0.28;
        mat.envMapIntensity = 0.45;
      } else {
        mat.roughness = 0.26;
        mat.metalness = 0.08;
        mat.clearcoat = 0.62;
        mat.clearcoatRoughness = 0.18;
        mat.envMapIntensity = 0.58;
      }
    } else if (styleName === 'wood') {
      // 天然實木：溫潤消光原木紋＋微凹凸觸感
      mat.map = this.dominoWoodTex.map;
      mat.bumpMap = this.dominoWoodTex.bumpMap;
      mat.bumpScale = 0.028;
      mat.roughness = 0.62;
      mat.metalness = 0.02;
      mat.clearcoat = 0.12;
      mat.clearcoatRoughness = 0.42;
      mat.envMapIntensity = 0.35;
    } else if (styleName === 'marble') {
      // 奢華大理石：柔灰金脈拋光石紋
      mat.map = this.dominoMarbleTex;
      mat.roughness = 0.20;
      mat.metalness = 0.05;
      mat.clearcoat = 0.78;
      mat.clearcoatRoughness = 0.14;
      mat.envMapIntensity = 0.65;
    } else if (styleName === 'acrylic') {
      // 冰透琉璃／壓克力：通透果凍微光澤
      mat.transparent = true;
      mat.opacity = 0.74;
      mat.depthWrite = false;
      mat.roughness = 0.12;
      mat.metalness = 0.05;
      mat.clearcoat = 1.0;
      mat.clearcoatRoughness = 0.08;
      mat.envMapIntensity = 0.85;
    } else if (styleName === 'metal') {
      // 拉絲金屬：香檳鈦銀俐落反射
      mat.map = this.dominoMetalTex;
      mat.bumpMap = this.dominoMetalTex;
      mat.bumpScale = 0.008;
      mat.roughness = 0.28;
      mat.metalness = 0.84;
      mat.clearcoat = 0.35;
      mat.clearcoatRoughness = 0.22;
      mat.envMapIntensity = 0.92;
    } else if (styleName === 'obsidian') {
      // 黑曜石微光：沉穩黑晶搭配細緻色澤邊緣光
      mat.color.setHex(0x283244);
      mat.roughness = 0.18;
      mat.metalness = 0.42;
      mat.clearcoat = 0.92;
      mat.clearcoatRoughness = 0.10;
      mat.emissive.setHex(0x0b1528);
      mat.emissiveIntensity = 0.25;
      mat.envMapIntensity = 0.72;
    }

    mat.needsUpdate = true;
  }

  _initPreviewHelpers() {
    const ghostMat = new THREE.MeshPhysicalMaterial({
      color: 0x00f5d4,
      transparent: true,
      opacity: 0.56,
      roughness: 0.25,
      clearcoat: 0.5,
      depthWrite: false
    });
    this.ghostMesh = new THREE.Mesh(this.dominoGeometry, ghostMat);
    this.ghostMesh.visible = false;
    this.scene.add(this.ghostMesh);

    const previewMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      roughness: 0.28,
      depthWrite: false
    });
    this.previewMesh = new THREE.InstancedMesh(
      this.dominoGeometry,
      previewMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewMesh.count = 0;
    this.previewMesh.visible = false;
    this.previewMesh.frustumCulled = false;
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_PREVIEW_INSTANCES; i++) {
      this.previewMesh.setColorAt(i, white);
    }
    this.previewMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.previewMesh);

    const highlightGeo = new THREE.BoxGeometry(DOMINO_W + 0.08, DOMINO_H + 0.08, DOMINO_D + 0.08);
    const highlightEdges = new THREE.EdgesGeometry(highlightGeo);
    this.highlightBox = new THREE.LineSegments(
      highlightEdges,
      new THREE.LineBasicMaterial({ color: 0x00f5d4 })
    );
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);
  }

  _initBallPool() {
    this.ballMeshes = [];
    this.ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 36, 36);
    // 搭配 IBL 環境貼圖的精品鏡面鍍鉻鋼球
    this.ballMat = new THREE.MeshPhysicalMaterial({
      color: 0xf1f5f9,
      metalness: 0.96,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.45
    });
  }

  _initControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.058;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.85;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 3.5;
    this.controls.maxDistance = 95;
    this.controls.target.set(0, 0.5, 0);

    // 使用者一旦開始手動操作鏡頭，立即中止自動補間，徹底避免拉扯與卡頓感
    this.controls.addEventListener('start', () => {
      this.cameraTween = null;
      this.userInteractingCamera = true;
    });
    this.controls.addEventListener('end', () => {
      this.userInteractingCamera = false;
    });
  }

  /**
   * 切換 3D 舞臺氛圍（霓虹深空 / 極簡白棚 / 質感木桌）並同步調整骨牌清漆質感與光源色溫
   */
  applyTheme(themeName) {
    document.body.dataset.theme = themeName;
    this.themeIndex = THEMES.indexOf(themeName);
    if (this.themeIndex < 0) this.themeIndex = 0;

    if (themeName === 'neon') {
      this.scene.background = new THREE.Color(0x050811);
      this.scene.fog = new THREE.FogExp2(0x050811, 0.0095);
      this.scene.environmentIntensity = 0.36;

      this.groundMat.map = this.darkGrainTex;
      this.groundMat.bumpMap = null;
      this.groundMat.color.setHex(0x526480);
      this.groundMat.roughness = 0.58;
      this.groundMat.metalness = 0.24;
      this.groundMat.envMapIntensity = 0.45;
      this.groundMat.needsUpdate = true;

      this.stageHalo.visible = true;
      this.haloMat.opacity = 0.42;
      this.gridHelper.visible = true;
      this.gridHelper.material.opacity = 0.16;
      this.dustPoints.visible = true;
      this.dustMat.color.setHex(0x7dd3fc);
      this.dustMat.opacity = 0.28;

      // 濃郁緞面壓克力烤漆質感（不刺眼、色相深邃飽滿）
      this.dominoMaterial.roughness = 0.26;
      this.dominoMaterial.metalness = 0.08;
      this.dominoMaterial.clearcoat = 0.62;
      this.dominoMaterial.clearcoatRoughness = 0.18;
      this.dominoMaterial.envMapIntensity = 0.58;

      this.hemiLight.color.setHex(0xc7d2fe);
      this.hemiLight.groundColor.setHex(0x0f172a);
      this.hemiLight.intensity = 0.26;
      this.dirLight.color.setHex(0xf8fafc);
      this.dirLight.intensity = 1.18;
      this.rimLightA.intensity = 0.38;
      this.rimLightB.intensity = 0.28;
      this.renderer.toneMappingExposure = 0.86;
    } else if (themeName === 'studio') {
      // 柔和霧灰白棚，不死白刺眼、陰影乾淨俐落
      this.scene.background = new THREE.Color(0xd5dce6);
      this.scene.fog = new THREE.FogExp2(0xd5dce6, 0.006);
      this.scene.environmentIntensity = 0.38;

      this.groundMat.map = this.studioGrainTex;
      this.groundMat.bumpMap = null;
      this.groundMat.color.setHex(0xdce3ec);
      this.groundMat.roughness = 0.90;
      this.groundMat.metalness = 0.02;
      this.groundMat.envMapIntensity = 0.25;
      this.groundMat.needsUpdate = true;

      this.stageHalo.visible = false;
      this.gridHelper.visible = true;
      this.gridHelper.material.opacity = 0.08;
      this.dustPoints.visible = false;

      // 溫潤象牙樹脂質感
      this.dominoMaterial.roughness = 0.32;
      this.dominoMaterial.metalness = 0.04;
      this.dominoMaterial.clearcoat = 0.45;
      this.dominoMaterial.clearcoatRoughness = 0.22;
      this.dominoMaterial.envMapIntensity = 0.50;

      this.hemiLight.color.setHex(0xf1f5f9);
      this.hemiLight.groundColor.setHex(0x94a3b8);
      this.hemiLight.intensity = 0.48;
      this.dirLight.color.setHex(0xfff7ed);
      this.dirLight.intensity = 1.15;
      this.rimLightA.intensity = 0.08;
      this.rimLightB.intensity = 0.06;
      this.renderer.toneMappingExposure = 0.88;
    } else if (themeName === 'wood') {
      // 沉穩深胡桃木＋溫暖電影側光
      this.scene.background = new THREE.Color(0x160e08);
      this.scene.fog = new THREE.FogExp2(0x160e08, 0.0082);
      this.scene.environmentIntensity = 0.34;

      this.groundMat.map = this.woodTextures.colorMap;
      this.groundMat.bumpMap = this.woodTextures.bumpMap;
      this.groundMat.bumpScale = 0.045;
      this.groundMat.color.setHex(0x9e7a58);
      this.groundMat.roughness = 0.64;
      this.groundMat.metalness = 0.04;
      this.groundMat.envMapIntensity = 0.38;
      this.groundMat.needsUpdate = true;

      this.stageHalo.visible = false;
      this.gridHelper.visible = false;
      this.dustPoints.visible = true;
      this.dustMat.color.setHex(0xfcd34d);
      this.dustMat.opacity = 0.22;

      // 溫潤霧光手工烤漆木質骨牌
      this.dominoMaterial.roughness = 0.38;
      this.dominoMaterial.metalness = 0.02;
      this.dominoMaterial.clearcoat = 0.30;
      this.dominoMaterial.clearcoatRoughness = 0.28;
      this.dominoMaterial.envMapIntensity = 0.45;

      this.hemiLight.color.setHex(0xfde68a);
      this.hemiLight.groundColor.setHex(0x27150a);
      this.hemiLight.intensity = 0.32;
      this.dirLight.color.setHex(0xffdfb8);
      this.dirLight.intensity = 1.28;
      this.rimLightA.intensity = 0.16;
      this.rimLightB.intensity = 0.14;
      this.renderer.toneMappingExposure = 0.85;
    }

    // 切換舞臺主題後重新維持目前選取的骨牌質感款式
    if (this.dominoStyle && this.dominoMaterial) {
      this.applyDominoStyle(this.dominoStyle);
    }
  }

  cycleTheme() {
    const next = THEMES[(this.themeIndex + 1) % THEMES.length];
    this.applyTheme(next);
    return next;
  }

  syncDominoColors(dominoes) {
    const count = Math.min(dominoes.length, MAX_DOMINOES);
    this.dominoMesh.count = count;
    for (let i = 0; i < count; i++) {
      this._dummyColor.set(dominoes[i].color);
      this.dominoMesh.setColorAt(i, this._dummyColor);
    }
    if (this.dominoMesh.instanceColor) {
      this.dominoMesh.instanceColor.needsUpdate = true;
    }
  }

  syncFromPhysics(physicsWorld, force = false) {
    const dominoes = physicsWorld.dominoes;
    const count = Math.min(dominoes.length, MAX_DOMINOES);
    let needsUpload = force || this.dominoMesh.count !== count;

    if (this.dominoMesh.count !== count) {
      this.dominoMesh.count = count;
    }

    for (let i = 0; i < count; i++) {
      const body = dominoes[i].body;
      // 略過靜止休眠且非強制更新的骨牌，大幅降低大陣列 CPU 負擔與卡頓
      if (!force && body.isSleeping()) continue;
      const t = body.translation();
      const r = body.rotation();
      this._dummyPos.set(t.x, t.y, t.z);
      this._dummyQuat.set(r.x, r.y, r.z, r.w);
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      this.dominoMesh.setMatrixAt(i, this._dummyMat);
      needsUpload = true;
    }
    if (needsUpload) {
      this.dominoMesh.instanceMatrix.needsUpdate = true;
    }

    const balls = physicsWorld.balls;
    while (this.ballMeshes.length < balls.length) {
      const m = new THREE.Mesh(this.ballGeo, this.ballMat);
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
      this.ballMeshes.push(m);
    }
    while (this.ballMeshes.length > balls.length) {
      const m = this.ballMeshes.pop();
      this.scene.remove(m);
    }
    for (let i = 0; i < balls.length; i++) {
      const t = balls[i].body.translation();
      this.ballMeshes[i].position.set(t.x, t.y, t.z);
    }
  }

  setGhostPreview(visible, x = 0, z = 0, yaw = 0, color = '#00f5d4') {
    this.ghostMesh.visible = visible;
    if (visible) {
      this.ghostMesh.position.set(x, DOMINO_H * 0.5, z);
      this.ghostMesh.rotation.set(0, yaw, 0);
      this.ghostMesh.material.color.set(color);
    }
  }

  setBatchPreview(items) {
    if (!items || items.length === 0) {
      this.previewMesh.visible = false;
      this.previewMesh.count = 0;
      return;
    }
    const count = Math.min(items.length, MAX_PREVIEW_INSTANCES);
    this.previewMesh.visible = true;
    this.previewMesh.count = count;
    const euler = new THREE.Euler();

    for (let i = 0; i < count; i++) {
      const item = items[i];
      this._dummyPos.set(item.x, DOMINO_H * 0.5, item.z);
      euler.set(0, item.yaw, 0);
      this._dummyQuat.setFromEuler(euler);
      this._dummyMat.compose(this._dummyPos, this._dummyQuat, this._dummyScale);
      this.previewMesh.setMatrixAt(i, this._dummyMat);
      this._dummyColor.set(item.color);
      this.previewMesh.setColorAt(i, this._dummyColor);
    }
    this.previewMesh.instanceMatrix.needsUpdate = true;
    if (this.previewMesh.instanceColor) {
      this.previewMesh.instanceColor.needsUpdate = true;
    }
  }

  setDominoHighlight(bodyOrNull, colorHex = 0x00f5d4) {
    if (!bodyOrNull) {
      this.highlightBox.visible = false;
      return;
    }
    const t = bodyOrNull.translation();
    const r = bodyOrNull.rotation();
    this.highlightBox.visible = true;
    this.highlightBox.position.set(t.x, t.y, t.z);
    this.highlightBox.quaternion.set(r.x, r.y, r.z, r.w);
    this.highlightBox.material.color.setHex(colorHex);
  }

  fitCameraToBlueprints(blueprints, topDown = false) {
    if (!blueprints || blueprints.length === 0) {
      this.tweenCamera(new THREE.Vector3(12, 13, 15), new THREE.Vector3(0, 0.5, 0));
      this._setShadowExtent(24);
      return;
    }

    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const bp of blueprints) {
      if (bp.x < minX) minX = bp.x;
      if (bp.x > maxX) maxX = bp.x;
      if (bp.z < minZ) minZ = bp.z;
      if (bp.z > maxZ) maxZ = bp.z;
    }

    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const spanX = Math.max(4, maxX - minX + 4);
    const spanZ = Math.max(4, maxZ - minZ + 4);
    const radius = Math.hypot(spanX, spanZ) * 0.5;

    this.dirLight.target.position.set(cx, 0, cz);
    this.dirLight.position.set(cx + 22, 34, cz + 20);
    this._setShadowExtent(radius * 1.15 + 6);

    const target = new THREE.Vector3(cx, 0.5, cz);
    if (topDown) {
      const height = Math.max(14, Math.max(spanX, spanZ) * 1.18);
      this.tweenCamera(new THREE.Vector3(cx, height, cz + height * 0.14), target);
    } else {
      const dist = Math.max(12, radius * 1.65);
      this.tweenCamera(
        new THREE.Vector3(cx + dist * 0.55, dist * 0.72, cz + dist * 0.78),
        target
      );
    }
  }

  tweenCamera(endPos, endTarget, durationMs = 700) {
    this.cameraTween = {
      startPos: this.camera.position.clone(),
      endPos: endPos.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: endTarget.clone(),
      startTime: performance.now(),
      duration: durationMs
    };
  }

  /**
   * 立即同步渲染一幀（供拍照擷取畫面使用，確保絕不黑屏）
   */
  renderNow() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  render(physicsWorld, dtSeconds = 1 / 60) {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, dtSeconds));

    // 柔和漂浮的環境微塵光點動態
    if (this.dustPoints && this.dustPoints.visible) {
      this.dustPoints.rotation.y = now * 0.000035;
      this.dustPoints.position.y = Math.sin(now * 0.0004) * 0.25;
    }

    if (this.cameraTween) {
      const t = Math.min(1, (now - this.cameraTween.startTime) / this.cameraTween.duration);
      // easeInOutCubic：起煞皆平滑，告別突然啟動或急煞感
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      this.camera.position.lerpVectors(this.cameraTween.startPos, this.cameraTween.endPos, ease);
      this.controls.target.lerpVectors(this.cameraTween.startTarget, this.cameraTween.endTarget, ease);
      if (t >= 1) this.cameraTween = null;
    } else if (
      this.followWavefront &&
      !this.userInteractingCamera &&
      physicsWorld &&
      physicsWorld.wavefrontPos &&
      now - physicsWorld.lastWavefrontUpdate < 1600
    ) {
      // 幀率無關指數阻尼平滑跟隨：同時平移 target 與 camera，保持觀察角度不晃動
      const wp = physicsWorld.wavefrontPos;
      const alpha = 1 - Math.exp(-4.2 * dt);
      const dx = (wp.x - this.controls.target.x) * alpha;
      const dz = (wp.z - this.controls.target.z) * alpha;
      this.controls.target.x += dx;
      this.controls.target.z += dz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
