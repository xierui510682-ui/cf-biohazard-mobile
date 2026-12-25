import * as THREE from 'three';
import { GameModeBase, type TargetSpawnSpec } from './GameModeBase';
import type {
  BioSkillHUDState,
  CombatTarget,
  Faction,
  ScoreboardEntry,
  SpawnPoint,
} from '@/types/game';
import type { PlayerMoveModifiers } from '@/physics/PlayerController';
import type { WeaponHitReport } from '@/combat/WeaponSystem';

const TRANSFORM_COOLDOWN = 4.0;
const SCATTER_DURATION = 15.0;

/**
 * 生化模式（16 人局完整对局循环：1 玩家 + 15 Bot）：
 * 1. 开局 15 秒人类分散倒计时，全员 15 名人类 Bot 主动奔赴金字塔高台、窄道笼子与东高台抱团布防
 * 2. 倒计时归零，随机转化 2 名高血量红色发光【生化母体】（带加速狂暴技能）
 * 3. 幽灵抓伤人类触发感染变身（玩家带防化服护甲可抗 1 爪，破甲后再次被抓将被感染）
 * 4. 定时空投弹药补给箱补充全弹药与护甲；近战刀杀残血幽灵可使其彻底死亡
 * 5. 最后存活 1~2 名人类弹出【变身幽灵猎手】（双持尼泊尔重击 + 7000 HP + 极速）
 * 6. 胜负结算：守到倒计时结束或彻底消灭全部幽灵 -> 人类胜；全员被感染/阵亡 -> 生化胜
 */
export class BiohazardMode extends GameModeBase {
  public readonly id = 'biohazard' as const;
  public readonly name = '生化模式 16人局';
  public readonly mapName = '生化金字塔 · BIO PYRAMID';
  public readonly description =
    '16人局（1玩家+15Bot）：开局15秒分散守高台/笼子，随机诞生2名红色发光狂暴母体，定时刷新弹药补给箱！';

  private transformCooldown = 0;
  private outbreakCountdown = SCATTER_DURATION;
  private lastTickSecond = 15;
  private outbreakTriggered = false;
  private hunterAnnounced = false;
  private regenTimer = 0;

  private aliveHumans = 16;
  private remainingMutantThreats = 0;

  private onOutbreakTrigger?: () => Array<{ name: string; pos: THREE.Vector3 }>;
  private onRefillPlayerAmmo?: () => void;

  public setBioHandlers(handlers: {
    onOutbreakTrigger: () => Array<{ name: string; pos: THREE.Vector3 }>;
    onRefillPlayerAmmo: () => void;
  }): void {
    this.onOutbreakTrigger = handlers.onOutbreakTrigger;
    this.onRefillPlayerAmmo = handlers.onRefillPlayerAmmo;
  }

  public isOutbreakActive(): boolean {
    return this.outbreakTriggered;
  }

  protected onInit(): void {
    this.timerSeconds = 180;
    this.leftTeamName = '存活人类';
    this.rightTeamName = '生化幽灵';
    this.targetScore = 16;
    this.playerForm = 'human';
    this.playerAlive = true;
    this.playerRespawnTimer = 0;
    this.playerInvincibleTimer = 2.0;
    this.playerHp = 200;
    this.playerMaxHp = 200;
    this.playerArmor = 100;
    this.transformCooldown = 0;
    this.outbreakCountdown = SCATTER_DURATION;
    this.lastTickSecond = 15;
    this.outbreakTriggered = false;
    this.hunterAnnounced = false;
    this.aliveHumans = 16;
    this.remainingMutantThreats = 0;
  }

  protected onStart(): void {
    this.leftScore = 16;
    this.rightScore = 0;
    this.setBanner('生化倒计时 15 秒！请迅速分散抢占金字塔高台或窄道笼子！', 'bio', 4.5);
    this.addKillFeed('指挥部', '16人局', '15秒后将随机诞生 2 名高血量生化母体', 'green');
  }

