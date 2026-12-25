import * as THREE from 'three';
import { buildLoadoutForMode, WEAPON_CATALOG } from '@/config/weapons';
import { CombatVFXPool } from './CombatVFXPool';
import type {
  BioLmgChoice,
  CombatTarget,
  GameModeId,
  PlayerForm,
  QualityPreset,
  RifleChoice,
  SurfaceMaterialType,
  WeaponBarSlotView,
  WeaponConfig,
  WeaponSlot,
} from '@/types/game';
import type { CollisionWorld } from '@/physics/CollisionWorld';
import type { TargetEntityManager } from './TargetEntityManager';
import type { AudioManager } from '@/core/AudioManager';
import type { EventBus } from '@/core/EventBus';

interface AmmoState {
  inMag: number;
  reserve: number;
}

export interface WeaponHUDInfo {
  slot: WeaponSlot;
  id: string;
  name: string;
  shortName: string;
  inMag: number;
  magazineSize: number;
  reserve: number;
  isReloading: boolean;
  reloadProgress: number;
  isMelee: boolean;
  isBioClaw: boolean;
  isGhostHunter: boolean;
  supportsHeavySlash: boolean;
  spreadPx: number;
  burstShotIndex: number;
  barSlots: WeaponBarSlotView[];
}

export interface WeaponHitReport {
  target: CombatTarget;
  weapon: WeaponConfig;
  damage: number;
  headshot: boolean;
  killed: boolean;
  permanentKill: boolean;
  heavyAttack: boolean;
}

/**
 * 经典 CF 第一人称 3D 武器与弹道系统：
 * - 完整 7 套 3D 武器模型：AK-47、M4A1、加特林（六管旋转）、RPK（盘龙弹鼓）、沙漠之鹰、尼泊尔军刀、双持尼泊尔（幽灵猎手）与生化利爪
 * - 真实还原 CF 前 3 发精准点射 + 第 4~10 发上扬 + 顶部 T 字形左右扫射弹道与动态准星
 * - 支持 1/2/3/4/Q（切回上一把武器）以及移动端底部武器栏直点切换
 * - 支持尼泊尔军刀 & 双持尼泊尔左键轻击 / 右键重击，以及生化模式子弹击退与减速
 */
export class WeaponSystem {
  public readonly vfx: CombatVFXPool;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly audio: AudioManager;
  private readonly events: EventBus;

  private readonly viewmodelRoot = new THREE.Group();
  private readonly weaponModels = new Map<string, THREE.Group>();
  private gatlingBarrelCluster: THREE.Group | null = null;
  private gatlingSpinSpeed = 0;

  private loadout: WeaponConfig[] = [];
  private ammoMap = new Map<string, AmmoState>();
  private activeSlot: WeaponSlot = 0;
  private previousSlot: WeaponSlot = 2; // Q quick-switch defaults to Kukri
  private playerForm: PlayerForm = 'human';

  private fireCooldown = 0;
  private semiAutoReleased = true;
  private heavyReleased = true;
  private reloadTimer = 0;
  private isReloading = false;
  private equipProgress = 1;
  private recoilKick = 0;
  private slashAnim = 0;
  private slashHeavy = false;
  private slashSide = 1;
  private swayTime = 0;
  private currentFov = 75;

