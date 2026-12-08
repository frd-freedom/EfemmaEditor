import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WaifuModelId, WaifuPoseId } from '../types/studio';

export interface WaifuModelInfo {
  id: Exclude<WaifuModelId, 'custom'>;
  name: string;
  subtitle: string;
  url: string;
  isVrm0: boolean;
  armLowerDeg: number;
}

export const WAIFU_MODELS: WaifuModelInfo[] = [
  {
    id: 'reze',
    name: 'Reze 3D',
    subtitle: 'Desktop Companion · 3D',
    url: '/models/reze.glb',
    isVrm0: false,
    armLowerDeg: 43,
  },
  {
    id: 'seed-san',
    name: 'Seed-san 3D',
    subtitle: 'VRM 1.0 · Anime',
    url: '/models/seed-san.vrm',
    isVrm0: false,
    armLowerDeg: 72,
  },
  {
    id: 'vroid-girl',
    name: 'VRoid Girl 3D',
    subtitle: 'VRM · Companion',
    url: '/models/vroid-girl.vrm',
    isVrm0: true,
    armLowerDeg: 74,
  },
];

interface RigBoneRef {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
  restModelQuat: THREE.Quaternion;
  invRestModelQuat: THREE.Quaternion;
}

interface MorphBinding {
  mesh: THREE.Mesh;
  index: number;
}

interface LoadedCompanionRig {
  key: string;
  root: THREE.Group;
  armLowerDeg: number;
  seatY: number;
  hips: RigBoneRef | null;
  spine: RigBoneRef | null;
  chest: RigBoneRef | null;
  neck: RigBoneRef | null;
  head: RigBoneRef | null;
  leftUpperArm: RigBoneRef | null;
  rightUpperArm: RigBoneRef | null;
  leftLowerArm: RigBoneRef | null;
  rightLowerArm: RigBoneRef | null;
  leftUpperLegs: RigBoneRef[];
  rightUpperLegs: RigBoneRef[];
  leftLowerLegs: RigBoneRef[];
  rightLowerLegs: RigBoneRef[];
  leftFeet: RigBoneRef[];
  rightFeet: RigBoneRef[];
  extraTuckArms: RigBoneRef[];
  hairBones: RigBoneRef[];
  skirtBones: RigBoneRef[];
  blinkMorphs: MorphBinding[];
  mouthMorphs: MorphBinding[];
  smileMorphs: MorphBinding[];
  blushMorphs: MorphBinding[];
}

// Module-scope reusable math helpers (ZERO GC in per-frame render loop!)
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _qWorld = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _qLocalDelta = new THREE.Quaternion();
const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();
const _wp = new THREE.Vector3();

// Lightweight transparent WebGL buffer ONLY for the 3D Waifu (~425KB framebuffer!)
const WAIFU_CANVAS_W = 280;
const WAIFU_CANVAS_H = 380;

const gltfLoader = new GLTFLoader();

function getModelInfo(
  modelId: WaifuModelId,
  customUrl: string | null
): { url: string; isVrm0: boolean; armLowerDeg: number } | null {
  if (modelId === 'custom') {
    if (!customUrl) return null;
    return { url: customUrl, isVrm0: false, armLowerDeg: 66 };
  }
  const found = WAIFU_MODELS.find((m) => m.id === modelId) || WAIFU_MODELS[0];
  return { url: found.url, isVrm0: found.isVrm0, armLowerDeg: found.armLowerDeg };
}

/**
 * Lightweight preload trigger — hands off directly to the active Waifu3DStage
 * without holding duplicate ArrayBuffers in JS heap.
 */
export async function preloadWaifu3DModel(
  modelId: WaifuModelId,
  customUrl: string | null
): Promise<boolean> {
  const stage = getSharedWebGLMonitorStage();
  await stage.ensureModelReady(modelId, customUrl);
  return stage.hasActiveModel();
}

function makeRigBoneRef(bone: THREE.Object3D): RigBoneRef {
  const restLocalQuat = bone.quaternion.clone();
  const restModelQuat = new THREE.Quaternion();
  bone.getWorldQuaternion(restModelQuat);
  return {
    bone,
    restLocalQuat,
    restModelQuat,
    invRestModelQuat: restModelQuat.clone().invert(),
  };
}