  public syncPopulation(
    aliveHumans: number,
    _aliveMutants: number,
    remainingMutantThreats: number,
    targets: readonly CombatTarget[]
  ): void {
    this.aliveHumans = aliveHumans;
    this.remainingMutantThreats = remainingMutantThreats;
    this.leftScore = aliveHumans;
    this.rightScore = remainingMutantThreats;

    if (!this.outbreakTriggered || this.matchEnded) return;

    // Trigger Ghost Hunter transformation prompt when 1~2 humans remain!
    if (
      !this.hunterAnnounced &&
      this.playerAlive &&
      this.playerForm === 'human' &&
      this.aliveHumans <= 2 &&
      this.aliveHumans >= 1 &&
      this.remainingMutantThreats > 0
    ) {
      this.hunterAnnounced = true;
      this.setBanner('仅剩最后人类！按 E 或点击屏幕【变身幽灵猎手】！', 'hunter', 6.0);
      this.addKillFeed('警报', '终极英雄', '幽灵猎手变身已解锁（双持尼泊尔重击）', 'cyan', '⚔ 猎手就绪');
      this.ctx.events.emit('toast', {
        text: '仅剩最后人类！点击【变身幽灵猎手】化身双持尼泊尔英雄！',
        tone: 'hunter',
      });
    }

    // Check Victory / Defeat conditions
    if (this.remainingMutantThreats === 0) {
      const playerWins = this.playerForm !== 'bio_mutant';
      this.finishMatch(
        playerWins ? 'victory' : 'defeat',
        '人类阵营胜利！',
        '所有生化幽灵已被近战彻底消灭！',
        targets
      );
    } else if (this.aliveHumans === 0) {
      const playerWins = this.playerForm === 'bio_mutant';
      this.finishMatch(
        playerWins ? 'victory' : 'defeat',
        '生化幽灵获胜！',
        '场上 16 名人类已全部被感染，生化病毒彻底蔓延！',
        targets
      );
    }
  }

  public onAllyInfected(victimName: string, attackerName: string): void {
    this.addKillFeed(attackerName, '病毒感染', victimName, 'red', '☣ 感染');
    this.ctx.audio.playBioTransform(true);
  }

  public onMotherBerserk(motherName: string): void {
    this.addKillFeed(motherName, '加速狂暴', '进入狂暴冲锋状态！', 'red', '⚡ 狂暴');
  }

  public onSupplyCrateSpawned(spotName: string): void {
    this.setBanner(`弹药补给箱空投刷新：【${spotName}】可拾取补满弹药与护甲！`, 'info', 3.4);
    this.addKillFeed('空投支援', '补给箱', `${spotName} 已刷新`, 'cyan', '📦 弹药');
  }

  public override onSupplyCratePickedUp(spotName: string): void {
    this.playerArmor = Math.max(this.playerArmor, 100);
    this.playerHp = Math.min(this.playerMaxHp, this.playerHp + 60);
    this.onRefillPlayerAmmo?.();
    this.ctx.audio.playSupplyPickup();
    this.addKillFeed('你', '拾取补给', `${spotName}（全武器满弹+防化服）`, 'cyan', '📦 满弹');
    this.ctx.events.emit('toast', {
      text: '已拾取弹药补给箱：全武器弹药已补满，防化服护甲 +100！',
      tone: 'hunter',
    });
  }

  /**
   * 幽灵抓伤玩家：
   * - 普通人类若有防化服护甲：先破甲并给予 1.2s 缓冲保护；无护甲再次被抓则【感染变身】为生化幽灵！
   * - 幽灵猎手（7000 HP）：承受高额近战伤害而不被一爪感染，归零则阵亡。
   */
  public onMutantScratchPlayer(
    attackerName: string,
    isMother: boolean,
    targets: readonly CombatTarget[]
  ): void {
    if (this.matchEnded || !this.playerAlive || this.playerInvincibleTimer > 0) return;

    if (this.playerForm === 'ghost_hunter') {
      const dmg = isMother ? 340 : 185;
      this.onPlayerDamaged(dmg, attackerName, isMother ? '母体利爪' : '幽灵利爪', targets);
      return;
    }

    if (this.playerForm === 'human') {
      this.ctx.audio.playDamageTaken();
      if (this.playerArmor > 0) {
        this.playerArmor = 0;
        this.playerInvincibleTimer = 1.4;
        this.setBanner(`防化服被 ${attackerName} 击碎！快拉开距离避免被感染！`, 'warning', 2.8);
        this.ctx.events.emit('toast', { text: '防化服护甲已碎！再次被抓将触发感染！', tone: 'warning' });
      } else {
        // Infected into Bio Mutant!
        this.playerForm = 'bio_mutant';
        this.playerMaxHp = 3200;
        this.playerHp = 3200;
        this.playerArmor = 0;
        this.deaths += 1;
        this.streak = 0;
        this.playerInvincibleTimer = 2.0;

        const atkBot = targets.find((t) => t.name === attackerName);
        if (atkBot) {
          atkBot.kills += 1;
          atkBot.score += 200;
        }

        this.addKillFeed(attackerName, '病毒感染', '你（已变异为生化幽灵）', 'red', '☣ 感染');
        this.setBanner(`你被 ${attackerName} 感染！化身为生化幽灵，去狩猎剩余人类吧！`, 'bio', 4.5);
        this.ctx.audio.playBioTransform(true);
        this.ctx.events.emit('playerFormChanged', { form: 'bio_mutant' });
      }
    }
  }

