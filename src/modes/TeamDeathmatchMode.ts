import * as THREE from 'three';
import { GameModeBase, type TargetSpawnSpec } from './GameModeBase';
import type {
  BioSkillHUDState,
  CombatTarget,
  Faction,
  ScoreboardEntry,
  SpawnPoint,
} from '@/types/game';
import type { WeaponHitReport } from '@/combat/WeaponSystem';

/**
 * 团队竞技模式（5v5 完整单机对局循环）：
 * - 1 玩家 + 4 保卫者 AI vs 5 潜伏者 AI，率先达到 40 击杀获胜
 * - 玩家与 AI 阵亡均执行 3 秒复活倒计时 + 2 秒无敌护盾
 * - AI 具备巡逻、Raycast 视野遮挡检测、交火左右急停平移对枪与残血寻找掩体逻辑
 */
export class TeamDeathmatchMode extends GameModeBase {
  public readonly id = 'tdm' as const;
  public readonly name = '团队竞技 5v5';
  public readonly mapName = '运输船 · TRANSPORT SHIP';
  public readonly description = '5v5 保卫者 vs 潜伏者，先达 40 杀获胜；3 秒复活 + 2 秒无敌护盾，AI 急停对枪与残血躲掩体。';

  private regenDelay = 0;

  protected onInit(): void {
    this.timerSeconds = 480;
    this.leftTeamName = '保卫者';
    this.rightTeamName = '潜伏者';
    this.targetScore = 40;
    this.playerHp = 100;
    this.playerMaxHp = 100;
    this.playerArmor = 100;
    this.playerForm = 'human';
    this.playerAlive = true;
    this.playerRespawnTimer = 0;
    this.playerInvincibleTimer = 2.0;
  }

  protected onStart(): void {
    this.setBanner('5v5 团队竞技开始 · 率先达到 40 击杀获胜（复活附带 2 秒无敌护盾）', 'info', 4.0);
    this.addKillFeed('指挥部', '5v5', '保卫者 5 人小队已部署运输船', 'blue');
  }

  protected onUpdate(dt: number, _targets: readonly CombatTarget[]): void {
    if (!this.playerAlive) {
      this.playerRespawnTimer -= dt;
      if (this.playerRespawnTimer <= 0) {
        this.playerAlive = true;
        this.playerRespawnTimer = 0;
        this.playerHp = this.playerMaxHp;
        this.playerArmor = 100;
        this.playerInvincibleTimer = 2.0;
        this.ctx.onPlayerRespawn();
        this.setBanner('已重新部署 · 2 秒无敌护盾保护中', 'info', 2.0);
      }
      return;
    }

    // Slow out-of-combat health regen after 4s without damage
    if (this.regenDelay > 0) {
      this.regenDelay -= dt;
    } else if (this.playerHp < this.playerMaxHp) {
      this.playerHp = Math.min(this.playerMaxHp, Math.round(this.playerHp + 10 * dt));
    }
  }

  protected onTimerExpired(targets: readonly CombatTarget[]): void {
    if (this.leftScore > this.rightScore) {
      this.finishMatch('victory', '保卫者胜利！', `时间结束 · 比分 ${this.leftScore} : ${this.rightScore}`, targets);
    } else if (this.leftScore < this.rightScore) {
      this.finishMatch('defeat', '潜伏者获胜', `时间结束 · 比分 ${this.leftScore} : ${this.rightScore}`, targets);
    } else {
      this.finishMatch('draw', '平局休战', `双方势均力敌 · ${this.leftScore} : ${this.rightScore}`, targets);
    }
  }

  public getPlayerFaction(): Faction {
    return 'defender';
  }

  public getPlayerFactionLabel(): string {
    return '保卫者 · GLOBAL RISK';
  }

  public isHostile(target: CombatTarget): boolean {
    return target.faction === 'attacker';
  }

  public getPlayerSpawnPoint(): SpawnPoint {
    const defenderSpawns = this.ctx.spawnPoints.filter((s) => s.faction === 'defender');
    if (defenderSpawns.length > 0) {
      const idx = Math.floor(Math.random() * defenderSpawns.length);
      return defenderSpawns[idx];
    }
    return { position: new THREE.Vector3(0, 0.05, 27), yaw: 0, faction: 'defender' };
  }