  // Authentic CF T-pattern burst tracking
  private burstShotIndex = 0;
  private timeSinceLastShot = 1;
  private spreadBloom = 0;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpMuzzleWorld = new THREE.Vector3();
  private readonly tmpEjectWorld = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    audio: AudioManager,
    events: EventBus
  ) {
    this.camera = camera;
    this.audio = audio;
    this.events = events;

    this.camera.add(this.viewmodelRoot);
    this.buildAllWeaponModels();

    this.vfx = new CombatVFXPool(scene, this.viewmodelRoot);
    this.configureLoadout('tdm', 'ak47_fire', 'gatling_inferno');
  }

  public configureLoadout(
    mode: GameModeId,
    preferredRifle: RifleChoice,
    preferredBioLmg: BioLmgChoice
  ): void {
    this.loadout = buildLoadoutForMode(mode, preferredRifle, preferredBioLmg);
    this.ammoMap.clear();

    for (const w of Object.values(WEAPON_CATALOG)) {
      this.ammoMap.set(w.id, { inMag: w.magazineSize, reserve: w.reserveAmmo });
    }

    this.playerForm = 'human';
    this.isReloading = false;
    this.reloadTimer = 0;
    this.activeSlot = 0;
    this.previousSlot = 2;
    this.equipProgress = 0;
    this.burstShotIndex = 0;
    this.spreadBloom = 0;
    this.syncVisibleModel();
  }

  public refillAllAmmo(): void {
    for (const w of this.loadout) {
      this.ammoMap.set(w.id, { inMag: w.magazineSize, reserve: w.reserveAmmo });
    }
    this.isReloading = false;
    this.reloadTimer = 0;
  }

  public setPlayerForm(form: PlayerForm): void {
    this.playerForm = form;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.equipProgress = 0;
    this.burstShotIndex = 0;

    if (form === 'human') {
      for (const w of this.loadout) {
        this.ammoMap.set(w.id, { inMag: w.magazineSize, reserve: w.reserveAmmo });
      }
      this.activeSlot = 0;
    }
    this.syncVisibleModel();
  }

  public getCurrentWeapon(): WeaponConfig {
    if (this.playerForm === 'ghost_hunter') return WEAPON_CATALOG.dual_kukri_hunter;
    if (this.playerForm === 'bio_mutant') return WEAPON_CATALOG.bio_terminator_claws;
    return this.loadout[this.activeSlot] ?? this.loadout[0];
  }

  public isCurrentWeaponMelee(): boolean {
    const cat = this.getCurrentWeapon().category;
    return cat === 'melee' || cat === 'dual_kukri' || cat === 'bio_claw';
  }

  public switchSlot(action: WeaponSlot | 'prev' | 'next'): void {
    if (this.playerForm !== 'human') return;

    let targetSlot: WeaponSlot = this.activeSlot;
    if (action === 'prev') {
      targetSlot = this.previousSlot !== this.activeSlot ? this.previousSlot : ((this.activeSlot + 1) % 4 as WeaponSlot);
    } else if (action === 'next') {
      targetSlot = ((this.activeSlot + 1) % this.loadout.length) as WeaponSlot;
    } else {
      targetSlot = action;
    }

    if (targetSlot === this.activeSlot || !this.loadout[targetSlot]) return;
    this.previousSlot = this.activeSlot;
    this.activeSlot = targetSlot;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.equipProgress = 0;
    this.burstShotIndex = 0;
    this.audio.playSwitchWeapon();
    this.syncVisibleModel();
  }

  public startReload(): void {
    const w = this.getCurrentWeapon();
    if (this.isCurrentWeaponMelee() || this.isReloading) return;
    const ammo = this.ammoMap.get(w.id);
    if (!ammo || ammo.inMag >= w.magazineSize || ammo.reserve <= 0) return;

    this.isReloading = true;
    this.reloadTimer = w.reloadTime;
    this.burstShotIndex = 0;
    this.audio.playReload();
  }

  public getWeaponBarSlots(): WeaponBarSlotView[] {
    if (this.playerForm === 'ghost_hunter') {
      return [
        {
          slot: 2,
          keyHint: '猎手',
          id: 'dual_kukri_hunter',
          shortName: '双持尼泊尔',
          ammoLabel: '左轻/右重',
          active: true,
        },
      ];
    }
    if (this.playerForm === 'bio_mutant') {
      return [
        {
          slot: 2,
          keyHint: '生化',
          id: 'bio_terminator_claws',
          shortName: '生化利爪',
          ammoLabel: '近战撕裂',
          active: true,
        },
      ];
    }

    return this.loadout.map((w, idx) => {
      const ammo = this.ammoMap.get(w.id) ?? { inMag: 0, reserve: 0 };
      const isMelee = w.category === 'melee';
      return {
        slot: idx as WeaponSlot,
        keyHint: String(idx + 1),
        id: w.id,
        shortName: w.shortName,
        ammoLabel: isMelee ? '近战' : `${ammo.inMag}/${ammo.reserve}`,
        active: idx === this.activeSlot,
      };
    });
  }

  public getHUDInfo(): WeaponHUDInfo {
    const w = this.getCurrentWeapon();
    const ammo = this.ammoMap.get(w.id) ?? { inMag: 0, reserve: 0 };
    const isMelee = this.isCurrentWeaponMelee();

    return {
      slot: w.slot,
      id: w.id,
      name: w.name,
      shortName: w.shortName,
      inMag: ammo.inMag,
      magazineSize: w.magazineSize,
      reserve: ammo.reserve,
      isReloading: this.isReloading,
      reloadProgress: this.isReloading ? 1 - this.reloadTimer / w.reloadTime : 0,
      isMelee,
      isBioClaw: w.category === 'bio_claw',
      isGhostHunter: this.playerForm === 'ghost_hunter',
      supportsHeavySlash: Boolean(w.heavyDamage),
      spreadPx: Math.round(9 + this.spreadBloom * 540),
      burstShotIndex: this.burstShotIndex,
      barSlots: this.getWeaponBarSlots(),
    };
  }

  public update(params: {
    dt: number;
    fireInput: boolean;
    aimInput: boolean;
    heavyAttackInput: boolean;
    isMobileControl: boolean;
    isMoving: boolean;
    isCrouching: boolean;
    isWalking: boolean;
    isAirborne: boolean;
    playerFeetY: number;
    isBioMode: boolean;
    world: CollisionWorld;
    targets: TargetEntityManager;
    resolveSurface: (tag?: string) => SurfaceMaterialType;
    isHostile: (t: CombatTarget) => boolean;
    onHitTarget: (report: WeaponHitReport) => void;
    onRecoil: (pitch: number, yaw: number) => void;
    quality: QualityPreset;
  }): void {
    const { dt } = params;
    const w = this.getCurrentWeapon();
    const ammo = this.ammoMap.get(w.id)!;
    const isMelee = this.isCurrentWeaponMelee();

    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.equipProgress < 1) this.equipProgress = Math.min(1, this.equipProgress + dt * 5.2);
    if (this.slashAnim > 0) this.slashAnim = Math.max(0, this.slashAnim - dt * (this.slashHeavy ? 3.2 : 5.0));
    this.recoilKick *= Math.exp(-15 * dt);

    // Burst reset after brief tap-pause (rewards classic CF 2~3 shot tap-bursting!)
    this.timeSinceLastShot += dt;
    if (this.timeSinceLastShot > 0.27 && this.burstShotIndex > 0) {
      this.burstShotIndex = Math.max(0, this.burstShotIndex - dt * 28);
      if (this.burstShotIndex < 0.15) this.burstShotIndex = 0;
    }

    // Gatling 6-barrel spin animation
    if (this.gatlingBarrelCluster) {
      const targetSpin = w.id === 'gatling_inferno' && params.fireInput && !this.isReloading ? 26 : 0;
      this.gatlingSpinSpeed = THREE.MathUtils.lerp(this.gatlingSpinSpeed, targetSpin, Math.min(1, dt * 10));
      if (this.gatlingSpinSpeed > 0.05) {
        this.gatlingBarrelCluster.rotation.z += this.gatlingSpinSpeed * dt;
      }
    }

    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const needed = w.magazineSize - ammo.inMag;
        const load = Math.min(needed, ammo.reserve);
        ammo.inMag += load;
        ammo.reserve -= load;
        this.isReloading = false;
      }
    }

    // Dynamic CF crosshair spread calculation
    const burstFactor = Math.min(1, Math.max(0, this.burstShotIndex - w.accurateShots) / 8);
    const moveFactor = params.isAirborne ? 1.85 : params.isMoving && !params.isWalking ? 1.0 : 0.0;
    const stanceMult = params.isCrouching ? 0.56 : params.isWalking ? 0.72 : 1.0;
    const adsMult = params.aimInput && !isMelee ? 0.45 : 1.0;
    const targetSpread =
      (w.baseSpread + w.spraySpread * burstFactor + w.moveSpread * moveFactor) * stanceMult * adsMult;
    this.spreadBloom = THREE.MathUtils.lerp(this.spreadBloom, targetSpread, Math.min(1, dt * 13));

    if (!params.fireInput) this.semiAutoReleased = true;

    const wantHeavy = isMelee && (params.heavyAttackInput || params.aimInput);
    if (!wantHeavy) this.heavyReleased = true;

    // Trigger Heavy Melee Attack (RMB / Heavy Button for Kukri & Dual Kukri)
    if (
      wantHeavy &&
      this.heavyReleased &&
      this.equipProgress > 0.72 &&
      this.fireCooldown <= 0
    ) {
      this.performAttack(w, ammo, true, params);
      this.heavyReleased = false;
    } else if (
      params.fireInput &&
      !this.isReloading &&
      this.equipProgress > 0.72 &&
      this.fireCooldown <= 0 &&
      (w.automatic || this.semiAutoReleased)
    ) {
      if (!isMelee && ammo.inMag <= 0) {
        this.startReload();
      } else {
        this.performAttack(w, ammo, false, params);
        this.semiAutoReleased = false;
      }
    }

    // Smooth FOV transition
    const baseFov =
      this.playerForm === 'bio_mutant' ? 84 : this.playerForm === 'ghost_hunter' ? 81 : 75;
    const targetFov = params.aimInput && !isMelee ? w.adsFov : baseFov;
    if (Math.abs(this.currentFov - targetFov) > 0.05) {
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, dt * 13));
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Procedural viewmodel sway, recoil, equip, reload, and melee light/heavy slash motion
    const speedFactor = params.isMoving ? (params.isWalking ? 4.5 : 9.2) : 1.6;
    this.swayTime += dt * speedFactor;
    const swayAmp = params.isMoving ? (params.aimInput && !isMelee ? 0.004 : 0.015) : 0.003;
    const swayX = Math.cos(this.swayTime) * swayAmp;
    const swayY = Math.abs(Math.sin(this.swayTime)) * swayAmp * 0.9;

    const adsBlend = params.aimInput && !isMelee ? 1 : 0;
    const baseX = THREE.MathUtils.lerp(0, -0.18, adsBlend);
    const baseY = THREE.MathUtils.lerp(0, 0.055, adsBlend);
    const equipDrop = (1 - this.equipProgress) * -0.26;
    const reloadDip = this.isReloading ? Math.sin(this.reloadTimer * 5) * 0.06 - 0.11 : 0;

    let slashX = 0;
    let slashY = 0;
    let slashZ = 0;
    let slashRotY = 0;
    let slashRotZ = 0;
    if (this.slashAnim > 0) {
      const arc = Math.sin(this.slashAnim * Math.PI);
      if (this.slashHeavy) {
        // Dramatic crossed downward heavy slash!
        slashY = -arc * 0.16;
        slashZ = -arc * 0.34;
        slashRotZ = arc * 0.45;
      } else {
        slashX = -arc * 0.28 * this.slashSide;
        slashZ = -arc * 0.22;
        slashRotY = arc * 0.58 * this.slashSide;
      }
    }

    this.viewmodelRoot.position.set(
      baseX + swayX + slashX,
      baseY - swayY + equipDrop + reloadDip + slashY,
      this.recoilKick * 0.085 + slashZ
    );
    this.viewmodelRoot.rotation.set(
      this.recoilKick * 0.18 + (this.isReloading ? -0.35 : 0) + (this.slashHeavy ? -Math.sin(this.slashAnim * Math.PI) * 0.32 : 0),
      slashRotY,
      (this.isReloading ? 0.24 : 0) + slashRotZ
    );

    this.vfx.update(dt);
  }

  private performAttack(
    w: WeaponConfig,
    ammo: AmmoState,
    heavyAttack: boolean,
    params: {
      isMobileControl: boolean;
      isCrouching: boolean;
      playerFeetY: number;
      isBioMode: boolean;
      world: CollisionWorld;
      targets: TargetEntityManager;
      resolveSurface: (tag?: string) => SurfaceMaterialType;
      isHostile: (t: CombatTarget) => boolean;
      onHitTarget: (report: WeaponHitReport) => void;
      onRecoil: (pitch: number, yaw: number) => void;
      quality: QualityPreset;
    }
  ): void {
    const isMelee = this.isCurrentWeaponMelee();
    const rate = heavyAttack && w.heavyFireRate ? w.heavyFireRate : w.fireRate;
    this.fireCooldown = 1 / rate;
    this.audio.playWeaponSound(w.soundProfile, heavyAttack);
    this.events.emit('weaponFired', { weaponId: w.id });

    this.camera.getWorldPosition(this.tmpEye);
    this.tmpFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

    const shotDir = this.tmpFwd.clone();

    if (isMelee) {
      this.slashAnim = 1.0;
      this.slashHeavy = heavyAttack;
      this.slashSide = -this.slashSide;
    } else {
      ammo.inMag = Math.max(0, ammo.inMag - 1);
      this.timeSinceLastShot = 0;
      this.burstShotIndex += 1;
      this.recoilKick = Math.min(1.0, this.recoilKick + 0.52);

      // Authentic CF T-pattern Recoil & Ballistic Offset
      const shotIdx = Math.round(this.burstShotIndex);
      const mobileSoften = params.isMobileControl ? 0.72 : 1.0;
      const crouchSoften = params.isCrouching ? 0.7 : 1.0;

      let pitchKick = w.recoilPitch;
      let yawKick = 0;
      let patternUp = 0;
      let patternRight = 0;
      let randSpread = w.baseSpread;

      if (shotIdx <= w.accurateShots) {
        // First 3 rounds: crisp accurate CF tap-burst!
        pitchKick = w.recoilPitch * (0.68 + shotIdx * 0.08);
        yawKick = (Math.random() - 0.5) * w.recoilYaw * 0.25;
        patternUp = (shotIdx - 1) * 0.0022;
        randSpread = w.baseSpread;
      } else if (shotIdx <= w.tRiseShots) {
        // Vertical stem of the "T": steady upward rise
        const climbProgress = (shotIdx - w.accurateShots) / Math.max(1, w.tRiseShots - w.accurateShots);
        pitchKick = w.recoilPitch * (1.05 - climbProgress * 0.25);
        yawKick = (Math.random() - 0.5) * w.recoilYaw * 0.85;
        patternUp = 0.005 + climbProgress * 0.036;
        patternRight = (Math.random() - 0.5) * 0.008;
        randSpread = THREE.MathUtils.lerp(w.baseSpread, w.spraySpread, climbProgress);
      } else {
        // Top bar of the "T": plateaued height + rhythmic left-right horizontal sweep
        const tPhase = (shotIdx - w.tRiseShots) * 0.62;
        const sway = Math.sin(tPhase);
        pitchKick = w.recoilPitch * 0.24;
        yawKick = sway * w.recoilYaw * 1.35 + (Math.random() - 0.5) * w.recoilYaw * 0.4;
        patternUp = 0.041 + (Math.random() - 0.5) * 0.005;
        patternRight = sway * w.tSwayAmplitude;
        randSpread = w.spraySpread;
      }

      // Apply bullet T-pattern & spread
      const jitterX = (Math.random() - 0.5) * randSpread * crouchSoften;
      const jitterY = (Math.random() - 0.5) * randSpread * crouchSoften;
      shotDir
        .addScaledVector(this.tmpRight, (patternRight + jitterX) * mobileSoften)
        .addScaledVector(this.tmpUp, (patternUp + jitterY) * mobileSoften)
        .normalize();

      // Dynamic muzzle flash & pooled shell casing
      this.vfx.triggerMuzzleFlash(w.category === 'pistol');
      this.tmpEjectWorld.set(0.31, -0.18, -0.44).applyMatrix4(this.camera.matrixWorld);
      this.vfx.spawnShellCasing(
        this.tmpEjectWorld,
        this.tmpRight,
        this.tmpUp,
        this.tmpFwd,
        params.playerFeetY,
        params.quality
      );

      params.onRecoil(pitchKick * mobileSoften, yawKick * mobileSoften);

      if (ammo.inMag === 0 && ammo.reserve > 0) {
        this.startReload();
      }
    }

    const attackRange = heavyAttack && w.heavyRange ? w.heavyRange : w.range;
    const baseDamage = heavyAttack && w.heavyDamage ? w.heavyDamage : w.damage;

    const wallHit = params.world.raycast(this.tmpEye, shotDir, attackRange);
    const maxEnemyDist = wallHit ? wallHit.distance : attackRange;
    const enemyHit = params.targets.raycastTargets(this.tmpEye, shotDir, maxEnemyDist, params.isHostile);

    const impactPoint = this.tmpEye.clone().addScaledVector(shotDir, attackRange);
    if (enemyHit) {
      impactPoint.copy(enemyHit.point);
      const dmg = Math.round(baseDamage * (enemyHit.headshot ? w.headshotMultiplier : 1));
      const { killed, permanentKill, blockedByShield } = params.targets.applyDamage(enemyHit.target, dmg, {
        knockbackDir: shotDir,
        knockbackForce: params.isBioMode ? w.bioKnockback * (heavyAttack ? 1.45 : 1.0) : 0,
        slowFactor: w.bioSlowFactor,
        slowDuration: w.bioSlowDuration,
        canPermakillMutant: w.canPermakillMutant,
      });

      if (blockedByShield) {
        this.vfx.spawnSurfaceImpact(impactPoint, shotDir.clone().negate(), 'metal', params.quality);
      } else {
        this.audio.playHit(enemyHit.headshot, killed);
        this.events.emit('hitMarker', {
          headshot: enemyHit.headshot,
          kill: killed,
          damage: dmg,
          permakill: permanentKill,
        });

        params.onHitTarget({
          target: enemyHit.target,
          weapon: w,
          damage: dmg,
          headshot: enemyHit.headshot,
          killed,
          permanentKill,
          heavyAttack,
        });

        const isBioGreen = params.isBioMode || enemyHit.target.isMutant;
        this.vfx.spawnTargetHitSplash(impactPoint, isBioGreen, enemyHit.headshot, killed, params.quality);
      }
    } else if (wallHit) {
      impactPoint.copy(wallHit.point);
      const surface = params.resolveSurface(wallHit.tag);
      this.vfx.spawnSurfaceImpact(wallHit.point, wallHit.normal, surface, params.quality);
    }

    if (!isMelee) {
      this.tmpMuzzleWorld.set(0.22, -0.15, -0.92).applyMatrix4(this.camera.matrixWorld);
      this.vfx.spawnTracer(this.tmpMuzzleWorld, impactPoint, w.glowColor, params.quality);
    }
  }

  private syncVisibleModel(): void {
    const activeId = this.getCurrentWeapon().id;
    for (const [id, group] of this.weaponModels.entries()) {
      group.visible = id === activeId;
    }
  }

  private buildAllWeaponModels(): void {
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1e2530, roughness: 0.3, metalness: 0.86 });
    const gunBody = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.38, metalness: 0.72 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c3f1c, roughness: 0.72, metalness: 0.12 });
    const goldMetal = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.25, metalness: 0.88 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x1c2128, roughness: 0.85, metalness: 0.1 });

    // 1. AK-47 · 火麒麟风
    const ak = new THREE.Group();
    const fireGlow = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xdc2626,
      emissiveIntensity: 2.0,
    });
    const akRec = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.115, 0.48), darkMetal);
    akRec.position.set(0.24, -0.22, -0.44);
    const akHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.085, 0.28), woodMat);
    akHandguard.position.set(0.24, -0.215, -0.74);
    const akBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.36, 10), darkMetal);
    akBarrel.rotation.x = Math.PI / 2;
    akBarrel.position.set(0.24, -0.19, -0.96);
    const akSight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.055, 0.018), darkMetal);
    akSight.position.set(0.24, -0.155, -1.06);
    const akMag1 = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.16, 0.078), darkMetal);
    akMag1.position.set(0.24, -0.34, -0.5);
    akMag1.rotation.x = 0.28;
    const akMag2 = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.12, 0.074), darkMetal);
    akMag2.position.set(0.24, -0.44, -0.55);
    akMag2.rotation.x = 0.55;
    const akStripe = new THREE.Mesh(new THREE.BoxGeometry(0.094, 0.018, 0.4), fireGlow);
    akStripe.position.set(0.24, -0.195, -0.48);
    const akHand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.075, 0.14), gloveMat);
    akHand.position.set(0.18, -0.26, -0.68);
    ak.add(akRec, akHandguard, akBarrel, akSight, akMag1, akMag2, akStripe, akHand);
    this.weaponModels.set('ak47_fire', ak);
    this.viewmodelRoot.add(ak);

    // 2. M4A1 · 雷霆消音
    const m4 = new THREE.Group();
    const cyanGlow = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.1,
    });
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.48), gunBody);
    receiver.position.set(0.24, -0.22, -0.45);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.44, 10), darkMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0.24, -0.19, -0.82);
    const suppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.18, 10), darkMetal);
    suppressor.rotation.x = Math.PI / 2;
    suppressor.position.set(0.24, -0.19, -0.96);
    const energyStripL = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.018, 0.38), cyanGlow);
    energyStripL.position.set(0.24, -0.2, -0.5);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.17, 0.075), darkMetal);
    mag.position.set(0.24, -0.34, -0.48);
    mag.rotation.x = 0.2;
    const scopeBase = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.14), darkMetal);
    scopeBase.position.set(0.24, -0.145, -0.42);
    const handL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.075, 0.15), gloveMat);
    handL.position.set(0.18, -0.26, -0.58);
    m4.add(receiver, barrel, suppressor, energyStripL, mag, scopeBase, handL);
    this.weaponModels.set('m4a1_thunder', m4);
    this.viewmodelRoot.add(m4);

    // 3. 加特林 · 炼狱六管旋转机枪
    const gatling = new THREE.Group();
    const magmaGlow = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf97316,
      emissiveIntensity: 2.2,
    });
    const motorHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.34, 12), darkMetal);
    motorHousing.rotation.x = Math.PI / 2;
    motorHousing.position.set(0.26, -0.28, -0.42);
    const drumBox = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.18, 14), gunBody);
    drumBox.rotation.z = Math.PI / 2;
    drumBox.position.set(0.26, -0.41, -0.46);
    const topHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.025, 0.24), magmaGlow);
    topHandle.position.set(0.26, -0.16, -0.46);

    const cluster = new THREE.Group();
    cluster.position.set(0.26, -0.28, -0.82);
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI * 2) / 6;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.56, 8), darkMetal);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(ang) * 0.046, Math.sin(ang) * 0.046, 0);
      cluster.add(b);
    }
    const clamp1 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.032, 12), magmaGlow);
    clamp1.rotation.x = Math.PI / 2;
    clamp1.position.z = -0.14;
    const clamp2 = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.032, 12), darkMetal);
    clamp2.rotation.x = Math.PI / 2;
    clamp2.position.z = 0.12;
    cluster.add(clamp1, clamp2);
    this.gatlingBarrelCluster = cluster;

    gatling.add(motorHousing, drumBox, topHandle, cluster);
    this.weaponModels.set('gatling_inferno', gatling);
    this.viewmodelRoot.add(gatling);

    // 4. RPK · 盘龙重机枪（圆形高容量弹鼓）
    const rpk = new THREE.Group();
    const rpkBody = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.52), darkMetal);
    rpkBody.position.set(0.24, -0.22, -0.45);
    const rpkBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.52, 10), darkMetal);
    rpkBarrel.rotation.x = Math.PI / 2;
    rpkBarrel.position.set(0.24, -0.19, -0.88);
    const rpkDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.095, 16), goldMetal);
    rpkDrum.rotation.x = Math.PI / 2;
    rpkDrum.position.set(0.24, -0.35, -0.52);
    const rpkTrim = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.022, 0.44), goldMetal);
    rpkTrim.position.set(0.24, -0.195, -0.48);
    rpk.add(rpkBody, rpkBarrel, rpkDrum, rpkTrim);
    this.weaponModels.set('rpk_dragon', rpk);
    this.viewmodelRoot.add(rpk);

    // 5. 沙漠之鹰 · 黑曜
    const deagle = new THREE.Group();
    const amberGlow = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 1.8,
    });
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, 0.34), gunBody);
    slide.position.set(0.23, -0.22, -0.46);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.15, 0.075), darkMetal);
    grip.position.set(0.23, -0.32, -0.34);
    grip.rotation.x = 0.25;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.016, 0.26), amberGlow);
    trim.position.set(0.23, -0.21, -0.48);
    deagle.add(slide, grip, trim);
    this.weaponModels.set('deagle_obsidian', deagle);
    this.viewmodelRoot.add(deagle);

    // 6. 尼泊尔军刀 · 龙纹
    const kukri = new THREE.Group();
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.95 });
    const edgeGlow = new THREE.MeshStandardMaterial({
      color: 0xf87171,
      emissive: 0xdc2626,
      emissiveIntensity: 1.7,
    });
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 0.045), darkMetal);
    handle.position.set(0.26, -0.28, -0.38);
    handle.rotation.set(-0.3, 0, 0.2);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.28, 0.085), bladeMat);
    blade1.position.set(0.23, -0.15, -0.48);
    blade1.rotation.set(-0.75, 0.15, 0.3);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.26, 0.016), edgeGlow);
    edge.position.set(0.225, -0.15, -0.52);
    edge.rotation.set(-0.75, 0.15, 0.3);
    kukri.add(handle, blade1, edge);
    this.weaponModels.set('kukri_tactical', kukri);
    this.viewmodelRoot.add(kukri);

    // 7. 双持尼泊尔 · 幽灵猎手（左右对称光刃双弯刀）
    const dualKukri = new THREE.Group();
    const hunterEdge = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.5,
    });
    for (const side of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.15, 0.048), goldMetal);
      h.position.set(side * 0.32, -0.28, -0.36);
      h.rotation.set(-0.28, -side * 0.18, side * 0.24);
      const bLower = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.24, 0.085), bladeMat);
      bLower.position.set(side * 0.29, -0.17, -0.48);
      bLower.rotation.set(-0.72, -side * 0.15, side * 0.28);
      const bTip = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.18, 0.095), bladeMat);
      bTip.position.set(side * 0.26, -0.07, -0.6);
      bTip.rotation.set(-1.05, -side * 0.12, side * 0.25);
      const eGlow = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.34, 0.018), hunterEdge);
      eGlow.position.set(side * 0.275, -0.13, -0.56);
      eGlow.rotation.set(-0.85, -side * 0.14, side * 0.26);
      dualKukri.add(h, bLower, bTip, eGlow);
    }
    this.weaponModels.set('dual_kukri_hunter', dualKukri);
    this.viewmodelRoot.add(dualKukri);

    // 8. 终结者 · 生化利爪
    const claws = new THREE.Group();
    const bioFlesh = new THREE.MeshStandardMaterial({ color: 0x3f1d2b, roughness: 0.55, metalness: 0.35 });
    const bioGreen = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 2.6,
    });
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.36), bioFlesh);
      arm.position.set(side * 0.34, -0.28, -0.36);
      arm.rotation.set(0.15, -side * 0.22, side * 0.2);
      claws.add(arm);

      for (let c = -1; c <= 1; c++) {
        const talon = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.26, 5), bioGreen);
        talon.position.set(side * 0.31 + c * 0.036, -0.2, -0.58);
        talon.rotation.set(-Math.PI * 0.42, 0, side * 0.18);
        claws.add(talon);
      }
    }
    this.weaponModels.set('bio_terminator_claws', claws);
    this.viewmodelRoot.add(claws);
  }

  public dispose(): void {
    this.vfx.dispose();
    this.camera.remove(this.viewmodelRoot);
  }
}
