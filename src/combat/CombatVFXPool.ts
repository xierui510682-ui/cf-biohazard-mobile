import * as THREE from 'three';
import type { QualityPreset, SurfaceMaterialType } from '@/types/game';
import { TextureFactory } from '@/core/TextureFactory';

interface ShellItem {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  floorY: number;
  life: number;
  maxLife: number;
  bounces: number;
}

interface SparkItem {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  gravity: number;
  baseScale: number;
  stretch: number;
  life: number;
  maxLife: number;
}

interface SplashItem {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  baseScale: number;
  life: number;
  maxLife: number;
}

interface DecalSlot {
  mesh: THREE.Mesh;
  active: boolean;
}

interface TracerSlot {
  line: THREE.Line;
  posAttr: THREE.BufferAttribute;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

const MAX_SHELL_POOL = 48;
const MAX_DECAL_POOL = 64;
const MAX_SPARK_POOL = 180;
const MAX_SPLASH_POOL = 128;
const MAX_TRACER_POOL = 16;

/**
 * 零 GC 分配对象池打击特效系统（Object Pool VFX）：
 * 1. 枪口动态星芒火光 + 实时照亮周围环境的枪口点光源
 * 2. 弹壳抛射对象池（InstancedMesh 物理弹跳与旋转）
 * 3. 持久弹孔贴花对象池（环形缓冲区，无 Z-fighting，区分金属/石材/木质材质）
 * 4. 金属火花与石尘木屑对象池（InstancedMesh 沿速度拉伸，高画质触发 Bloom 辉光）
 * 5. 生化模式专属绿色受击飞溅粒子池（以及团队模式红/金爆头打击粒子）
 * 6. 弹道射线对象池（原地更新顶点缓冲，零运行时分配）
 */
export class CombatVFXPool {
  private readonly scene: THREE.Scene;
  private readonly textures = new TextureFactory();

  // 1. Muzzle Flash (attached to viewmodel mount)
  private readonly muzzleGroup = new THREE.Group();
  private readonly muzzleLight: THREE.PointLight;
  private readonly muzzlePlanes: THREE.Mesh[] = [];
  private muzzleTimer = 0;
  private muzzleDuration = 0.055;

  // 2. Shell Casing Pool (InstancedMesh)
  private readonly shellMesh: THREE.InstancedMesh;
  private readonly shells: ShellItem[] = [];
  private shellCursor = 0;

  // 3. Persistent Bullet Hole Decals Pool (Ring Buffer)
  private readonly decalGroup = new THREE.Group();
  private readonly decalSlots: DecalSlot[] = [];
  private readonly decalMaterials: Record<'metal' | 'stone' | 'wood', THREE.MeshBasicMaterial>;
  private readonly decalGeo: THREE.PlaneGeometry;
  private decalCursor = 0;

  // 4. Metal Sparks & Surface Debris Pool (InstancedMesh)
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkItem[] = [];
  private sparkCursor = 0;

  // 5. Bio-Green Acid Splash & Hit Droplet Pool (InstancedMesh)
  private readonly splashMesh: THREE.InstancedMesh;
  private readonly splashes: SplashItem[] = [];
  private splashCursor = 0;

  // 6. Bullet Tracers Pool
  private readonly tracers: TracerSlot[] = [];
  private tracerCursor = 0;

  // Scratch math objects (zero per-frame allocations)
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpTarget = new THREE.Vector3();
  private readonly hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  private activeDecalLimit = MAX_DECAL_POOL;