  /**
   * 5v5 全员编队：4 名保卫者队友 AI + 5 名潜伏者敌军 AI（+ 1 名玩家 = 10 人满编）
   */
  public getDesiredTargetConfigs(): TargetSpawnSpec[] {
    const specs: TargetSpawnSpec[] = [];

    // 4 Allied Defender Bots (Blue Team)
    const allyRoutes: Array<{ name: string; wps: Array<{ x: number; y: number; z: number }> }> = [
      {
        name: '保卫者·飞虎',
        wps: [
          { x: -4.8, y: 0, z: 25.0 },
          { x: -11.4, y: 0, z: 10.0 },
          { x: -11.4, y: 0, z: -2.0 },
          { x: -6.2, y: 0, z: 4.0 },
        ],
      },
      {
        name: '保卫者·斯沃特',
        wps: [
          { x: 4.8, y: 0, z: 25.0 },
          { x: 11.4, y: 0, z: 10.0 },
          { x: 11.4, y: 0, z: -2.0 },
          { x: 6.2, y: 0, z: 4.0 },
        ],
      },
      {
        name: '保卫者·奥摩',
        wps: [
          { x: -1.6, y: 0, z: 24.0 },
          { x: -1.8, y: 0, z: 7.0 },
          { x: 1.8, y: 0, z: -4.0 },
          { x: -1.8, y: 0, z: 4.0 },
        ],
      },
      {
        name: '保卫者·猎狐',
        wps: [
          { x: 0, y: 0, z: 22.0 },
          { x: 0, y: -2.6, z: 9.0 },
          { x: 0, y: -2.6, z: -9.0 },
          { x: 0, y: -2.6, z: 4.0 },
        ],
      },
    ];

    allyRoutes.forEach((ally, idx) => {
      specs.push({
        id: `tdm_ally_${idx}`,
        name: ally.name,
        faction: 'defender',
        isMutant: false,
        maxHp: 100,
        speed: 3.35 + (idx % 2) * 0.35,
        waypoints: ally.wps,
      });
    });

    // 5 Enemy Attacker Bots (Red Team)
    const enemyRoutes: Array<{ name: string; wps: Array<{ x: number; y: number; z: number }> }> = [
      {
        name: '潜伏者·暗影',
        wps: [
          { x: -4.8, y: 0, z: -25.0 },
          { x: -11.4, y: 0, z: -10.0 },
          { x: -11.4, y: 0, z: 2.0 },
          { x: -6.2, y: 0, z: -4.0 },
        ],
      },
      {
        name: '潜伏者·毒蛇',
        wps: [
          { x: 4.8, y: 0, z: -25.0 },
          { x: 11.4, y: 0, z: -10.0 },
          { x: 11.4, y: 0, z: 2.0 },
          { x: 6.2, y: 0, z: -4.0 },
        ],
      },
      {
        name: '潜伏者·夜鹰',
        wps: [
          { x: 1.6, y: 0, z: -24.0 },
          { x: 1.8, y: 0, z: -7.0 },
          { x: -1.8, y: 0, z: 4.0 },
          { x: 1.8, y: 0, z: -4.0 },
        ],
      },
      {
        name: '潜伏者·铁锤',
        wps: [
          { x: -11.4, y: 2.8, z: -16.0 },
          { x: -11.4, y: 2.8, z: -13.0 },
          { x: -7.6, y: 2.8, z: -10.0 },
          { x: -11.4, y: 2.8, z: -15.5 },
        ],
      },
      {
        name: '潜伏者·赤狐',
        wps: [
          { x: 0, y: 0, z: -22.0 },
          { x: 0, y: -2.6, z: -9.0 },
          { x: 0, y: -2.6, z: 9.0 },
          { x: 0, y: -2.6, z: -4.0 },
        ],
      },
    ];

    enemyRoutes.forEach((enemy, idx) => {
      specs.push({
        id: `tdm_enemy_${idx}`,
        name: enemy.name,
        faction: 'attacker',
        isMutant: false,
        maxHp: 100,
        speed: 3.35 + (idx % 3) * 0.25,
        waypoints: enemy.wps,
      });
    });

    return specs;
  }