  public override onPlayerDamaged(
    damage: number,
    attackerName: string,
    weaponTag: string,
    _targets: readonly CombatTarget[]
  ): void {
    if (this.matchEnded || !this.playerAlive || this.playerInvincibleTimer > 0) return;

    let rem = damage;
    if (this.playerArmor > 0) {
      const absorb = Math.min(this.playerArmor, Math.round(rem * 0.4));
      this.playerArmor = Math.max(0, this.playerArmor - absorb);
      rem -= absorb;
    }
    this.playerHp = Math.max(0, Math.round(this.playerHp - rem));
    this.ctx.audio.playDamageTaken();

    if (this.playerHp <= 0) {
      this.deaths += 1;
      this.streak = 0;
      this.addKillFeed(attackerName, weaponTag, '你', 'red');

      if (this.playerForm === 'bio_mutant') {
        // Infected player respawns as Mutant in 3s with 2s shield
        this.playerAlive = false;
        this.playerRespawnTimer = 3.0;
        this.setBanner(`已被人类火力击倒 · 3 秒后作为生化幽灵重生`, 'warning', 3.0);
      } else {
        // Ghost Hunter defeated!
        this.playerAlive = false;
        this.playerRespawnTimer = 0;
        this.setBanner(`幽灵猎手已被 ${attackerName} 击败！`, 'warning', 4.0);
      }
    }
  }

  protected onUpdate(dt: number, _targets: readonly CombatTarget[]): void {
    // Respawn if infected player died
    if (!this.playerAlive && this.playerForm === 'bio_mutant' && this.playerRespawnTimer > 0) {
      this.playerRespawnTimer -= dt;
      if (this.playerRespawnTimer <= 0) {
        this.playerAlive = true;
        this.playerHp = this.playerMaxHp;
        this.playerInvincibleTimer = 2.0;
        this.ctx.onPlayerRespawn();
        this.setBanner('生化幽灵已复活 · 2 秒护盾保护中', 'bio', 2.0);
      }
    }

    // 15-Second Human Scatter Countdown
    if (!this.outbreakTriggered) {
      this.outbreakCountdown = Math.max(0, this.outbreakCountdown - dt);
      const sec = Math.ceil(this.outbreakCountdown);
      if (sec !== this.lastTickSecond && sec > 0) {
        this.lastTickSecond = sec;
        if (sec <= 10) {
          this.setBanner(
            `生化母体出现倒计时：${sec} 秒 · 快抢占高台或窄道笼子！`,
            sec <= 5 ? 'warning' : 'bio',
            1.2
          );
          this.ctx.audio.playCountdownTick(sec <= 5);
        }
      }

      if (this.outbreakCountdown <= 0) {
        this.outbreakTriggered = true;
        const mothers = this.onOutbreakTrigger?.() ?? [];
        const names = mothers.map((m) => m.name).join('、') || '2名生化母体';
        this.setBanner(`生化危机爆发！${names}（高血量红光狂暴）已降临广场！`, 'warning', 4.5);
        this.addKillFeed('生化爆发', '母体降临', `${names} 正在加速冲锋！`, 'red', '☣ 2名母体');
        this.ctx.audio.playBioTransform(true);
      }
    }

    if (this.transformCooldown > 0) {
      this.transformCooldown = Math.max(0, this.transformCooldown - dt);
    }

    if (this.playerAlive && this.playerHp < this.playerMaxHp) {
      this.regenTimer += dt;
      if (this.regenTimer >= 1.2) {
        this.regenTimer = 0;
        const heal =
          this.playerForm === 'ghost_hunter' ? 85 : this.playerForm === 'bio_mutant' ? 80 : 3;
        this.playerHp = Math.min(this.playerMaxHp, this.playerHp + heal);
      }
    }
  }