function rotateBoneModelSpace(
  ref: RigBoneRef | null,
  rotX: number,
  rotY: number,
  rotZ: number
) {
  if (!ref) return;
  _euler.set(rotX, rotY, rotZ, 'YXZ');
  _qWorld.setFromEuler(_euler);
  _qTmp.copy(_qWorld).multiply(ref.restModelQuat);
  _qLocalDelta.copy(ref.invRestModelQuat).multiply(_qTmp);
  ref.bone.quaternion.copy(ref.restLocalQuat).multiply(_qLocalDelta);
}

function findBoneByAliases(
  byName: Map<string, THREE.Object3D>,
  byLower: Map<string, THREE.Object3D>,
  aliases: string[]
): THREE.Object3D | null {
  for (const name of aliases) {
    const exact = byName.get(name);
    if (exact) return exact;
    const low = byLower.get(name.toLowerCase());
    if (low) return low;
  }
  return null;
}

function findBonesByAliases(
  byName: Map<string, THREE.Object3D>,
  byLower: Map<string, THREE.Object3D>,
  aliases: string[]
): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  const seen = new Set<THREE.Object3D>();
  for (const name of aliases) {
    const obj = byName.get(name) || byLower.get(name.toLowerCase());
    if (obj && !seen.has(obj)) {
      seen.add(obj);
      found.push(obj);
    }
  }
  return found;
}

function isDescendant(node: THREE.Object3D, potentialAncestor: THREE.Object3D): boolean {
  let p = node.parent;
  while (p) {
    if (p === potentialAncestor) return true;
    p = p.parent;
  }
  return false;
}

/**
 * Frees ALL GPU geometries, materials, and textures of a loaded 3D model so switching models
 * never accumulates GPU RAM or causes Android Chrome OOM force-close.
 */
function disposeObjectTree(root: THREE.Object3D) {
  const disposedMats = new Set<THREE.Material>();
  const disposedTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      const anyMat = mat as unknown as Record<string, unknown>;
      for (const k of [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'emissiveMap',
        'alphaMap',
        'aoMap',
      ]) {
        const tex = anyMat[k] as THREE.Texture | undefined;
        if (tex && tex.isTexture && !disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    }
  });
}

