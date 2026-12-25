import * as THREE from 'three';
import type { CombatTarget, Faction } from '@/types/game';
import type { TargetSpawnSpec } from '@/modes/GameModeBase';
import type { CollisionWorld } from '@/physics/CollisionWorld';

type BotAIState = 'patrol' | 'engage' | 'retreat_cover' | 'hold_defense' | 'swarm_chase';

interface BotRuntime extends CombatTarget {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  gunProp: THREE.Mesh;
  spikeGroup: THREE.Group;
  shieldMesh: THREE.Mesh;
  berserkAura: THREE.Mesh;
  bodyMaterials: THREE.MeshStandardMaterial[];
  accentMat: THREE.MeshStandardMaterial;
  hpBarFill: THREE.Mesh;
  hpFillMat: THREE.MeshBasicMaterial;
  hpBg: THREE.Mesh;

  spawnOrigin: THREE.Vector3;
  waypoints: THREE.Vector3[];
  waypointIndex: number;
  coverPoints: THREE.Vector3[];
  activeCoverTarget: THREE.Vector3 | null;

  aiState: BotAIState;
  losTimer: number;
  visibleTargetId: string | null;
  strafeDir: number;
  strafePhaseTimer: number;
  isStoppingForBurst: boolean;
  fireTimer: number;

  vy: number;
  grounded: boolean;
  jumpCooldown: number;

  respawnTimer: number;
  deathHideTimer: number;
  hitFlashTimer: number;
  walkPhase: number;
  baseColors: number[];

  knockbackVel: THREE.Vector3;
  slowTimer: number;
  slowFactor: number;
  attackCooldown: number;
  berserkTimer: number;
  berserkCooldown: number;
  regenTimer: number;
}

export interface TargetRayHit {
  target: CombatTarget;
  distance: number;
  point: THREE.Vector3;
  headshot: boolean;
}

export interface ApplyDamageOptions {
  knockbackDir?: THREE.Vector3;
  knockbackForce?: number;
  slowFactor?: number;
  slowDuration?: number;
  canPermakillMutant?: boolean;
}

export interface ApplyDamageResult {
  killed: boolean;
  permanentKill: boolean;
  blockedByShield: boolean;
}

export interface BotUpdateContext {
  modeId: 'tdm' | 'biohazard';
  outbreakActive: boolean;
  matchEnded: boolean;
  playerAlive: boolean;
  playerPos: THREE.Vector3;
  playerFaction: Faction;
  playerIsMutant: boolean;
  playerInvincible: boolean;
  onBotFiredTracer?: (start: THREE.Vector3, end: THREE.Vector3, colorHex: number) => void;
  onBotKilledBot?: (
    attackerName: string,
    attackerFaction: Faction,
    weaponTag: string,
    victimName: string,
    victimFaction: Faction,
    headshot: boolean
  ) => void;
  onBotHitPlayer?: (damage: number, attackerName: string, weaponTag: string) => void;
  onHumanAllyInfected?: (victimName: string, attackerName: string, pos: THREE.Vector3) => void;
  onMutantScratchPlayer?: (attackerName: string, isMother: boolean) => void;
  onMotherBerserk?: (motherName: string) => void;
}

const TDM_DEFENDER_COVERS = [
  new THREE.Vector3(-6.2, 0, 25.5),
  new THREE.Vector3(6.2, 0, 25.5),
  new THREE.Vector3(-9.5, 0, 14.5),
  new THREE.Vector3(9.5, 0, 14.5),
];

const TDM_ATTACKER_COVERS = [
  new THREE.Vector3(-6.2, 0, -25.5),
  new THREE.Vector3(6.2, 0, -25.5),
  new THREE.Vector3(-9.5, 0, -14.5),
  new THREE.Vector3(9.5, 0, -14.5),
];

/**
 * 双模式战术 Bot AI 引擎：
 * - 团队模式（5v5 共 9 名 AI）：巡逻、Raycast 视野遮挡检测、交火左右急停平移对枪、残血退掩体、3s 复活 + 2s 无敌护盾
 * - 生化模式（16 人局共 15 名 AI）：开局 15s 抢占高台/笼子抱团集火、2 名高血量红色发光母体（带加速狂暴）、幽灵成群冲锋+跳跃突袭高点与感染传播
 */