  constructor(scene: THREE.Scene, muzzleAttachParent: THREE.Object3D) {
    this.scene = scene;

    // --- 1. Dynamic Muzzle Flash ---
    const flashTex = this.textures.createMuzzleFlashTexture();
    const flashMat = new THREE.MeshBasicMaterial({
      map: flashTex,
      color: 0xfff5cc,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const flashGeo = new THREE.PlaneGeometry(0.32, 0.32);
    const p1 = new THREE.Mesh(flashGeo, flashMat);
    const p2 = new THREE.Mesh(flashGeo, flashMat);
    p2.rotation.y = Math.PI / 2;
    const p3 = new THREE.Mesh(flashGeo, flashMat);
    p3.rotation.x = Math.PI / 2;
    this.muzzlePlanes.push(p1, p2, p3);
    this.muzzleGroup.add(p1, p2, p3);
    this.muzzleGroup.position.set(0.24, -0.185, -1.04);
    this.muzzleGroup.visible = false;

    this.muzzleLight = new THREE.PointLight(0xffb443, 0, 11, 1.6);
    this.muzzleLight.position.set(0.24, -0.12, -0.95);
    muzzleAttachParent.add(this.muzzleGroup);
    muzzleAttachParent.add(this.muzzleLight);

    // --- 2. Brass Shell Casing Pool ---
    const shellGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 0.036, 6);
    shellGeo.rotateZ(Math.PI / 2);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xf4c24d,
      roughness: 0.24,
      metalness: 0.92,
      emissive: 0x452b05,
      emissiveIntensity: 0.25,
    });
    this.shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELL_POOL);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_SHELL_POOL; i++) {
      this.shells.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        floorY: 0,
        life: 0,
        maxLife: 3.2,
        bounces: 0,
      });
      this.shellMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.shellMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.shellMesh);

    // --- 3. Persistent Bullet Hole Decals Pool ---
    this.decalGeo = new THREE.PlaneGeometry(0.19, 0.19);
    const makeDecalMat = (style: 'metal' | 'stone' | 'wood') =>
      new THREE.MeshBasicMaterial({
        map: this.textures.createBulletDecalTexture(style),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
    this.decalMaterials = {
      metal: makeDecalMat('metal'),
      stone: makeDecalMat('stone'),
      wood: makeDecalMat('wood'),
    };
    for (let i = 0; i < MAX_DECAL_POOL; i++) {
      const mesh = new THREE.Mesh(this.decalGeo, this.decalMaterials.metal);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.decalGroup.add(mesh);
      this.decalSlots.push({ mesh, active: false });
    }
    this.scene.add(this.decalGroup);

    // --- 4. Metal Sparks & Debris Pool (InstancedMesh) ---
    const sparkGeo = new THREE.BoxGeometry(0.018, 0.018, 0.12);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      toneMapped: false, // Allows HDR values > 1.0 to bloom vividly on High quality!
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARK_POOL);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_SPARK_POOL; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(1, 1, 1),
        gravity: 13.5,
        baseScale: 1,
        stretch: 1,
        life: 0,
        maxLife: 0.35,
      });
      this.sparkMesh.setMatrixAt(i, this.hiddenMatrix);
      this.sparkMesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.sparkMesh);

    // --- 5. Bio-Green Acid Splash & Hit Droplets Pool ---
    const splashGeo = new THREE.OctahedronGeometry(0.055, 0);
    const splashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, MAX_SPLASH_POOL);
    this.splashMesh.frustumCulled = false;
    this.splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_SPLASH_POOL; i++) {
      this.splashes.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(0.2, 2.2, 0.5),
        baseScale: 1,
        life: 0,
        maxLife: 0.45,
      });
      this.splashMesh.setMatrixAt(i, this.hiddenMatrix);
      this.splashMesh.setColorAt(i, new THREE.Color(0.2, 2.2, 0.5));
    }
    this.splashMesh.instanceMatrix.needsUpdate = true;
    if (this.splashMesh.instanceColor) this.splashMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.splashMesh);

    // --- 6. Zero-Allocation Bullet Tracer Pool ---
    for (let i = 0; i < MAX_TRACER_POOL; i++) {
      const positions = new Float32Array(6);
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      geo.setAttribute('position', posAttr);
      const mat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.85,
        toneMapped: false,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracers.push({ line, posAttr, mat, life: 0, maxLife: 0.065 });
    }
  }

  public applyQuality(preset: QualityPreset): void {
    this.activeDecalLimit = Math.min(MAX_DECAL_POOL, Math.max(8, preset.maxDecals));
    // Hide any decals beyond active budget when stepping down to Low/Medium
    for (let i = this.activeDecalLimit; i < MAX_DECAL_POOL; i++) {
      this.decalSlots[i].active = false;
      this.decalSlots[i].mesh.visible = false;
    }
    if (preset.maxShells === 0) {
      for (let i = 0; i < MAX_SHELL_POOL; i++) {
        this.shells[i].active = false;
        this.shellMesh.setMatrixAt(i, this.hiddenMatrix);
      }
      this.shellMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public clearSceneEffects(): void {
    for (let i = 0; i < MAX_DECAL_POOL; i++) {
      this.decalSlots[i].active = false;
      this.decalSlots[i].mesh.visible = false;
    }
    this.decalCursor = 0;

    for (let i = 0; i < MAX_SHELL_POOL; i++) {
      this.shells[i].active = false;
      this.shellMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.shellMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_SPARK_POOL; i++) {
      this.sparks[i].active = false;
      this.sparkMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_SPLASH_POOL; i++) {
      this.splashes[i].active = false;
      this.splashMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.splashMesh.instanceMatrix.needsUpdate = true;

    for (const t of this.tracers) {
      t.life = 0;
      t.line.visible = false;
    }
  }

  /**
   * 触发枪口动态星芒火光与瞬间光照
   */
  public triggerMuzzleFlash(isPistol: boolean): void {
    this.muzzleDuration = isPistol ? 0.06 : 0.048;
    this.muzzleTimer = this.muzzleDuration;
    this.muzzleGroup.visible = true;
    this.muzzleGroup.position.set(0.24, isPistol ? -0.2 : -0.185, isPistol ? -0.68 : -1.04);
    this.muzzleGroup.rotation.z = Math.random() * Math.PI * 2;
    const scale = (isPistol ? 0.85 : 1.0) * (0.78 + Math.random() * 0.48);
    this.muzzleGroup.scale.setScalar(scale);
    this.muzzleLight.intensity = isPistol ? 7.5 : 6.0;
  }

  /**
   * 从弹壳抛窗弹出旋转黄铜弹壳（对象池）
   */
  public spawnShellCasing(
    origin: THREE.Vector3,
    rightDir: THREE.Vector3,
    upDir: THREE.Vector3,
    forwardDir: THREE.Vector3,
    floorY: number,
    quality: QualityPreset
  ): void {
    if (quality.maxShells <= 0) return;
    const poolSize = Math.min(MAX_SHELL_POOL, quality.maxShells);
    const shell = this.shells[this.shellCursor % poolSize];
    this.shellCursor = (this.shellCursor + 1) % poolSize;

    shell.active = true;
    shell.pos.copy(origin);
    shell.vel
      .set(0, 0, 0)
      .addScaledVector(rightDir, 1.85 + Math.random() * 1.15)
      .addScaledVector(upDir, 1.35 + Math.random() * 0.85)
      .addScaledVector(forwardDir, -0.35 + Math.random() * 0.45);
    shell.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    shell.angVel.set(
      (Math.random() - 0.5) * 26,
      (Math.random() - 0.5) * 26,
      (Math.random() - 0.5) * 26
    );
    shell.floorY = floorY + 0.015;
    shell.maxLife = 3.0 + Math.random() * 1.2;
    shell.life = shell.maxLife;
    shell.bounces = 0;
  }

  /**
   * 发射池化弹道射线（零分配）
   */
  public spawnTracer(start: THREE.Vector3, end: THREE.Vector3, colorHex: number, quality: QualityPreset): void {
    if (!quality.tracerEnabled) return;
    const slot = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACER_POOL;

    const arr = slot.posAttr.array as Float32Array;
    arr[0] = start.x;
    arr[1] = start.y;
    arr[2] = start.z;
    arr[3] = end.x;
    arr[4] = end.y;
    arr[5] = end.z;
    slot.posAttr.needsUpdate = true;

    slot.mat.color.setHex(colorHex).multiplyScalar(1.6);
    slot.mat.opacity = 0.85;
    slot.maxLife = 0.062;
    slot.life = slot.maxLife;
    slot.line.visible = true;
  }

  /**
   * 命中地图表面：生成持久弹孔贴花 + 对应材质的金属火花 / 石尘 / 木屑
   */
  public spawnSurfaceImpact(
    point: THREE.Vector3,
    normal: THREE.Vector3,
    surface: SurfaceMaterialType,
    quality: QualityPreset
  ): void {
    // 1. Persistent Bullet Hole Decal
    const limit = Math.min(MAX_DECAL_POOL, this.activeDecalLimit);
    if (limit > 0) {
      const slot = this.decalSlots[this.decalCursor % limit];
      this.decalCursor = (this.decalCursor + 1) % limit;

      const matStyle = surface === 'stone' ? 'stone' : surface === 'wood' ? 'wood' : 'metal';
      slot.mesh.material = this.decalMaterials[matStyle];
      slot.mesh.position.copy(point).addScaledVector(normal, 0.012);
      this.tmpTarget.copy(slot.mesh.position).add(normal);
      slot.mesh.lookAt(this.tmpTarget);
      slot.mesh.rotateZ(Math.random() * Math.PI * 2);
      const s = 0.82 + Math.random() * 0.45;
      slot.mesh.scale.set(s, s, 1);
      slot.mesh.visible = true;
      slot.active = true;
    }

    if (!quality.impactParticles) return;

    // 2. Pooled Sparks / Stone Chips / Wood Splinters
    const budgetScale = quality.id === 'high' ? 1.0 : quality.id === 'medium' ? 0.65 : 0.35;
    const count = Math.max(3, Math.round((surface === 'metal' ? 11 : 7) * budgetScale));

    for (let i = 0; i < count; i++) {
      const item = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARK_POOL;

      item.active = true;
      item.pos.copy(point).addScaledVector(normal, 0.03);

      // Reflect/scatter outward along surface normal cone
      const spread = surface === 'metal' ? 0.88 : 0.65;
      this.tmpDir
        .copy(normal)
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * spread * 2,
            (Math.random() - 0.25) * spread * 2,
            (Math.random() - 0.5) * spread * 2
          )
        )
        .normalize();

      const speed =
        surface === 'metal'
          ? 4.2 + Math.random() * 5.8
          : 2.2 + Math.random() * 3.4;
      item.vel.copy(this.tmpDir).multiplyScalar(speed);

      if (surface === 'metal') {
        // Hot orange-gold HDR sparks (glows through UnrealBloom on High!)
        const hot = Math.random();
        item.color.setRGB(2.6 + hot * 0.9, 1.35 + hot * 0.9, 0.28 + hot * 0.35);
        item.gravity = 13.5;
        item.baseScale = 0.75 + Math.random() * 0.65;
        item.stretch = 2.0 + Math.random() * 1.4;
        item.maxLife = 0.22 + Math.random() * 0.22;
      } else if (surface === 'bio') {
        // Bio-crate sparks: mix metallic + glowing green bio sparks
        if (i % 2 === 0) {
          item.color.setRGB(0.35, 2.5, 0.65);
        } else {
          item.color.setRGB(2.4, 1.6, 0.35);
        }
        item.gravity = 11.0;
        item.baseScale = 0.85 + Math.random() * 0.6;
        item.stretch = 1.6;
        item.maxLife = 0.28 + Math.random() * 0.2;
      } else if (surface === 'stone') {
        item.color.setHex(0xd6b07c);
        item.gravity = 14.5;
        item.baseScale = 1.15 + Math.random() * 0.7;
        item.stretch = 0.55;
        item.maxLife = 0.32 + Math.random() * 0.24;
      } else {
        // Wood splinters
        item.color.setHex(0xb87e42);
        item.gravity = 12.5;
        item.baseScale = 1.1 + Math.random() * 0.6;
        item.stretch = 1.25;
        item.maxLife = 0.3 + Math.random() * 0.22;
      }
      item.life = item.maxLife;
    }
  }

  /**
   * 命中角色特效：
   * - 生化模式 / 生化幽灵：专属荧光毒绿液体受击飞溅粒子 + 酸液火花
   * - 团队模式：猩红打击粒子 + 爆头金色星火
   */
  public spawnTargetHitSplash(
    point: THREE.Vector3,
    isBioGreen: boolean,
    headshot: boolean,
    killed: boolean,
    quality: QualityPreset
  ): void {
    if (!quality.impactParticles) return;
    const budgetScale = quality.id === 'high' ? 1.0 : quality.id === 'medium' ? 0.68 : 0.4;
    const baseCount = killed ? 20 : headshot ? 15 : 10;
    const count = Math.max(4, Math.round(baseCount * budgetScale));

    for (let i = 0; i < count; i++) {
      const drop = this.splashes[this.splashCursor];
      this.splashCursor = (this.splashCursor + 1) % MAX_SPLASH_POOL;

      drop.active = true;
      drop.pos.copy(point);

      const theta = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.15) * Math.PI * 0.75;
      const spd = (killed ? 3.2 : 2.2) + Math.random() * (isBioGreen ? 4.4 : 3.2);
      drop.vel.set(
        Math.cos(theta) * Math.cos(elev) * spd,
        Math.sin(elev) * spd + 1.6,
        Math.sin(theta) * Math.cos(elev) * spd
      );

      if (isBioGreen) {
        // Vivid glowing bio-emerald & toxic lime HDR droplets
        const lime = Math.random();
        drop.color.setRGB(0.28 + lime * 0.6, 2.2 + lime * 1.1, 0.32 + lime * 0.25);
        drop.baseScale = (killed ? 1.35 : 1.0) * (0.65 + Math.random() * 0.95);
        drop.maxLife = 0.36 + Math.random() * 0.34;
      } else if (headshot && i % 3 === 0) {
        // Golden headshot glint
        drop.color.setRGB(2.8, 2.0, 0.45);
        drop.baseScale = 0.9 + Math.random() * 0.6;
        drop.maxLife = 0.26 + Math.random() * 0.2;
      } else {
        // Tactical crimson hit feedback
        drop.color.setRGB(1.9, 0.18, 0.24);
        drop.baseScale = 0.72 + Math.random() * 0.65;
        drop.maxLife = 0.28 + Math.random() * 0.22;
      }
      drop.life = drop.maxLife;
    }

    // Add extra neon bio sparks for crisp streak feedback on mutant hits
    if (isBioGreen) {
      const sparkCount = Math.max(3, Math.round((killed ? 10 : 5) * budgetScale));
      for (let i = 0; i < sparkCount; i++) {
        const s = this.sparks[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARK_POOL;
        s.active = true;
        s.pos.copy(point);
        s.vel.set(
          (Math.random() - 0.5) * 7.2,
          1.2 + Math.random() * 4.5,
          (Math.random() - 0.5) * 7.2
        );
        s.color.setRGB(0.45, 2.8, 0.55);
        s.gravity = 11.5;
        s.baseScale = 0.9 + Math.random() * 0.5;
        s.stretch = 1.75;
        s.maxLife = 0.26 + Math.random() * 0.22;
        s.life = s.maxLife;
      }
    }
  }

  public update(dt: number): void {
    // 1. Update dynamic muzzle flash
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleGroup.visible = false;
        this.muzzleLight.intensity = 0;
      } else {
        const ratio = this.muzzleTimer / this.muzzleDuration;
        this.muzzleLight.intensity = 6.5 * ratio;
      }
    }

    // 2. Update shell casings
    let shellDirty = false;
    for (let i = 0; i < MAX_SHELL_POOL; i++) {
      const sh = this.shells[i];
      if (!sh.active) continue;
      shellDirty = true;
      sh.life -= dt;
      if (sh.life <= 0) {
        sh.active = false;
        this.shellMesh.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }

      sh.vel.y -= 15.2 * dt;
      sh.pos.addScaledVector(sh.vel, dt);
      sh.rot.x += sh.angVel.x * dt;
      sh.rot.y += sh.angVel.y * dt;
      sh.rot.z += sh.angVel.z * dt;

      if (sh.pos.y < sh.floorY) {
        sh.pos.y = sh.floorY;
        if (Math.abs(sh.vel.y) > 0.45 && sh.bounces < 3) {
          sh.vel.y = -sh.vel.y * 0.42;
          sh.vel.x *= 0.65;
          sh.vel.z *= 0.65;
          sh.angVel.multiplyScalar(0.55);
          sh.bounces++;
        } else {
          sh.vel.set(0, 0, 0);
          sh.angVel.set(0, 0, 0);
        }
      }

      const fade = sh.life < 0.45 ? sh.life / 0.45 : 1.0;
      this.tmpQuat.setFromEuler(sh.rot);
      this.tmpScale.setScalar(fade);
      this.tmpMat4.compose(sh.pos, this.tmpQuat, this.tmpScale);
      this.shellMesh.setMatrixAt(i, this.tmpMat4);
    }
    if (shellDirty) {
      this.shellMesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Update sparks & debris
    let sparkDirty = false;
    for (let i = 0; i < MAX_SPARK_POOL; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      sparkDirty = true;
      sp.life -= dt;
      if (sp.life <= 0) {
        sp.active = false;
        this.sparkMesh.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }

      sp.vel.y -= sp.gravity * dt;
      sp.pos.addScaledVector(sp.vel, dt);

      const t = sp.life / sp.maxLife;
      const spd = sp.vel.length();
      if (spd > 0.05) {
        this.tmpDir.copy(sp.vel).divideScalar(spd);
        this.tmpTarget.copy(sp.pos).add(this.tmpDir);
        this.tmpMat4.lookAt(sp.pos, this.tmpTarget, this.tmpUp);
        this.tmpQuat.setFromRotationMatrix(this.tmpMat4);
      } else {
        this.tmpQuat.identity();
      }
      this.tmpScale.set(
        sp.baseScale * t,
        sp.baseScale * t,
        sp.baseScale * (0.4 + sp.stretch * Math.min(1.6, spd * 0.22)) * t
      );
      this.tmpMat4.compose(sp.pos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat4);
      this.sparkMesh.setColorAt(i, sp.color);
    }
    if (sparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }

    // 4. Update bio-green splashes & hit droplets
    let splashDirty = false;
    for (let i = 0; i < MAX_SPLASH_POOL; i++) {
      const dr = this.splashes[i];
      if (!dr.active) continue;
      splashDirty = true;
      dr.life -= dt;
      if (dr.life <= 0) {
        dr.active = false;
        this.splashMesh.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }

      dr.vel.y -= 13.8 * dt;
      dr.pos.addScaledVector(dr.vel, dt);

      const t = dr.life / dr.maxLife;
      const s = dr.baseScale * (0.25 + t * 0.95);
      this.tmpQuat.identity();
      this.tmpScale.set(s, s * 1.15, s);
      this.tmpPos.copy(dr.pos);
      this.tmpMat4.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.splashMesh.setMatrixAt(i, this.tmpMat4);
      this.splashMesh.setColorAt(i, dr.color);
    }
    if (splashDirty) {
      this.splashMesh.instanceMatrix.needsUpdate = true;
      if (this.splashMesh.instanceColor) this.splashMesh.instanceColor.needsUpdate = true;
    }

    // 5. Update tracers
    for (const tr of this.tracers) {
      if (tr.life <= 0) continue;
      tr.life -= dt;
      if (tr.life <= 0) {
        tr.line.visible = false;
      } else {
        tr.mat.opacity = (tr.life / tr.maxLife) * 0.85;
      }
    }
  }

  public dispose(): void {
    this.muzzlePlanes.forEach((m) => {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    this.muzzleGroup.removeFromParent();
    this.muzzleLight.removeFromParent();

    this.scene.remove(this.shellMesh);
    this.shellMesh.geometry.dispose();
    (this.shellMesh.material as THREE.Material).dispose();

    this.scene.remove(this.decalGroup);
    this.decalGeo.dispose();
    Object.values(this.decalMaterials).forEach((m) => m.dispose());

    this.scene.remove(this.sparkMesh);
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();

    this.scene.remove(this.splashMesh);
    this.splashMesh.geometry.dispose();
    (this.splashMesh.material as THREE.Material).dispose();

    for (const tr of this.tracers) {
      this.scene.remove(tr.line);
      tr.line.geometry.dispose();
      tr.mat.dispose();
    }

    this.textures.disposeAll();
  }
}