function buildCompanionRig(
  key: string,
  gltfScene: THREE.Group,
  isVrm0: boolean,
  armLowerDeg: number
): LoadedCompanionRig {
  const root = new THREE.Group();
  const orientGroup = new THREE.Group();
  orientGroup.rotation.y = isVrm0 ? Math.PI : 0;
  orientGroup.add(gltfScene);
  root.add(orientGroup);

  // Bright luminous anime MeshLambertMaterial (zero extra texture RAM — reuses std.map as emissiveMap
  // so anime skin, hair, eyes, and clothes glow vividly like a Desktop Companion on an LCD monitor!)
  gltfScene.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const convertMat = (orig: THREE.Material): THREE.Material => {
      const std = orig as THREE.MeshStandardMaterial;
      const mName = (orig.name || '').toLowerCase();
      const isOverlay =
        mName.includes('blush') || mName.includes('cheek') || mName.includes('lens');
      const isDoubleSided =
        mName.includes('hair') ||
        mName.includes('skirt') ||
        mName.includes('buns') ||
        mName.includes('ribbon') ||
        mName.includes('coat') ||
        mName.includes('cloth') ||
        orig.side === THREE.DoubleSide;

      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.generateMipmaps = false;
        std.map.minFilter = THREE.LinearFilter;
        std.map.magFilter = THREE.LinearFilter;
      }

      // Free unused heavy PBR maps immediately for mobile GPU RAM savings
      std.normalMap?.dispose();
      std.roughnessMap?.dispose();
      std.metalnessMap?.dispose();
      std.aoMap?.dispose();

      const baseColor = std.color ? std.color.clone() : new THREE.Color(0xffffff);
      // Lift overly dark anime colors slightly so face/clothes stay vivid under screen lighting
      const lite = new THREE.MeshLambertMaterial({
        name: orig.name,
        color: baseColor,
        map: std.map || null,
        emissive: std.map ? new THREE.Color(0xffffff) : baseColor.clone(),
        emissiveMap: std.map || null,
        emissiveIntensity: 0.56,
        transparent: Boolean(
          orig.transparent || isOverlay || (std.opacity !== undefined && std.opacity < 0.99)
        ),
        opacity: std.opacity !== undefined ? std.opacity : 1,
        alphaTest: std.alphaTest || 0,
        depthWrite: isOverlay ? false : orig.depthWrite,
        side: isDoubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });

      orig.dispose();
      return lite;
    };

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertMat);
    } else if (mesh.material) {
      mesh.material = convertMat(mesh.material);
    }
  });

  // Normalize to exact consistent height (2.20 units) with bottom-center pivot at (0, 0, 0)
  root.updateMatrixWorld(true);
  _box.setFromObject(orientGroup);
  _box.getSize(_size);
  _box.getCenter(_center);

  const rawHeight = Math.max(0.2, _size.y);
  const normScale = 2.2 / rawHeight;
  orientGroup.scale.setScalar(normScale);
  orientGroup.position.set(
    -_center.x * normScale,
    -_box.min.y * normScale,
    -_center.z * normScale
  );
  root.updateMatrixWorld(true);

  const byName = new Map<string, THREE.Object3D>();
  const byLower = new Map<string, THREE.Object3D>();
  const hairList: THREE.Object3D[] = [];
  const skirtList: THREE.Object3D[] = [];

  const blinkMorphs: MorphBinding[] = [];
  const mouthMorphs: MorphBinding[] = [];
  const smileMorphs: MorphBinding[] = [];
  const blushMorphs: MorphBinding[] = [];

  orientGroup.traverse((obj) => {
    if (obj.name) {
      if (!byName.has(obj.name)) byName.set(obj.name, obj);
      const low = obj.name.toLowerCase();
      if (!byLower.has(low)) byLower.set(low, obj);

      if (
        (low.includes('hair') || obj.name.includes('髪')) &&
        !obj.name.includes('先') &&
        hairList.length < 10
      ) {
        hairList.push(obj);
      }
      if (
        (low.includes('skirt') || obj.name.includes('スカート')) &&
        skirtList.length < 8
      ) {
        skirtList.push(obj);
      }
    }

    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
      for (const [mKey, idx] of Object.entries(mesh.morphTargetDictionary)) {
        const kLow = mKey.toLowerCase();
        if (
          mKey === 'まばたき' ||
          kLow === 'eye_close' ||
          kLow === 'blink' ||
          kLow === 'fcl_eye_close'
        ) {
          blinkMorphs.push({ mesh, index: idx });
        } else if (
          mKey === 'あ' ||
          kLow === 'mouse_open' ||
          kLow === 'mouth_open' ||
          kLow === 'aa' ||
          kLow === 'fcl_mth_a'
        ) {
          mouthMorphs.push({ mesh, index: idx });
        } else if (
          mKey === '笑い' ||
          mKey === 'にっこり' ||
          kLow === 'eye_smile' ||
          kLow === 'fcl_eye_joy' ||
          kLow === 'happy'
        ) {
          smileMorphs.push({ mesh, index: idx });
        } else if (mKey === '照れ' || kLow === 'cheek' || kLow === 'blush') {
          blushMorphs.push({ mesh, index: idx });
        }
      }
    }
  });

  const makeRef = (obj: THREE.Object3D | null) => (obj ? makeRigBoneRef(obj) : null);

  const leftUpperLegObjs = findBonesByAliases(byName, byLower, [
    '左足D',
    '左足',
    'thighL',
    'thigh.L',
    'J_Bip_L_UpperLeg',
    'LeftUpperLeg',
    'mixamorigLeftUpLeg',
  ]);
  const rightUpperLegObjs = findBonesByAliases(byName, byLower, [
    '右足D',
    '右足',
    'thighR',
    'thigh.R',
    'J_Bip_R_UpperLeg',
    'RightUpperLeg',
    'mixamorigRightUpLeg',
  ]);
  const leftLowerLegObjs = findBonesByAliases(byName, byLower, [
    '左ひざD',
    '左ひざ',
    'shinL',
    'shin.L',
    'J_Bip_L_LowerLeg',
    'LeftLowerLeg',
    'mixamorigLeftLeg',
  ]);
  const rightLowerLegObjs = findBonesByAliases(byName, byLower, [
    '右ひざD',
    '右ひざ',
    'shinR',
    'shin.R',
    'J_Bip_R_LowerLeg',
    'RightLowerLeg',
    'mixamorigRightLeg',
  ]);
  const leftFootObjs = findBonesByAliases(byName, byLower, [
    '左足首D',
    '左足首',
    'footL',
    'foot.L',
    'J_Bip_L_Foot',
    'LeftFoot',
    'mixamorigLeftFoot',
  ]);
  const rightFootObjs = findBonesByAliases(byName, byLower, [
    '右足首D',
    '右足首',
    'footR',
    'foot.R',
    'J_Bip_R_Foot',
    'RightFoot',
    'mixamorigRightFoot',
  ]);
  const extraTuckArmObjs = findBonesByAliases(byName, byLower, [
    'robo_upper_armL',
    'robo_upper_armR',
  ]);

  const filterRootMost = (arr: THREE.Object3D[]) =>
    arr.filter((o) => !arr.some((other) => other !== o && isDescendant(o, other)));

  const hipsObj = findBoneByAliases(byName, byLower, [
    '腰',
    'センター',
    'hips',
    'J_Bip_C_Hips',
    'Hips',
    'mixamorigHips',
  ]);

  // Re-center horizontally on actual hips bone so asymmetric accessories (e.g. Seed-san backpack/arm)
  // never shift the character off-center in the 280x380 viewport!
  if (hipsObj) {
    hipsObj.getWorldPosition(_wp);
    if (Math.abs(_wp.x) > 0.08) {
      orientGroup.position.x -= _wp.x;
      orientGroup.position.z -= _wp.z;
      root.updateMatrixWorld(true);
    }
  }

  const leftUpperRoot = filterRootMost(leftUpperLegObjs);
  const rightUpperRoot = filterRootMost(rightUpperLegObjs);

  // Measure the EXACT seated underside height (hips/upper-leg Y - thigh radius) so her butt
  // always rests flush on the monitor bezel edge while her lower legs dangle cleanly below!
  let seatY = 1.16;
  const seatProbe = leftUpperRoot[0] || hipsObj;
  if (seatProbe) {
    seatProbe.getWorldPosition(_wp);
    if (_wp.y > 0.3 && _wp.y < 1.8) {
      seatY = _wp.y - 0.08;
    }
  }

  return {
    key,
    root,
    armLowerDeg,
    seatY,
    hips: makeRef(hipsObj),
    spine: makeRef(
      findBoneByAliases(byName, byLower, [
        '上半身',
        'spine',
        'J_Bip_C_Spine',
        'Spine',
        'mixamorigSpine',
      ])
    ),
    chest: makeRef(
      findBoneByAliases(byName, byLower, [
        '上半身2',
        'chest',
        'J_Bip_C_Chest',
        'Chest',
        'mixamorigSpine2',
      ])
    ),
    neck: makeRef(
      findBoneByAliases(byName, byLower, ['首', 'neck', 'J_Bip_C_Neck', 'Neck', 'mixamorigNeck'])
    ),
    head: makeRef(
      findBoneByAliases(byName, byLower, [
        '頭',
        'head_1',
        'head 1',
        'head',
        'J_Bip_C_Head',
        'Head',
        'mixamorigHead',
      ])
    ),
    leftUpperArm: makeRef(
      findBoneByAliases(byName, byLower, [
        '左腕',
        'upper_armL',
        'upper_arm.L',
        'J_Bip_L_UpperArm',
        'LeftUpperArm',
        'mixamorigLeftArm',
      ])
    ),
    rightUpperArm: makeRef(
      findBoneByAliases(byName, byLower, [
        '右腕',
        'upper_armR',
        'upper_arm.R',
        'J_Bip_R_UpperArm',
        'RightUpperArm',
        'mixamorigRightArm',
      ])
    ),
    leftLowerArm: makeRef(
      findBoneByAliases(byName, byLower, [
        '左ひじ',
        'forearmL',
        'forearm.L',
        'J_Bip_L_LowerArm',
        'LeftLowerArm',
        'mixamorigLeftForeArm',
      ])
    ),
    rightLowerArm: makeRef(
      findBoneByAliases(byName, byLower, [
        '右ひじ',
        'forearmR',
        'forearm.R',
        'J_Bip_R_LowerArm',
        'RightLowerArm',
        'mixamorigRightForeArm',
      ])
    ),
    leftUpperLegs: leftUpperRoot.map((b) => makeRigBoneRef(b)),
    rightUpperLegs: rightUpperRoot.map((b) => makeRigBoneRef(b)),
    leftLowerLegs: filterRootMost(leftLowerLegObjs).map((b) => makeRigBoneRef(b)),
    rightLowerLegs: filterRootMost(rightLowerLegObjs).map((b) => makeRigBoneRef(b)),
    leftFeet: filterRootMost(leftFootObjs).map((b) => makeRigBoneRef(b)),
    rightFeet: filterRootMost(rightFootObjs).map((b) => makeRigBoneRef(b)),
    extraTuckArms: extraTuckArmObjs.map((b) => makeRigBoneRef(b)),
    hairBones: hairList.map((b) => makeRigBoneRef(b)),
    skirtBones: skirtList.map((b) => makeRigBoneRef(b)),
    blinkMorphs,
    mouthMorphs,
    smileMorphs,
    blushMorphs,
  };
}