export class TargetEntityManager {
  private readonly root = new THREE.Group();
  private readonly scene: THREE.Scene;
  private bots: BotRuntime[] = [];
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpEyeA = new THREE.Vector3();
  private readonly tmpEyeB = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.root);
  }

  public spawnFromSpecs(specs: TargetSpawnSpec[]): void {
    this.clear();
    for (const spec of specs) {
      const bot = this.createBot(spec);
      this.bots.push(bot);
      this.root.add(bot.group);
    }
  }

  public getTargets(): readonly CombatTarget[] {
    return this.bots;
  }

  /**
   * 15 秒分散倒计时结束：随机将 2 名人类 Bot 转化为高血量、红色发光、带加速狂暴技能的【生化母体】！
   */
  public spawnRandomMotherMutants(count = 2): Array<{ name: string; pos: THREE.Vector3 }> {
    const candidates = this.bots.filter((b) => b.alive && !b.isMutant && b.faction === 'human');
    // Fisher-Yates shuffle
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    const chosen = candidates.slice(0, Math.min(count, candidates.length));
    const result: Array<{ name: string; pos: THREE.Vector3 }> = [];

    chosen.forEach((bot, idx) => {
      this.convertToMutant(bot, true, idx === 0 ? '生化母体·猩红王' : '生化母体·血煞');
      // Place mother mutants in open plaza / flanking spots so infection erupts dramatically!
      const startSpot = idx === 0 ? new THREE.Vector3(-1.5, 0.1, 3.0) : new THREE.Vector3(6.5, 0.1, -1.5);
      bot.position.copy(startSpot);
      bot.spawnOrigin.copy(startSpot);
      bot.invincibleTimer = 2.0;
      result.push({ name: bot.name, pos: bot.position.clone() });
    });

    return result;
  }

  public getBioPopulation(playerAliveHuman: boolean, playerIsMutant: boolean): {
    aliveHumans: number;
    aliveMutants: number;
    remainingMutantThreats: number;
  } {
    let aliveHumanBots = 0;
    let aliveMutants = 0;
    let remainingMutantThreats = 0;

    for (const b of this.bots) {
      if (b.faction === 'human' && b.alive && !b.isMutant) {
        aliveHumanBots++;
      } else if (b.isMutant) {
        if (!b.permanentlyDead) remainingMutantThreats++;
        if (b.alive) aliveMutants++;
      }
    }

    return {
      aliveHumans: aliveHumanBots + (playerAliveHuman ? 1 : 0),
      aliveMutants: aliveMutants + (playerIsMutant ? 1 : 0),
      remainingMutantThreats: remainingMutantThreats + (playerIsMutant ? 1 : 0),
    };
  }

  public clear(): void {
    for (const bot of this.bots) {
      this.root.remove(bot.group);
    }
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.bots = [];
    this.geometries = [];
    this.materials = [];
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private createBot(spec: TargetSpawnSpec): BotRuntime {
    const group = new THREE.Group();
    const isMutant = spec.isMutant;

    const primaryHex = isMutant
      ? 0x7f1d1d
      : spec.faction === 'attacker'
        ? 0x991b1b
        : 0x1d4ed8;
    const armorHex = isMutant ? 0x1f2937 : 0x27303f;
    const accentHex = isMutant
      ? 0x22c55e
      : spec.faction === 'attacker'
        ? 0xf97316
        : 0x38bdf8;

    const primaryMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: primaryHex, roughness: 0.58, metalness: 0.25 })
    );
    const armorMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: armorHex, roughness: 0.62, metalness: 0.38 })
    );
    const accentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: isMutant ? 1.8 : 0.85,
        roughness: 0.32,
      })
    );

    const bodyMaterials = [primaryMat, armorMat];
    const baseColors = [primaryHex, armorHex];

    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.76, 0.26));
    const leftLeg = new THREE.Mesh(legGeo, armorMat);
    leftLeg.position.set(-0.16, 0.38, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(legGeo, armorMat);
    rightLeg.position.set(0.16, 0.38, 0);
    rightLeg.castShadow = true;
    group.add(leftLeg, rightLeg);

    const torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.68, 0.34));
    const torso = new THREE.Mesh(torsoGeo, primaryMat);
    torso.position.set(0, 1.08, 0);
    torso.castShadow = true;
    group.add(torso);

    const coreGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.22, 0.38));
    const core = new THREE.Mesh(coreGeo, accentMat);
    core.position.set(0, 1.15, 0);
    group.add(core);

    const armGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.62, 0.2));
    const leftArm = new THREE.Mesh(armGeo, primaryMat);
    leftArm.position.set(-0.39, 1.06, 0);
    leftArm.castShadow = true;
    const rightArm = new THREE.Mesh(armGeo, primaryMat);
    rightArm.position.set(0.39, 1.06, 0);
    rightArm.castShadow = true;
    group.add(leftArm, rightArm);

    const headGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 0.34, 0.34));
    const head = new THREE.Mesh(headGeo, armorMat);
    head.position.set(0, 1.62, 0);
    head.castShadow = true;
    group.add(head);

    const visorGeo = this.trackGeo(new THREE.BoxGeometry(0.28, 0.1, 0.08));
    const visor = new THREE.Mesh(visorGeo, accentMat);
    visor.position.set(0, 1.64, 0.16);
    group.add(visor);

    // Rifle prop (visible for humans/TDM soldiers, hidden on mutants)
    const gunGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.12, 0.72));
    const gunProp = new THREE.Mesh(gunGeo, armorMat);
    gunProp.position.set(0.28, 1.04, 0.36);
    gunProp.visible = !isMutant;
    group.add(gunProp);

    // Mutant shoulder spikes (toggled on upon infection/mother transform)
    const spikeGroup = new THREE.Group();
    const spikeGeo = this.trackGeo(new THREE.ConeGeometry(0.13, 0.42, 4));
    const spL = new THREE.Mesh(spikeGeo, accentMat);
    spL.position.set(-0.44, 1.5, 0);
    spL.rotation.z = 0.45;
    const spR = new THREE.Mesh(spikeGeo, accentMat);
    spR.position.set(0.44, 1.5, 0);
    spR.rotation.z = -0.45;
    spikeGroup.add(spL, spR);
    spikeGroup.visible = isMutant;
    group.add(spikeGroup);

    // 2-Second Respawn Invincibility Shield Bubble
    const shieldGeo = this.trackGeo(new THREE.CylinderGeometry(0.56, 0.56, 1.95, 14, 1, true));
    const shieldMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: spec.faction === 'attacker' ? 0xf97316 : 0x38bdf8,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    shieldMesh.position.y = 1.0;
    shieldMesh.visible = false;
    group.add(shieldMesh);

    // Mother Mutant Berserk Red Glowing Aura Ring
    const auraGeo = this.trackGeo(new THREE.RingGeometry(0.52, 0.84, 18));
    auraGeo.rotateX(-Math.PI / 2);
    const auraMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff2626,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const berserkAura = new THREE.Mesh(auraGeo, auraMat);
    berserkAura.position.y = 0.08;
    berserkAura.visible = false;
    group.add(berserkAura);

    // Floating HP bar
    const hpBgGeo = this.trackGeo(new THREE.PlaneGeometry(0.8, 0.095));
    const hpBgMat = this.trackMat(
      new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide })
    );
    const hpBg = new THREE.Mesh(hpBgGeo, hpBgMat);
    hpBg.position.set(0, 2.12, 0);
    group.add(hpBg);

    const hpFillGeo = this.trackGeo(new THREE.PlaneGeometry(0.76, 0.068));
    const hpFillMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: isMutant ? 0x22c55e : spec.faction === 'attacker' ? 0xef4444 : 0x38bdf8,
        side: THREE.DoubleSide,
      })
    );
    const hpBarFill = new THREE.Mesh(hpFillGeo, hpFillMat);
    hpBarFill.position.set(0, 2.12, 0.01);
    group.add(hpBarFill);

    const waypoints = spec.waypoints.map((w) => new THREE.Vector3(w.x, w.y, w.z));
    const startPos = waypoints[0]?.clone() ?? new THREE.Vector3(0, 0, -10);
    group.position.copy(startPos);

    const coverPoints =
      spec.faction === 'defender' ? TDM_DEFENDER_COVERS : TDM_ATTACKER_COVERS;

    return {
      id: spec.id,
      name: spec.name,
      faction: spec.faction as Faction,
      alive: true,
      permanentlyDead: false,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      isMutant,
      isMotherMutant: false,
      isBerserk: false,
      invincibleTimer: 2.0,
      kills: 0,
      deaths: 0,
      score: 0,
      position: group.position,
      height: 1.82,
      radius: 0.44,
      speed: spec.speed,
      group,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      gunProp,
      spikeGroup,
      shieldMesh,
      berserkAura,
      bodyMaterials,
      accentMat,
      hpBarFill,
      hpFillMat,
      hpBg,
      spawnOrigin: startPos.clone(),
      waypoints,
      waypointIndex: waypoints.length > 1 ? 1 : 0,
      coverPoints,
      activeCoverTarget: null,
      aiState: 'patrol',
      losTimer: Math.random() * 0.18,
      visibleTargetId: null,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      strafePhaseTimer: 0.35 + Math.random() * 0.3,
      isStoppingForBurst: false,
      fireTimer: 0.25 + Math.random() * 0.35,
      vy: 0,
      grounded: true,
      jumpCooldown: 1.5 + Math.random() * 1.5,
      respawnTimer: 0,
      deathHideTimer: 0,
      hitFlashTimer: 0,
      walkPhase: Math.random() * Math.PI * 2,
      baseColors,
      knockbackVel: new THREE.Vector3(),
      slowTimer: 0,
      slowFactor: 1.0,
      attackCooldown: 0,
      berserkTimer: 0,
      berserkCooldown: 4.0 + Math.random() * 4.0,
      regenTimer: 0,
      getHeadCenter(out = new THREE.Vector3()): THREE.Vector3 {
        const s = this.isMotherMutant ? 1.24 : this.isMutant ? 1.06 : 1.0;
        return out.set(group.position.x, group.position.y + 1.62 * s, group.position.z);
      },
      getBodyCenter(out = new THREE.Vector3()): THREE.Vector3 {
        const s = this.isMotherMutant ? 1.24 : this.isMutant ? 1.06 : 1.0;
        return out.set(group.position.x, group.position.y + 1.06 * s, group.position.z);
      },
    };
  }

  private convertToMutant(bot: BotRuntime, isMother: boolean, overrideName?: string): void {
    bot.isMutant = true;
    bot.isMotherMutant = isMother;
    bot.faction = 'mutant';
    bot.gunProp.visible = false;
    bot.spikeGroup.visible = true;

    if (overrideName) {
      bot.name = overrideName;
    } else if (!bot.name.startsWith('感染体')) {
      bot.name = `感染体·${bot.name.replace('佣兵·', '')}`;
    }

    if (isMother) {
      // 高血量红色发光生化母体 + 加速狂暴技能
      bot.maxHp = 1800;
      bot.hp = 1800;
      bot.speed = 4.25;
      bot.group.scale.setScalar(1.24);
      bot.height = 2.18;
      bot.radius = 0.5;
      bot.baseColors = [0xb91c1c, 0x3b0a0a];
      bot.bodyMaterials[0].color.setHex(0xb91c1c);
      bot.bodyMaterials[0].emissive.setHex(0x991b1b);
      bot.bodyMaterials[0].emissiveIntensity = 0.65;
      bot.bodyMaterials[1].color.setHex(0x3b0a0a);
      bot.accentMat.color.setHex(0xff3b3b);
      bot.accentMat.emissive.setHex(0xff1e1e);
      bot.accentMat.emissiveIntensity = 2.8;
      bot.hpFillMat.color.setHex(0xff3b3b);
      bot.berserkAura.visible = true;
      bot.berserkCooldown = 3.5;
    } else {
      bot.maxHp = 900;
      bot.hp = 900;
      bot.speed = 3.85;
      bot.group.scale.setScalar(1.06);
      bot.height = 1.92;
      bot.radius = 0.46;
      bot.baseColors = [0x7f1d1d, 0x1f2937];
      bot.bodyMaterials[0].color.setHex(0x7f1d1d);
      bot.bodyMaterials[0].emissive.setHex(0x000000);
      bot.bodyMaterials[1].color.setHex(0x1f2937);
      bot.accentMat.color.setHex(0x22c55e);
      bot.accentMat.emissive.setHex(0x22c55e);
      bot.accentMat.emissiveIntensity = 2.0;
      bot.hpFillMat.color.setHex(0x22c55e);
      bot.berserkAura.visible = false;
    }
    this.syncHpBar(bot);
  }

  public update(
    dt: number,
    camera: THREE.Camera,
    world: CollisionWorld,
    ctx?: BotUpdateContext
  ): void {
    const camPos = camera.position;
    const nowSec = performance.now() * 0.001;

    for (const bot of this.bots) {
      bot.hpBg.lookAt(camPos);
      bot.hpBarFill.lookAt(camPos);

      // Shield bubble visual
      if (bot.invincibleTimer > 0) {
        bot.invincibleTimer = Math.max(0, bot.invincibleTimer - dt);
        bot.shieldMesh.visible = bot.alive && bot.invincibleTimer > 0;
        if (bot.shieldMesh.visible) {
          bot.shieldMesh.rotation.y += dt * 3.0;
        }
      } else if (bot.shieldMesh.visible) {
        bot.shieldMesh.visible = false;
      }

      // Hit flash restore
      if (bot.hitFlashTimer > 0) {
        bot.hitFlashTimer -= dt;
        if (bot.hitFlashTimer <= 0) {
          bot.bodyMaterials.forEach((m, i) => {
            m.color.setHex(bot.baseColors[i]);
            if (bot.isMotherMutant && i === 0) {
              m.emissive.setHex(bot.isBerserk ? 0xff2222 : 0x991b1b);
              m.emissiveIntensity = bot.isBerserk ? 1.5 : 0.65;
            } else {
              m.emissive.setHex(0x000000);
              m.emissiveIntensity = 0;
            }
          });
        }
      }

      if (!bot.alive) {
        bot.group.rotation.x = THREE.MathUtils.lerp(bot.group.rotation.x, -Math.PI / 2, Math.min(1, dt * 8));
        if (bot.permanentlyDead) {
          bot.deathHideTimer -= dt;
          if (bot.deathHideTimer <= 0) bot.group.visible = false;
          continue;
        }
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0 && !ctx?.matchEnded) {
          this.respawnBot(bot);
        }
        continue;
      }

      if (!ctx || ctx.matchEnded) continue;

      if (bot.slowTimer > 0) {
        bot.slowTimer = Math.max(0, bot.slowTimer - dt);
        if (bot.slowTimer <= 0) bot.slowFactor = 1.0;
      }
      if (bot.attackCooldown > 0) bot.attackCooldown = Math.max(0, bot.attackCooldown - dt);
      if (bot.fireTimer > 0) bot.fireTimer = Math.max(0, bot.fireTimer - dt);
      if (bot.jumpCooldown > 0) bot.jumpCooldown = Math.max(0, bot.jumpCooldown - dt);

      // Low-HP Mutant pulsing execute bar (signals melee permanent kill!)
      if (bot.isMutant && bot.hp / bot.maxHp <= 0.38) {
        bot.hpFillMat.color.setHex(Math.sin(nowSec * 14) > 0 ? 0xfbbf24 : 0xef4444);
      }

      // Mother Mutant Berserk skill pulse
      if (bot.isMotherMutant) {
        if (bot.berserkTimer > 0) {
          bot.berserkTimer -= dt;
          const pulse = 1.0 + Math.sin(nowSec * 16) * 0.22;
          bot.berserkAura.scale.set(pulse, pulse, 1);
          if (bot.berserkTimer <= 0) {
            bot.isBerserk = false;
            bot.bodyMaterials[0].emissive.setHex(0x991b1b);
            bot.bodyMaterials[0].emissiveIntensity = 0.65;
          }
        } else {
          bot.berserkAura.scale.set(0.85, 0.85, 1);
          if (bot.berserkCooldown > 0) {
            bot.berserkCooldown -= dt;
          }
        }
      }

      if (ctx.modeId === 'tdm') {
        this.updateTDMBot(bot, dt, world, ctx);
      } else {
        this.updateBioBot(bot, dt, world, ctx);
      }
    }
  }

  // ===========================================================================
  // 5v5 TEAM DEATHMATCH TACTICAL AI (Patrol + LOS + Counter-Strafe + Low-HP Cover)
  // ===========================================================================
  private updateTDMBot(
    bot: BotRuntime,
    dt: number,
    world: CollisionWorld,
    ctx: BotUpdateContext
  ): void {
    // 1. Periodic Line-of-Sight enemy scan (every 0.14s to save mobile CPU)
    bot.losTimer -= dt;
    let targetPos: THREE.Vector3 | null = null;
    let targetIsPlayer = false;
    let targetBot: BotRuntime | null = null;

    if (bot.losTimer <= 0) {
      bot.losTimer = 0.14 + Math.random() * 0.06;
      const found = this.findNearestVisibleTDMEnemy(bot, world, ctx);
      bot.visibleTargetId = found ? found.id : null;
    }

    if (bot.visibleTargetId === 'PLAYER') {
      if (ctx.playerAlive && bot.faction !== ctx.playerFaction) {
        targetPos = ctx.playerPos;
        targetIsPlayer = true;
      } else {
        bot.visibleTargetId = null;
      }
    } else if (bot.visibleTargetId) {
      const candidate = this.bots.find((b) => b.id === bot.visibleTargetId);
      if (candidate && candidate.alive && candidate.faction !== bot.faction) {
        targetPos = candidate.position;
        targetBot = candidate;
      } else {
        bot.visibleTargetId = null;
      }
    }

    // 2. State Transitions (Low HP < 35% -> Retreat to Cover!)
    if (bot.hp / bot.maxHp < 0.35) {
      bot.aiState = 'retreat_cover';
      if (!bot.activeCoverTarget) {
        bot.activeCoverTarget = this.pickSafestCover(bot, targetPos);
      }
      // Slowly recover HP behind cover when out of sight
      if (!targetPos) {
        bot.regenTimer += dt;
        if (bot.regenTimer >= 1.2) {
          bot.regenTimer = 0;
          bot.hp = Math.min(bot.maxHp, bot.hp + 10);
          this.syncHpBar(bot);
        }
      }
    } else if (targetPos) {
      bot.aiState = 'engage';
      bot.activeCoverTarget = null;
    } else {
      bot.aiState = 'patrol';
      bot.activeCoverTarget = null;
    }

    let moveDx = 0;
    let moveDz = 0;
    let faceTargetPos: THREE.Vector3 | null = null;

    if (bot.aiState === 'retreat_cover' && bot.activeCoverTarget) {
      const dx = bot.activeCoverTarget.x - bot.position.x;
      const dz = bot.activeCoverTarget.z - bot.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.7) {
        const spd = bot.speed * 1.15;
        moveDx = (dx / dist) * spd * dt;
        moveDz = (dz / dist) * spd * dt;
        faceTargetPos = targetPos ?? bot.activeCoverTarget;
      } else {
        // Peek cautiously from cover
        faceTargetPos = targetPos;
      }
    } else if (bot.aiState === 'engage' && targetPos) {
      faceTargetPos = targetPos;
      const dx = targetPos.x - bot.position.x;
      const dz = targetPos.z - bot.position.z;
      const dist = Math.max(0.1, Math.hypot(dx, dz));

      // Counter-strafe rhythm: strafe -> brief stop-burst -> flip direction!
      bot.strafePhaseTimer -= dt;
      if (bot.strafePhaseTimer <= 0) {
        if (bot.isStoppingForBurst) {
          bot.isStoppingForBurst = false;
          bot.strafeDir = -bot.strafeDir;
          bot.strafePhaseTimer = 0.38 + Math.random() * 0.32;
        } else {
          bot.isStoppingForBurst = true;
          bot.strafePhaseTimer = 0.22 + Math.random() * 0.14;
        }
      }

      if (!bot.isStoppingForBurst) {
        // Perpendicular strafe vector
        const perpX = (-dz / dist) * bot.strafeDir;
        const perpZ = (dx / dist) * bot.strafeDir;
        const approach = dist > 20 ? 0.35 : dist < 7 ? -0.35 : 0;
        const dirX = perpX + (dx / dist) * approach;
        const dirZ = perpZ + (dz / dist) * approach;
        const dLen = Math.max(0.01, Math.hypot(dirX, dirZ));
        const strafeSpd = bot.speed * 0.85;
        moveDx = (dirX / dLen) * strafeSpd * dt;
        moveDz = (dirZ / dLen) * strafeSpd * dt;
      }

      // Fire weapon bursts when enemy is in clear LOS
      if (bot.fireTimer <= 0) {
        const hasLos = this.checkLineOfSight(
          this.tmpEyeA.set(bot.position.x, bot.position.y + 1.5, bot.position.z),
          this.tmpEyeB.set(targetPos.x, targetPos.y + 1.35, targetPos.z),
          world
        );
        if (hasLos) {
          bot.fireTimer = bot.isStoppingForBurst ? 0.16 : 0.28 + Math.random() * 0.16;
          this.executeTDMBotShot(bot, targetIsPlayer, targetBot, ctx);
        } else {
          bot.visibleTargetId = null;
        }
      }
    } else {
      // Patrol waypoints
      if (bot.waypoints.length > 1) {
        const wp = bot.waypoints[bot.waypointIndex];
        const dx = wp.x - bot.position.x;
        const dz = wp.z - bot.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.7) {
          bot.waypointIndex = (bot.waypointIndex + 1) % bot.waypoints.length;
        } else {
          const step = Math.min(dist, bot.speed * dt);
          moveDx = (dx / dist) * step;
          moveDz = (dz / dist) * step;
          faceTargetPos = wp;
        }
      }
    }

    this.applyBotPhysicsAndAnim(bot, moveDx, moveDz, faceTargetPos, dt, world);
  }

  private executeTDMBotShot(
    shooter: BotRuntime,
    targetIsPlayer: boolean,
    targetBot: BotRuntime | null,
    ctx: BotUpdateContext
  ): void {
    const start = new THREE.Vector3(shooter.position.x, shooter.position.y + 1.42, shooter.position.z);
    const targetCenter = targetIsPlayer
      ? new THREE.Vector3(ctx.playerPos.x, ctx.playerPos.y + 1.25, ctx.playerPos.z)
      : targetBot!.getBodyCenter(new THREE.Vector3());

    // Slight realistic inaccuracy
    const inaccuracy = shooter.isStoppingForBurst ? 0.35 : 0.85;
    const end = targetCenter
      .clone()
      .add(
        new THREE.Vector3(
          (Math.random() - 0.5) * inaccuracy,
          (Math.random() - 0.5) * inaccuracy * 0.7,
          (Math.random() - 0.5) * inaccuracy
        )
      );

    const tracerColor = shooter.faction === 'defender' ? 0x38bdf8 : 0xf97316;
    ctx.onBotFiredTracer?.(start, end, tracerColor);

    const weaponTag = shooter.faction === 'defender' ? 'M4A1' : 'AK-47';
    const hitChance = shooter.isStoppingForBurst ? 0.42 : 0.24;

    if (targetIsPlayer) {
      if (!ctx.playerInvincible && Math.random() < hitChance * 0.62) {
        const dmg = 11 + Math.floor(Math.random() * 8);
        ctx.onBotHitPlayer?.(dmg, shooter.name, weaponTag);
      }
    } else if (targetBot && targetBot.alive && targetBot.invincibleTimer <= 0) {
      if (Math.random() < hitChance) {
        const headshot = Math.random() < 0.18;
        const dmg = (24 + Math.floor(Math.random() * 12)) * (headshot ? 2 : 1);
        const res = this.applyDamage(targetBot, dmg);
        if (res.killed) {
          shooter.kills += 1;
          shooter.score += headshot ? 150 : 100;
          targetBot.deaths += 1;
          ctx.onBotKilledBot?.(
            shooter.name,
            shooter.faction,
            weaponTag,
            targetBot.name,
            targetBot.faction,
            headshot
          );
        }
      }
    }
  }

  private findNearestVisibleTDMEnemy(
    bot: BotRuntime,
    world: CollisionWorld,
    ctx: BotUpdateContext
  ): { id: string; dist: number } | null {
    let bestId: string | null = null;
    let bestDist = 42;
    this.tmpEyeA.set(bot.position.x, bot.position.y + 1.5, bot.position.z);

    if (ctx.playerAlive && bot.faction !== ctx.playerFaction) {
      const d = bot.position.distanceTo(ctx.playerPos);
      if (d < bestDist) {
        this.tmpEyeB.set(ctx.playerPos.x, ctx.playerPos.y + 1.35, ctx.playerPos.z);
        if (this.checkLineOfSight(this.tmpEyeA, this.tmpEyeB, world)) {
          bestDist = d;
          bestId = 'PLAYER';
        }
      }
    }

    for (const other of this.bots) {
      if (other === bot || !other.alive || other.faction === bot.faction) continue;
      const d = bot.position.distanceTo(other.position);
      if (d < bestDist) {
        this.tmpEyeB.set(other.position.x, other.position.y + 1.4, other.position.z);
        if (this.checkLineOfSight(this.tmpEyeA, this.tmpEyeB, world)) {
          bestDist = d;
          bestId = other.id;
        }
      }
    }

    return bestId ? { id: bestId, dist: bestDist } : null;
  }

  private pickSafestCover(bot: BotRuntime, threatPos: THREE.Vector3 | null): THREE.Vector3 {
    let best = bot.coverPoints[0] ?? bot.spawnOrigin;
    let bestScore = -Infinity;
    for (const c of bot.coverPoints) {
      const distSelf = bot.position.distanceTo(c);
      const distThreat = threatPos ? threatPos.distanceTo(c) : 15;
      const score = distThreat * 1.3 - distSelf * 0.7;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  // ===========================================================================
  // 16-PLAYER BIOHAZARD AI (Human Squad High-Ground Focus Fire + Mutant Jump Pack)
  // ===========================================================================
  private updateBioBot(
    bot: BotRuntime,
    dt: number,
    world: CollisionWorld,
    ctx: BotUpdateContext
  ): void {
    let moveDx = 0;
    let moveDz = 0;
    let facePos: THREE.Vector3 | null = null;

    // Resolve knockback velocity first (works for both Mutants & pushed units)
    const kbSpeed = Math.hypot(bot.knockbackVel.x, bot.knockbackVel.z);
    if (kbSpeed > 0.08) {
      moveDx += bot.knockbackVel.x * dt;
      moveDz += bot.knockbackVel.z * dt;
      const damp = Math.exp(-7.2 * dt);
      bot.knockbackVel.x *= damp;
      bot.knockbackVel.z *= damp;
    } else {
      bot.knockbackVel.set(0, 0, 0);
    }

    if (!bot.isMutant) {
      // --- HUMAN SURVIVOR BOT: Move to assigned High Platform / Cage & Focus-Fire Mutants! ---
      const wp = bot.waypoints[bot.waypointIndex];
      if (wp) {
        const dx = wp.x - bot.position.x;
        const dz = wp.z - bot.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.75) {
          if (bot.waypointIndex < bot.waypoints.length - 1) {
            bot.waypointIndex++;
          } else {
            bot.aiState = 'hold_defense';
          }
        } else {
          const step = Math.min(dist, bot.speed * dt);
          moveDx += (dx / dist) * step;
          moveDz += (dz / dist) * step;
          facePos = wp;
        }
      }

      // Focus-fire nearest visible Mutant once outbreak starts!
      if (ctx.outbreakActive) {
        bot.losTimer -= dt;
        if (bot.losTimer <= 0) {
          bot.losTimer = 0.16 + Math.random() * 0.08;
          bot.visibleTargetId = this.findNearestVisibleMutant(bot, world, ctx);
        }

        let aimTargetPos: THREE.Vector3 | null = null;
        let aimMutantBot: BotRuntime | null = null;

        if (bot.visibleTargetId === 'PLAYER' && ctx.playerIsMutant && ctx.playerAlive) {
          aimTargetPos = ctx.playerPos;
        } else if (bot.visibleTargetId) {
          const m = this.bots.find((b) => b.id === bot.visibleTargetId && b.alive && b.isMutant);
          if (m) {
            aimTargetPos = m.position;
            aimMutantBot = m;
          } else {
            bot.visibleTargetId = null;
          }
        }

        if (aimTargetPos) {
          facePos = aimTargetPos;
          if (bot.fireTimer <= 0) {
            bot.fireTimer = 0.15 + Math.random() * 0.08;
            const start = new THREE.Vector3(bot.position.x, bot.position.y + 1.42, bot.position.z);
            const end = aimTargetPos.clone().add(new THREE.Vector3(0, 1.25, 0));
            ctx.onBotFiredTracer?.(start, end, 0xfbbf24);

            const shotDir = end.clone().sub(start).normalize();
            if (aimMutantBot && aimMutantBot.invincibleTimer <= 0) {
              const res = this.applyDamage(aimMutantBot, 22, {
                knockbackDir: shotDir,
                knockbackForce: 2.8,
                slowFactor: 0.65,
                slowDuration: 0.35,
              });
              if (res.killed) {
                bot.kills += 1;
                bot.score += 100;
                aimMutantBot.deaths += 1;
                ctx.onBotKilledBot?.(bot.name, 'human', 'RPK集火', aimMutantBot.name, 'mutant', false);
              }
            } else if (bot.visibleTargetId === 'PLAYER' && !ctx.playerInvincible && Math.random() < 0.35) {
              ctx.onBotHitPlayer?.(14, bot.name, 'RPK集火');
            }
          }
        }
      }
    } else {
      // --- BIO MUTANT PACK AI: Swarm + Mother Berserk + High-Ground Ramp/Jump Assault! ---
      let targetPos: THREE.Vector3 | null = null;
      let targetHumanBot: BotRuntime | null = null;
      let targetIsPlayer = false;
      let bestDist = Infinity;

      for (const other of this.bots) {
        if (!other.alive || other.isMutant || other.faction !== 'human') continue;
        const d = bot.position.distanceTo(other.position);
        if (d < bestDist) {
          bestDist = d;
          targetPos = other.position;
          targetHumanBot = other;
          targetIsPlayer = false;
        }
      }

      if (ctx.playerAlive && !ctx.playerIsMutant) {
        const dPlayer = bot.position.distanceTo(ctx.playerPos);
        if (dPlayer < bestDist) {
          bestDist = dPlayer;
          targetPos = ctx.playerPos;
          targetHumanBot = null;
          targetIsPlayer = true;
        }
      }

      // Mother Mutant activates Berserk frenzy when closing in on humans!
      if (bot.isMotherMutant && !bot.isBerserk && bot.berserkCooldown <= 0 && bestDist < 22) {
        bot.isBerserk = true;
        bot.berserkTimer = 4.6;
        bot.berserkCooldown = 12.5;
        bot.bodyMaterials[0].emissive.setHex(0xff2222);
        bot.bodyMaterials[0].emissiveIntensity = 1.6;
        ctx.onMotherBerserk?.(bot.name);
      }

      if (targetPos) {
        // Smart navigation onto High Ground / Cage entrances!
        const navGoal = this.computeBioMutantNavGoal(bot.position, targetPos);
        facePos = targetPos;

        const dx = navGoal.x - bot.position.x;
        const dz = navGoal.z - bot.position.z;
        const horizDist = Math.hypot(dx, dz);

        const berserkMult = bot.isBerserk ? 1.42 : 1.0;
        const slowMult = bot.slowTimer > 0 ? bot.slowFactor : 1.0;
        const effSpeed = bot.speed * berserkMult * slowMult;

        if (horizDist > 0.35) {
          const step = Math.min(horizDist, effSpeed * dt);
          moveDx += (dx / horizDist) * step;
          moveDz += (dz / horizDist) * step;
        }

        // High-Ground Jump Assault! Jump over crates or leap aggressively when climbing/closing in
        const targetElevated = targetPos.y > bot.position.y + 0.65;
        if (bot.grounded && bot.jumpCooldown <= 0 && (targetElevated || (bestDist < 9 && Math.random() < 0.08))) {
          bot.vy = bot.isMotherMutant ? 7.9 : 7.3;
          bot.grounded = false;
          bot.jumpCooldown = 1.4 + Math.random() * 1.2;
        }

        // Melee Scratch -> Infect!
        const reach = bot.isMotherMutant ? 1.75 : 1.55;
        if (bestDist <= reach && bot.attackCooldown <= 0) {
          bot.attackCooldown = 1.05;
          if (targetHumanBot && targetHumanBot.alive) {
            bot.kills += 1;
            bot.score += 150;
            targetHumanBot.deaths += 1;
            this.convertToMutant(targetHumanBot, false);
            ctx.onHumanAllyInfected?.(targetHumanBot.name, bot.name, targetHumanBot.position.clone());
          } else if (targetIsPlayer && !ctx.playerInvincible) {
            ctx.onMutantScratchPlayer?.(bot.name, bot.isMotherMutant);
          }
        }
      }
    }

    this.applyBotPhysicsAndAnim(bot, moveDx, moveDz, facePos, dt, world);
  }

  /**
   * 幽灵群智能路线引导：目标在主高台/东高台/笼子内时，自动优先从斜坡口或笼子窄道口冲锋！
   */
  private computeBioMutantNavGoal(botPos: THREE.Vector3, targetPos: THREE.Vector3): THREE.Vector3 {
    // 1. Target inside West Cage (X < -15.5, Z in [2, 11]) while bot is outside
    if (targetPos.x < -15.5 && targetPos.z >= 1.5 && targetPos.z <= 11.5 && botPos.x > -15.0) {
      if (botPos.x > -8.2 || Math.abs(botPos.z - 6.5) > 1.3) {
        return new THREE.Vector3(-8.4, 0, 6.5); // Funnel right into the narrow Cage mouth!
      }
    }

    // 2. Target on North Pyramid High Platform (Y > 2.2, Z < -11) while bot is on lower ground
    if (targetPos.y > 2.2 && targetPos.z < -10.5 && botPos.y < 2.2) {
      const westRampMouth = new THREE.Vector3(-7.6, 0, -4.0);
      const eastRampMouth = new THREE.Vector3(7.6, 0, -4.0);
      const useWest = botPos.distanceTo(westRampMouth) < botPos.distanceTo(eastRampMouth);
      const rampX = useWest ? -7.6 : 7.6;
      if (botPos.z > -4.2 || Math.abs(botPos.x - rampX) > 2.0) {
        return new THREE.Vector3(rampX, 0, -4.0);
      }
      return new THREE.Vector3(rampX, 3.6, -14.2);
    }

    // 3. Target on East Watchtower (Y > 2.0, X > 14, Z > 5) while bot is on lower ground
    if (targetPos.y > 2.0 && targetPos.x > 14.0 && targetPos.z > 5.0 && botPos.y < 2.0) {
      if (botPos.z < 22.0 && (botPos.x < 16.0 || botPos.x > 20.5)) {
        return new THREE.Vector3(18.2, 0, 23.2);
      }
      return new THREE.Vector3(18.2, 3.0, 14.5);
    }

    return targetPos;
  }

  private findNearestVisibleMutant(
    bot: BotRuntime,
    world: CollisionWorld,
    ctx: BotUpdateContext
  ): string | null {
    let bestId: string | null = null;
    let bestDist = 38;
    this.tmpEyeA.set(bot.position.x, bot.position.y + 1.5, bot.position.z);

    if (ctx.playerAlive && ctx.playerIsMutant) {
      const d = bot.position.distanceTo(ctx.playerPos);
      if (d < bestDist) {
        this.tmpEyeB.set(ctx.playerPos.x, ctx.playerPos.y + 1.35, ctx.playerPos.z);
        if (this.checkLineOfSight(this.tmpEyeA, this.tmpEyeB, world)) {
          bestDist = d;
          bestId = 'PLAYER';
        }
      }
    }

    for (const other of this.bots) {
      if (!other.alive || !other.isMutant) continue;
      const d = bot.position.distanceTo(other.position);
      if (d < bestDist) {
        this.tmpEyeB.set(other.position.x, other.position.y + 1.4, other.position.z);
        if (this.checkLineOfSight(this.tmpEyeA, this.tmpEyeB, world)) {
          bestDist = d;
          bestId = other.id;
        }
      }
    }
    return bestId;
  }

  private checkLineOfSight(from: THREE.Vector3, to: THREE.Vector3, world: CollisionWorld): boolean {
    const dir = this.tmpDir.subVectors(to, from);
    const dist = dir.length();
    if (dist < 0.6) return true;
    dir.divideScalar(dist);
    const hit = world.raycast(from, dir, dist - 0.35);
    return !hit || hit.distance >= dist - 0.45;
  }

  private applyBotPhysicsAndAnim(
    bot: BotRuntime,
    moveDx: number,
    moveDz: number,
    facePos: THREE.Vector3 | null,
    dt: number,
    world: CollisionWorld
  ): void {
    // Gravity & jumping
    bot.vy -= 19.6 * dt;
    if (bot.vy < -22) bot.vy = -22;

    const jumping = bot.vy > 0.1;
    const res = world.movePlayer(
      bot.position,
      moveDx,
      bot.vy * dt,
      moveDz,
      bot.radius,
      bot.height,
      bot.grounded,
      jumping
    );
    bot.position.copy(res.position);
    bot.grounded = res.grounded;
    if (bot.grounded && bot.vy < 0) bot.vy = 0;
    if (res.hitCeiling && bot.vy > 0) bot.vy = -0.5;

    // Jump automatically if a mutant gets snagged on a crate while moving!
    if (bot.isMutant && res.collidedHorizontal && bot.grounded && bot.jumpCooldown <= 0) {
      bot.vy = 7.2;
      bot.grounded = false;
      bot.jumpCooldown = 1.2;
    }

    // Smooth facing rotation
    if (facePos) {
      const fdx = facePos.x - bot.position.x;
      const fdz = facePos.z - bot.position.z;
      if (Math.hypot(fdx, fdz) > 0.15) {
        const desiredYaw = Math.atan2(fdx, fdz);
        let diff = desiredYaw - bot.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        bot.group.rotation.y += diff * Math.min(1, dt * 10);
      }
    }

    // Limb stride animation
    const moved = Math.hypot(moveDx, moveDz);
    if (moved > 0.005) {
      bot.walkPhase += moved * 3.1;
      const swing = Math.sin(bot.walkPhase) * 0.56;
      bot.leftLeg.rotation.x = swing;
      bot.rightLeg.rotation.x = -swing;
      bot.leftArm.rotation.x = bot.isMutant ? -1.15 + swing * 0.45 : -swing * 0.65;
      bot.rightArm.rotation.x = bot.isMutant ? -1.15 - swing * 0.45 : -0.55;
    } else {
      bot.leftLeg.rotation.x *= 0.85;
      bot.rightLeg.rotation.x *= 0.85;
    }
  }

  private respawnBot(bot: BotRuntime): void {
    bot.position.copy(bot.spawnOrigin);
    bot.waypointIndex = bot.waypoints.length > 1 ? 1 : 0;
    bot.hp = bot.maxHp;
    bot.alive = true;
    bot.invincibleTimer = 2.0; // 2-second spawn invincibility shield!
    bot.vy = 0;
    bot.grounded = true;
    bot.knockbackVel.set(0, 0, 0);
    bot.slowTimer = 0;
    bot.slowFactor = 1.0;
    bot.activeCoverTarget = null;
    bot.aiState = 'patrol';
    bot.group.rotation.x = 0;
    bot.group.visible = true;
    bot.hpFillMat.color.setHex(
      bot.isMotherMutant ? 0xff3b3b : bot.isMutant ? 0x22c55e : bot.faction === 'attacker' ? 0xef4444 : 0x38bdf8
    );
    this.syncHpBar(bot);
  }

  private syncHpBar(bot: BotRuntime): void {
    const ratio = Math.max(0.001, bot.hp / bot.maxHp);
    bot.hpBarFill.scale.x = ratio;
    bot.hpBarFill.position.x = -(1 - ratio) * 0.38;
  }

  public raycastTargets(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    isHostile: (t: CombatTarget) => boolean
  ): TargetRayHit | null {
    const dir = this.tmpDir.copy(direction).normalize();
    let best: TargetRayHit | null = null;
    const headPos = new THREE.Vector3();

    for (const bot of this.bots) {
      if (!bot.alive || !isHostile(bot)) continue;

      const scale = bot.isMotherMutant ? 1.24 : bot.isMutant ? 1.06 : 1.0;
      bot.getHeadCenter(headPos);
      const headDist = this.intersectRaySphere(origin, dir, headPos, 0.28 * scale);
      if (headDist !== null && headDist <= maxDistance && (!best || headDist < best.distance)) {
        best = {
          target: bot,
          distance: headDist,
          point: origin.clone().addScaledVector(dir, headDist),
          headshot: true,
        };
      }

      const min = new THREE.Vector3(
        bot.position.x - bot.radius,
        bot.position.y,
        bot.position.z - bot.radius
      );
      const max = new THREE.Vector3(
        bot.position.x + bot.radius,
        bot.position.y + bot.height - 0.2,
        bot.position.z + bot.radius
      );
      const bodyDist = this.intersectRayAABB(origin, dir, min, max, maxDistance);
      if (bodyDist !== null && (!best || bodyDist < best.distance)) {
        best = {
          target: bot,
          distance: bodyDist,
          point: origin.clone().addScaledVector(dir, bodyDist),
          headshot: false,
        };
      }
    }

    return best;
  }

  public applyDamage(
    target: CombatTarget,
    damage: number,
    options?: ApplyDamageOptions
  ): ApplyDamageResult {
    const bot = this.bots.find((b) => b.id === target.id);
    if (!bot || !bot.alive) return { killed: false, permanentKill: false, blockedByShield: false };

    if (bot.invincibleTimer > 0) {
      return { killed: false, permanentKill: false, blockedByShield: true };
    }

    bot.hp = Math.max(0, bot.hp - damage);
    bot.hitFlashTimer = 0.09;
    bot.bodyMaterials.forEach((m) => {
      m.emissive.setHex(bot.isMotherMutant ? 0xff7777 : bot.isMutant ? 0x4ade80 : 0xffffff);
      m.emissiveIntensity = 0.85;
    });
    this.syncHpBar(bot);

    // Bio Knockback & Slow (Mother Berserk has 55% knockback resistance!)
    if (bot.isMutant && options) {
      if (options.knockbackDir && options.knockbackForce && options.knockbackForce > 0) {
        const resist = bot.isBerserk ? 0.52 : bot.isMotherMutant ? 0.78 : 1.0;
        const horiz = new THREE.Vector3(options.knockbackDir.x, 0, options.knockbackDir.z);
        if (horiz.lengthSq() > 1e-4) {
          horiz.normalize();
          bot.knockbackVel.addScaledVector(horiz, options.knockbackForce * resist);
          const mag = Math.hypot(bot.knockbackVel.x, bot.knockbackVel.z);
          if (mag > 11.5) bot.knockbackVel.multiplyScalar(11.5 / mag);
        }
      }
      if (options.slowDuration && options.slowFactor) {
        bot.slowTimer = Math.max(bot.slowTimer, options.slowDuration);
        bot.slowFactor = Math.min(bot.slowFactor, bot.isBerserk ? Math.max(0.7, options.slowFactor) : options.slowFactor);
      }
    }

    if (bot.hp <= 0) {
      bot.alive = false;
      bot.deaths += 1;
      const permanentKill = Boolean(bot.isMutant && options?.canPermakillMutant);
      if (permanentKill) {
        bot.permanentlyDead = true;
        bot.deathHideTimer = 1.6;
        bot.respawnTimer = Infinity;
      } else {
        // TDM: 3.0s respawn; Biohazard firearm kill: 4.0s respawn
        bot.respawnTimer = bot.isMutant ? 4.0 : 3.0;
      }
      return { killed: true, permanentKill, blockedByShield: false };
    }

    return { killed: false, permanentKill: false, blockedByShield: false };
  }

  private intersectRaySphere(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    center: THREE.Vector3,
    radius: number
  ): number | null {
    const oc = origin.clone().sub(center);
    const b = oc.dot(dir);
    const c = oc.dot(oc) - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return t > 0.05 ? t : null;
  }

  private intersectRayAABB(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    min: THREE.Vector3,
    max: THREE.Vector3,
    maxDist: number
  ): number | null {
    let tMin = 0.05;
    let tMax = maxDist;

    for (const axis of ['x', 'y', 'z'] as const) {
      if (Math.abs(dir[axis]) < 1e-8) {
        if (origin[axis] < min[axis] || origin[axis] > max[axis]) return null;
      } else {
        const inv = 1 / dir[axis];
        let t1 = (min[axis] - origin[axis]) * inv;
        let t2 = (max[axis] - origin[axis]) * inv;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
      }
    }
    return tMin <= maxDist ? tMin : null;
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.root);
  }
}