  protected onTimerExpired(targets: readonly CombatTarget[]): void {
    const humansSurvived = this.aliveHumans > 0;
    const playerWins =
      (humansSurvived && this.playerForm !== 'bio_mutant') ||
      (!humansSurvived && this.playerForm === 'bio_mutant');
    this.finishMatch(
      playerWins ? 'victory' : 'defeat',
      humansSurvived ? '人类阵营生存胜利！' : '生化阵营获胜！',
      humansSurvived
        ? `成功坚守至 180 秒结束，仍有 ${this.aliveHumans} 名人类存活！`
        : '人类防线全面失守！',
      targets
    );
  }

  public getPlayerFaction(): Faction {
    return this.playerForm === 'bio_mutant' ? 'mutant' : 'human';
  }

  public getPlayerFactionLabel(): string {
    if (this.playerForm === 'ghost_hunter') return '幽灵猎手 · GHOST HUNTER';
    if (this.playerForm === 'bio_mutant') return '生化幽灵 · INFECTED';
    return '人类佣兵 · SURVIVOR';
  }

  public isHostile(target: CombatTarget): boolean {
    if (!target.alive) return false;
    if (!this.outbreakTriggered) return false;
    if (this.playerForm === 'bio_mutant') {
      return !target.isMutant && target.faction === 'human';
    }
    return target.isMutant;
  }

  public getPlayerMoveModifiers(): PlayerMoveModifiers {
    if (this.playerForm === 'ghost_hunter') {
      return { speedMultiplier: 1.38, jumpMultiplier: 1.24 };
    }
    if (this.playerForm === 'bio_mutant') {
      return { speedMultiplier: 1.36, jumpMultiplier: 1.28 };
    }
    return { speedMultiplier: 1.04, jumpMultiplier: 1.05 };
  }

  public override onTriggerGhostHunterTransform(): boolean {
    if (!this.outbreakTriggered || this.playerForm === 'ghost_hunter' || !this.playerAlive) return false;
    if (this.playerForm === 'bio_mutant') return false;
    if (this.aliveHumans > 2) {
      this.ctx.events.emit('toast', {
        text: `当前存活人类 ${this.aliveHumans} 名，仅剩 1~2 名人类时可变身幽灵猎手`,
        tone: 'warning',
      });
      return false;
    }

    this.playerForm = 'ghost_hunter';
    this.playerMaxHp = 7000;
    this.playerHp = 7000;
    this.playerArmor = 500;
    this.playerInvincibleTimer = 2.0;

    this.setBanner('幽灵猎手降临！双持尼泊尔重击一刀彻底消灭幽灵！', 'hunter', 4.5);
    this.addKillFeed('你', '英雄觉醒', '变身为 幽灵猎手（7000 HP + 双持尼泊尔）', 'cyan', '⚔ 猎手');
    this.ctx.audio.playGhostHunterFanfare();
    this.emitSpecialEmblem('GHOST HUNTER', '幽灵猎手降临 · 双持尼泊尔就绪', 'hunter', 'cyan');
    this.ctx.events.emit('playerFormChanged', { form: 'ghost_hunter' });
    return true;
  }

  public override onTriggerBioTransform(): boolean {
    if (this.playerForm === 'human' && this.outbreakTriggered && this.aliveHumans <= 2) {
      return this.onTriggerGhostHunterTransform();
    }
    if (!this.outbreakTriggered) {
      this.ctx.events.emit('toast', { text: '请等待 15 秒生化母体爆发倒计时结束', tone: 'info' });
      return false;
    }
    if (this.transformCooldown > 0) {
      this.ctx.events.emit('toast', {
        text: `变身冷却中 (${this.transformCooldown.toFixed(1)}s)`,
        tone: 'warning',
      });
      return false;
    }

    const nextForm = this.playerForm === 'bio_mutant' ? 'human' : 'bio_mutant';
    this.playerForm = nextForm;
    this.transformCooldown = TRANSFORM_COOLDOWN;

    if (nextForm === 'bio_mutant') {
      this.playerMaxHp = 3200;
      this.playerHp = 3200;
      this.playerArmor = 0;
      this.setBanner('主动化身生化幽灵（高机动 + 超级跳跃 + 利爪）', 'bio', 3.0);
      this.ctx.audio.playBioTransform(true);
    } else {
      this.playerMaxHp = 200;
      this.playerHp = 200;
      this.playerArmor = 100;
      this.setBanner('形态还原 · 人类佣兵重火力就绪', 'info', 2.4);
      this.ctx.audio.playBioTransform(false);
    }
    this.ctx.events.emit('playerFormChanged', { form: this.playerForm });
    return true;
  }

  public getPlayerSpawnPoint(): SpawnPoint {
    return { position: new THREE.Vector3(1.5, 0.3, 18.5), yaw: 0, faction: 'human' };
  }