/**
 * Ultra-Lightweight Mobile-Safe Three.js 3D Waifu-ONLY Renderer.
 * Renders ONLY the 3D anime Desktop Companion onto a small transparent 280x380 WebGL buffer
 * with vibrant anime LCD lighting and exact seated-on-bezel geometry matching the reference video.
 */
export class Waifu3DStage {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private companionAnchor: THREE.Group;

  private activeRig: LoadedCompanionRig | null = null;
  private activeKey: string | null = null;
  private loadingKey: string | null = null;
  private failedKeys = new Set<string>();
  private available = false;
  private lastRenderedTime = -999;
  private lastRenderedPose: WaifuPoseId | null = null;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, WAIFU_CANVAS_W / WAIFU_CANVAS_H, 0.2, 20);
    this.camera.position.set(0, 1.32, 4.15);
    this.camera.lookAt(0, 1.24, 0);

    // Bright luminous anime 3-point lighting (crisp screen key + warm crimson bezel bounce + cool rim!)
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8d2b3a, 1.55);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff8f2, 1.35);
    key.position.set(1.8, 3.2, 4.5);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xbcd8ff, 0.72);
    rim.position.set(-2.6, 2.4, -1.8);
    this.scene.add(rim);

    this.companionAnchor = new THREE.Group();
    // Charming 3/4 angle facing right-forward toward the lyrics, just like the reference video!
    this.companionAnchor.rotation.y = 0.48;
    this.scene.add(this.companionAnchor);
  }

  private ensureRenderer(): boolean {
    if (this.renderer) return this.available;
    if (typeof document === 'undefined') return false;
    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        depth: true,
        stencil: false,
        powerPreference: 'low-power',
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(1);
      renderer.setSize(WAIFU_CANVAS_W, WAIFU_CANVAS_H, false);
      this.renderer = renderer;
      this.available = true;
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }

  public hasActiveModel(): boolean {
    return this.activeRig !== null;
  }

  public isLoading(): boolean {
    return this.loadingKey !== null;
  }

  /**
   * Returns the exact vertical fraction (0..1 from top of the waifu sprite canvas)
   * that corresponds to the bezel contact point (seated butt/thighs for sitting, shoes for standing).
   */
  public getAnchorCanvasFrac(pose: WaifuPoseId): number {
    return pose === 'sitting' ? 0.545 : 0.91;
  }

  public unloadModel() {
    this.loadingKey = null;
    this.unloadActiveRig();
  }

  private unloadActiveRig() {
    if (!this.activeRig) return;
    this.companionAnchor.remove(this.activeRig.root);
    disposeObjectTree(this.activeRig.root);
    this.activeRig = null;
    this.activeKey = null;
    this.lastRenderedTime = -999;
  }

  private loadModelAsync(modelId: WaifuModelId, customUrl: string | null): Promise<void> {
    const info = getModelInfo(modelId, customUrl);
    if (!info) return Promise.resolve();
    const key = `${modelId}:${info.url}`;

    if (this.activeKey === key && this.activeRig) {
      return Promise.resolve();
    }
    if (this.loadingKey === key || this.failedKeys.has(key)) {
      return Promise.resolve();
    }

    // Free previous model BEFORE loading next one to keep peak Android RAM tiny!
    this.unloadActiveRig();
    this.loadingKey = key;

    return new Promise<void>((resolve) => {
      gltfLoader.load(
        info.url,
        (gltf) => {
          if (this.loadingKey !== key) {
            disposeObjectTree(gltf.scene);
            resolve();
            return;
          }
          const parserJson = (
            gltf.parser as unknown as {
              json?: { extensions?: { VRM?: unknown; VRMC_vrm?: unknown } };
            }
          )?.json;
          const resolvedIsVrm0 =
            modelId === 'custom'
              ? Boolean(parserJson?.extensions?.VRM && !parserJson?.extensions?.VRMC_vrm)
              : info.isVrm0;
          const rig = buildCompanionRig(key, gltf.scene, resolvedIsVrm0, info.armLowerDeg);
          this.activeRig = rig;
          this.activeKey = key;
          this.loadingKey = null;
          this.companionAnchor.add(rig.root);
          this.lastRenderedTime = -999;
          resolve();
        },
        undefined,
        (err) => {
          console.warn('[Waifu3DStage] Failed loading 3D companion:', key, err);
          if (this.loadingKey === key) this.loadingKey = null;
          this.failedKeys.add(key);
          resolve();
        }
      );
    });
  }

  public async ensureModelReady(
    modelId: WaifuModelId,
    customUrl: string | null
  ): Promise<void> {
    if (!this.ensureRenderer()) return;
    await this.loadModelAsync(modelId, customUrl);
  }

  private animateCompanion(
    rig: LoadedCompanionRig,
    timeSec: number,
    beat: number,
    pose: WaifuPoseId,
    isTypingLyric: boolean
  ) {
    const isSitting = pose === 'sitting';

    // Calibrated framing: for sitting, seatY ALWAYS projects to canvasY = 54.5%
    // so her butt/thighs rest FLUSH ON THE MONITOR BEZEL while her lower legs dangle below!
    if (isSitting) {
      const lookY = rig.seatY + 0.10;
      this.camera.position.set(0.08, lookY + 0.14, 4.18);
      this.camera.lookAt(0, lookY, 0);
      this.companionAnchor.rotation.y = 0.46;
      rig.root.position.set(0, beat * 0.008, 0);
    } else {
      this.camera.position.set(0, 1.15, 4.75);
      this.camera.lookAt(0, 1.08, 0);
      this.companionAnchor.rotation.y = 0.28;
      rig.root.position.set(Math.sin(timeSec * 1.1) * 0.012, beat * 0.012, 0);
    }

    // Organic, non-robotic easing helper: lingers softly near each side like a real anime girl vibing to music
    const softWave = (phase: number): number => {
      const s = Math.sin(phase);
      return Math.sign(s) * Math.pow(Math.abs(s), 0.82);
    };

    // Primary head-sway rhythm (layered organic harmonics so it NEVER feels like a stiff mechanical metronome!)
    const headCycle = timeSec * 1.75;
    const headTiltRaw = softWave(headCycle) * 0.85 + Math.sin(headCycle * 0.47 + 0.8) * 0.15;
    const neckLead = softWave(headCycle + 0.24) * 0.85 + Math.sin(headCycle * 0.47 + 1.0) * 0.15;
    const bodyWhisper = Math.sin(headCycle + 0.45);
    const breath = Math.sin(timeSec * 1.95) * 0.018 + Math.sin(timeSec * 0.95) * 0.008;

    // Grounded, calm, relaxed torso & hips (subtle breathing + tiny natural counterbalance only —
    // keeping the main expressive sway focused clearly on her HEAD just like the reference video!)
    rotateBoneModelSpace(
      rig.hips,
      isSitting ? -0.05 : 0,
      bodyWhisper * 0.02,
      bodyWhisper * 0.012
    );
    rotateBoneModelSpace(
      rig.spine,
      (isSitting ? -0.04 : 0) + breath * 0.75 + beat * 0.012,
      bodyWhisper * 0.025,
      bodyWhisper * 0.028
    );
    rotateBoneModelSpace(
      rig.chest,
      breath * 0.95 - beat * 0.01,
      bodyWhisper * 0.025,
      bodyWhisper * 0.032
    );

    // STAR OF THE ANIMATION: Expressive, fluid, silky left-right head tilt & sway!
    // Smooth side-to-side head roll + soft natural dip through the middle + subtle curious gaze turn
    const headRoll = headTiltRaw * 0.26;
    const headDip = Math.cos(headCycle * 2.0 - 0.25) * 0.032 - beat * 0.03;
    const headPitch = 0.05 + breath * 0.6 + headDip;
    const headYaw =
      headTiltRaw * 0.13 + Math.sin(timeSec * 0.58 - 0.5) * 0.09 - 0.11;

    // Neck leads slightly ahead of the head for ultra-natural, fluid anime motion!
    rotateBoneModelSpace(
      rig.neck,
      headPitch * 0.35,
      headYaw * 0.35,
      neckLead * 0.095
    );
    rotateBoneModelSpace(
      rig.head,
      headPitch * 0.65,
      headYaw * 0.65,
      headRoll * 0.72
    );

    // Calm, relaxed hands resting naturally beside her hips/bezel edge (NEVER raised, never stiff!)
    const lowerRad = THREE.MathUtils.degToRad(rig.armLowerDeg);
    const shoulderFollow = bodyWhisper * 0.026;

    const lArmZ = -lowerRad - 0.07 + shoulderFollow;
    const lArmX = (isSitting ? 0.15 : 0.03) + breath * 0.45 + shoulderFollow * 0.4;
    const lArmY = 0.06 + shoulderFollow * 0.5;
    rotateBoneModelSpace(rig.leftUpperArm, lArmX, lArmY, lArmZ);
    rotateBoneModelSpace(
      rig.leftLowerArm,
      -0.32 + breath * 0.35,
      0.18,
      0.08 - shoulderFollow * 0.5
    );

    const rArmZ = lowerRad + 0.07 + shoulderFollow;
    const rArmX = (isSitting ? 0.15 : 0.03) + breath * 0.45 - shoulderFollow * 0.4;
    const rArmY = -0.06 + shoulderFollow * 0.5;
    rotateBoneModelSpace(rig.rightUpperArm, rArmX, rArmY, rArmZ);
    rotateBoneModelSpace(
      rig.rightLowerArm,
      -0.32 + breath * 0.35,
      -0.18,
      -0.08 - shoulderFollow * 0.5
    );

    // Gently tuck extra backpack/robotic arm down out of the lyrics if the model has one (e.g. Seed-san)
    for (const extraArm of rig.extraTuckArms) {
      rotateBoneModelSpace(extraArm, 0.35, -0.4, -1.28 + breath * 0.3);
    }

    if (isSitting) {
      // Relaxed, lazy, fluid dangling legs gently swinging with soft ankle follow-through
      const legPhase = timeSec * 1.45;
      const swingL =
        softWave(legPhase) * 0.14 + Math.sin(legPhase * 0.5 + 0.7) * 0.035 + beat * 0.04;
      const swingR =
        softWave(legPhase + Math.PI * 0.92) * 0.14 +
        Math.sin(legPhase * 0.5 + 2.1) * 0.035 -
        beat * 0.03;
      const footLagL = Math.sin(legPhase - 0.7) * 0.14;
      const footLagR = Math.sin(legPhase + Math.PI * 0.92 - 0.7) * 0.14;

      for (const leg of rig.leftUpperLegs) {
        rotateBoneModelSpace(leg, -1.52 + swingL * 0.05, -0.05, -0.045);
      }
      for (const leg of rig.rightUpperLegs) {
        rotateBoneModelSpace(leg, -1.52 + swingR * 0.05, 0.05, 0.045);
      }
      for (const shin of rig.leftLowerLegs) {
        rotateBoneModelSpace(shin, 1.45 + swingL, 0, 0.015);
      }
      for (const shin of rig.rightLowerLegs) {
        rotateBoneModelSpace(shin, 1.45 + swingR, 0, -0.015);
      }
      for (const foot of rig.leftFeet) {
        rotateBoneModelSpace(foot, 0.18 + footLagL, 0, 0);
      }
      for (const foot of rig.rightFeet) {
        rotateBoneModelSpace(foot, 0.18 + footLagR, 0, 0);
      }
    } else {
      const shift = bodyWhisper * 0.025;
      for (const leg of rig.leftUpperLegs) {
        rotateBoneModelSpace(leg, -0.02 + shift * 0.4, 0.04, 0.03 + shift * 0.25);
      }
      for (const leg of rig.rightUpperLegs) {
        rotateBoneModelSpace(leg, 0.02 - shift * 0.4, -0.04, -0.03 + shift * 0.25);
      }
      for (const shin of rig.leftLowerLegs) {
        rotateBoneModelSpace(shin, 0.05, 0, 0);
      }
      for (const shin of rig.rightLowerLegs) {
        rotateBoneModelSpace(shin, 0.04, 0, 0);
      }
    }

    // Silky hair follow-through lagging gently behind the head tilt!
    for (let i = 0; i < rig.hairBones.length; i++) {
      const hairLag = softWave(headCycle - 0.55 - i * 0.14) * (0.11 + beat * 0.025);
      rotateBoneModelSpace(rig.hairBones[i], hairLag * 0.28, 0, hairLag);
    }
    for (let i = 0; i < rig.skirtBones.length; i++) {
      rotateBoneModelSpace(
        rig.skirtBones[i],
        isSitting ? -0.68 : breath * 0.6,
        0,
        bodyWhisper * 0.025
      );
    }

    // Morph targets: natural blinking, gentle smile, blush, singing lip-sync
    const blinkCycle = timeSec % 3.6;
    const blinkVal =
      blinkCycle > 3.4 ? Math.sin(((blinkCycle - 3.4) / 0.2) * Math.PI) : 0;
    for (const m of rig.blinkMorphs) {
      if (m.mesh.morphTargetInfluences) m.mesh.morphTargetInfluences[m.index] = blinkVal;
    }

    const smileVal = Math.min(0.65, 0.22 + Math.abs(headTiltRaw) * 0.12 + beat * 0.08);
    for (const m of rig.smileMorphs) {
      if (m.mesh.morphTargetInfluences) m.mesh.morphTargetInfluences[m.index] = smileVal;
    }

    for (const m of rig.blushMorphs) {
      if (m.mesh.morphTargetInfluences) m.mesh.morphTargetInfluences[m.index] = 0.38;
    }

    const singWave = isTypingLyric
      ? Math.min(0.62, Math.max(0, Math.sin(timeSec * 14.5) * 0.45 + 0.3) * (0.35 + beat * 0.45))
      : 0;
    for (const m of rig.mouthMorphs) {
      if (m.mesh.morphTargetInfluences) m.mesh.morphTargetInfluences[m.index] = singWave;
    }
  }

  public renderWaifuSprite(
    modelId: WaifuModelId,
    customUrl: string | null,
    pose: WaifuPoseId,
    timeSec: number,
    beat: number,
    isTypingLyric: boolean
  ): HTMLCanvasElement | null {
    if (!this.ensureRenderer() || !this.renderer) return null;

    const info = getModelInfo(modelId, customUrl);
    if (!info) return null;
    const targetKey = `${modelId}:${info.url}`;

    if (this.activeKey !== targetKey) {
      void this.loadModelAsync(modelId, customUrl);
    }

    if (!this.activeRig) return null;

    // Silky 60fps during playback and 0fps while paused!
    const deltaT = Math.abs(timeSec - this.lastRenderedTime);
    if (deltaT >= 0.014 || this.lastRenderedPose !== pose || this.lastRenderedTime < 0) {
      this.animateCompanion(this.activeRig, timeSec, beat, pose, isTypingLyric);
      this.renderer.render(this.scene, this.camera);
      this.lastRenderedTime = timeSec;
      this.lastRenderedPose = pose;
    }

    return this.renderer.domElement;
  }

  public dispose() {
    this.unloadActiveRig();
    this.renderer?.dispose();
    this.renderer = null;
    this.available = false;
  }
}

let sharedWaifuStage: Waifu3DStage | null = null;

export function getSharedWebGLMonitorStage(): Waifu3DStage {
  if (!sharedWaifuStage) {
    sharedWaifuStage = new Waifu3DStage();
  }
  return sharedWaifuStage;
}