  public onTargetKilled(report: WeaponHitReport, targets: readonly CombatTarget[]): void {
    if (this.matchEnded) return;
    this.leftScore += 1;
    this.registerKillStreakAndEmblem(report);

    const isMelee = report.weapon.category === 'melee';
    const badge = report.headshot ? '☠ 爆头' : isMelee ? '🔪 刀杀' : undefined;
    this.addKillFeed(
      '你',
      report.weapon.shortName,
      report.target.name,
      report.headshot ? 'gold' : isMelee ? 'cyan' : 'blue',
      badge
    );

    this.checkWinCondition(targets);
  }

  public override onBotKilledBot(
    attackerName: string,
    attackerFaction: Faction,
    weaponTag: string,
    victimName: string,
    _victimFaction: Faction,
    headshot: boolean,
    targets: readonly CombatTarget[]
  ): void {
    if (this.matchEnded) return;
    if (attackerFaction === 'defender') {
      this.leftScore += 1;
    } else {
      this.rightScore += 1;
    }

    this.addKillFeed(
      attackerName,
      weaponTag,
      victimName,
      attackerFaction === 'defender' ? 'blue' : 'red',
      headshot ? '☠ 爆头' : undefined
    );

    this.checkWinCondition(targets);
  }

  public override onPlayerDamaged(
    damage: number,
    attackerName: string,
    weaponTag: string,
    targets: readonly CombatTarget[]
  ): void {
    if (this.matchEnded || !this.playerAlive || this.playerInvincibleTimer > 0) return;

    this.regenDelay = 4.0;
    let rem = damage;
    if (this.playerArmor > 0) {
      const absorb = Math.min(this.playerArmor, Math.round(rem * 0.45));
      this.playerArmor = Math.max(0, this.playerArmor - absorb);
      rem -= absorb;
    }
    this.playerHp = Math.max(0, Math.round(this.playerHp - rem));
    this.ctx.audio.playDamageTaken();

    if (this.playerHp <= 0) {
      this.playerAlive = false;
      this.playerRespawnTimer = 3.0;
      this.deaths += 1;
      this.streak = 0;
      this.rightScore += 1;

      const killerBot = targets.find((t) => t.name === attackerName);
      if (killerBot) {
        killerBot.kills += 1;
        killerBot.score += 100;
      }

      this.addKillFeed(attackerName, weaponTag, '你', 'red');
      this.setBanner(`你被 ${attackerName} 击倒 · 3 秒后复活`, 'warning', 3.0);
      this.checkWinCondition(targets);
    }
  }

  private checkWinCondition(targets: readonly CombatTarget[]): void {
    if (this.leftScore >= this.targetScore) {
      this.finishMatch(
        'victory',
        '保卫者胜利！',
        `率先达成 ${this.targetScore} 击杀目标（${this.leftScore} : ${this.rightScore}）`,
        targets
      );
    } else if (this.rightScore >= this.targetScore) {
      this.finishMatch(
        'defeat',
        '潜伏者获胜',
        `敌方率先达成 ${this.targetScore} 击杀目标（${this.leftScore} : ${this.rightScore}）`,
        targets
      );
    }
  }

  protected buildScoreboard(targets: readonly CombatTarget[]): ScoreboardEntry[] {
    const entries: ScoreboardEntry[] = [
      {
        id: 'PLAYER',
        name: '你 (指挥官)',
        isPlayer: true,
        teamSide: 'left',
        roleLabel: this.playerInvincibleTimer > 0 ? '保卫者 · 护盾' : '保卫者',
        kills: this.kills,
        deaths: this.deaths,
        score: this.playerScore,
        alive: this.playerAlive,
        highlight: 'player',
      },
    ];

    for (const b of targets) {
      entries.push({
        id: b.id,
        name: b.name,
        isPlayer: false,
        teamSide: b.faction === 'defender' ? 'left' : 'right',
        roleLabel: b.faction === 'defender' ? '保卫者' : '潜伏者',
        kills: b.kills,
        deaths: b.deaths,
        score: b.score,
        alive: b.alive,
      });
    }

    return entries.sort((a, b) => b.score - a.score || b.kills - a.kills);
  }

  public getBioSkillState(): BioSkillHUDState {
    return {
      visible: false,
      ready: false,
      active: false,
      isMutant: false,
      isGhostHunter: false,
      canBecomeGhostHunter: false,
      outbreakCountdown: 0,
      aliveHumans: 0,
      aliveMutants: 0,
      cooldownRemaining: 0,
      cooldownTotal: 1,
      label: '生化技能',
      hint: '仅生化模式可用',
    };
  }
}