  /**
   * 16 人局：15 名初始人类 Bot（分别抢占金字塔主高台、西侧窄道笼子、东南瞭望高台抱团集火！）
   */
  public getDesiredTargetConfigs(): TargetSpawnSpec[] {
    const specs: TargetSpawnSpec[] = [];

    // Group A (6 Bots): Climb West/East ramps to North Pyramid High Platform (Y=3.6m)
    const highGroundBots: Array<{ name: string; start: [number, number, number]; rampX: number; perch: [number, number, number] }> = [
      { name: '佣兵·猎鹰', start: [-6.5, 0, 14], rampX: -7.6, perch: [-4.6, 3.6, -14.8] },
      { name: '佣兵·战狼', start: [-4.0, 0, 11], rampX: -7.6, perch: [-2.2, 3.6, -15.2] },
      { name: '佣兵·苍龙', start: [-1.5, 0, 12], rampX: -7.6, perch: [0.0, 3.6, -15.5] },
      { name: '佣兵·火凤', start: [3.5, 0, 12], rampX: 7.6, perch: [2.4, 3.6, -15.2] },
      { name: '佣兵·雷神', start: [6.0, 0, 11], rampX: 7.6, perch: [4.6, 3.6, -14.8] },
      { name: '佣兵·孤狼', start: [8.0, 0, 9], rampX: 7.6, perch: [7.4, 3.6, -15.6] },
    ];

    highGroundBots.forEach((b, idx) => {
      specs.push({
        id: `bio_bot_hg_${idx}`,
        name: b.name,
        faction: 'human',
        isMutant: false,
        maxHp: 180,
        speed: 4.1 + (idx % 2) * 0.3,
        waypoints: [
          { x: b.start[0], y: b.start[1], z: b.start[2] },
          { x: b.rampX, y: 0, z: -3.5 },
          { x: b.rampX, y: 3.6, z: -14.5 },
          { x: b.perch[0], y: b.perch[1], z: b.perch[2] },
        ],
      });
    });

    // Group B (5 Bots): Funnel cleanly into West Narrow-Corridor "Cage" (窄道笼子抱团守点!)
    const cageBots: Array<{ name: string; start: [number, number, number]; inside: [number, number, number] }> = [
      { name: '佣兵·铁盾', start: [-5.0, 0, 12], inside: [-18.2, 0, 6.2] },
      { name: '佣兵·暗哨', start: [-6.5, 0, 9], inside: [-19.8, 0, 5.2] },
      { name: '佣兵·影刃', start: [-7.5, 0, 7], inside: [-21.4, 0, 6.5] },
      { name: '佣兵·玄武', start: [-5.5, 0, 5], inside: [-19.6, 0, 8.2] },
      { name: '佣兵·赤焰', start: [-7.0, 0, 4], inside: [-22.4, 0, 8.0] },
    ];

    cageBots.forEach((b, idx) => {
      specs.push({
        id: `bio_bot_cage_${idx}`,
        name: b.name,
        faction: 'human',
        isMutant: false,
        maxHp: 180,
        speed: 4.2 + (idx % 2) * 0.25,
        waypoints: [
          { x: b.start[0], y: b.start[1], z: b.start[2] },
          { x: -8.0, y: 0, z: 6.5 },
          { x: -16.8, y: 0, z: 6.5 },
          { x: b.inside[0], y: b.inside[1], z: b.inside[2] },
        ],
      });
    });

    // Group C (4 Bots): Rush up East Watchtower Ramp (东南瞭望高台 Y=3.0m)
    const eastBots: Array<{ name: string; start: [number, number, number]; perch: [number, number, number] }> = [
      { name: '佣兵·白虎', start: [10.0, 0, 19], perch: [17.8, 3.0, 8.5] },
      { name: '佣兵·朱雀', start: [12.5, 0, 21], perch: [20.5, 3.0, 8.2] },
      { name: '佣兵·狂鲨', start: [14.0, 0, 18], perch: [22.2, 3.0, 10.8] },
      { name: '佣兵·青霜', start: [11.5, 0, 15], perch: [18.5, 3.0, 12.2] },
    ];

    eastBots.forEach((b, idx) => {
      specs.push({
        id: `bio_bot_east_${idx}`,
        name: b.name,
        faction: 'human',
        isMutant: false,
        maxHp: 180,
        speed: 4.1 + (idx % 2) * 0.25,
        waypoints: [
          { x: b.start[0], y: b.start[1], z: b.start[2] },
          { x: 18.2, y: 0, z: 23.2 },
          { x: 18.2, y: 3.0, z: 14.5 },
          { x: b.perch[0], y: b.perch[1], z: b.perch[2] },
        ],
      });
    });

    return specs;
  }

  public onTargetKilled(report: WeaponHitReport, _targets: readonly CombatTarget[]): void {
    if (this.matchEnded) return;
    this.registerKillStreakAndEmblem(report);

    const badge = report.permanentKill
      ? '🔪 彻底消灭'
      : report.headshot
        ? '☠ 爆头'
        : '火力击杀';

    this.addKillFeed(
      '你',
      report.weapon.shortName,
      report.target.name,
      report.permanentKill ? 'cyan' : report.headshot ? 'gold' : 'green',
      badge
    );

    if (report.permanentKill) {
      this.setBanner(`近战斩杀！${report.target.name} 已彻底死亡（不可复活）`, 'hunter', 2.8);
    }
  }

  public override onBotKilledBot(
    attackerName: string,
    attackerFaction: Faction,
    weaponTag: string,
    victimName: string,
    _victimFaction: Faction,
    headshot: boolean
  ): void {
    if (this.matchEnded) return;
    this.addKillFeed(
      attackerName,
      weaponTag,
      victimName,
      attackerFaction === 'human' ? 'blue' : 'red',
      headshot ? '☠ 爆头' : undefined
    );
  }

  protected buildScoreboard(targets: readonly CombatTarget[]): ScoreboardEntry[] {
    const entries: ScoreboardEntry[] = [
      {
        id: 'PLAYER',
        name: '你 (指挥官)',
        isPlayer: true,
        teamSide: this.playerForm === 'bio_mutant' ? 'right' : 'left',
        roleLabel:
          this.playerForm === 'ghost_hunter'
            ? '幽灵猎手'
            : this.playerForm === 'bio_mutant'
              ? '感染幽灵'
              : '人类佣兵',
        kills: this.kills,
        deaths: this.deaths,
        score: this.playerScore,
        alive: this.playerAlive,
        highlight: this.playerForm === 'ghost_hunter' ? 'hunter' : 'player',
      },
    ];

    for (const b of targets) {
      entries.push({
        id: b.id,
        name: b.name,
        isPlayer: false,
        teamSide: b.isMutant ? 'right' : 'left',
        roleLabel: b.permanentlyDead
          ? '已彻底消灭'
          : b.isMotherMutant
            ? b.isBerserk
              ? '母体·狂暴'
              : '生化母体'
            : b.isMutant
              ? '生化幽灵'
              : '人类佣兵',
        kills: b.kills,
        deaths: b.deaths,
        score: b.score,
        alive: b.alive && !b.permanentlyDead,
        highlight: b.permanentlyDead ? 'dead' : b.isMotherMutant ? 'mother' : undefined,
      });
    }

    return entries.sort((a, b) => b.score - a.score || b.kills - a.kills);
  }

  public getBioSkillState(): BioSkillHUDState {
    const canBecomeGhostHunter =
      this.outbreakTriggered &&
      this.playerAlive &&
      this.playerForm === 'human' &&
      this.aliveHumans <= 2 &&
      this.aliveHumans >= 1;

    return {
      visible: true,
      ready: canBecomeGhostHunter ? true : this.outbreakTriggered && this.transformCooldown <= 0,
      active: this.playerForm !== 'human',
      isMutant: this.playerForm === 'bio_mutant',
      isGhostHunter: this.playerForm === 'ghost_hunter',
      canBecomeGhostHunter,
      outbreakCountdown: this.outbreakCountdown,
      aliveHumans: this.aliveHumans,
      aliveMutants: this.remainingMutantThreats,
      cooldownRemaining: canBecomeGhostHunter ? 0 : this.transformCooldown,
      cooldownTotal: TRANSFORM_COOLDOWN,
      label: canBecomeGhostHunter
        ? '变身猎手'
        : this.playerForm === 'ghost_hunter'
          ? '幽灵猎手'
          : this.playerForm === 'bio_mutant'
            ? '还原人类'
            : !this.outbreakTriggered
              ? `${Math.ceil(this.outbreakCountdown)}s`
              : '生化变身',
      hint: canBecomeGhostHunter
        ? '仅剩最后人类！点击变身幽灵猎手'
        : '高台/笼子集火压制，残血切尼泊尔彻底刀杀',
    };
  }
}
