import type {
  BioSkillHUDState,
  CombatTarget,
  Faction,
  GameModeId,
  KillBannerEvent,
  KillFeedItem,
  MatchResultSummary,
  ModeHUDState,
  PlayerForm,
  ScoreboardEntry,
  SpawnPoint,
} from '@/types/game';
import type { PlayerMoveModifiers } from '@/physics/PlayerController';
import type { EventBus } from '@/core/EventBus';
import type { AudioManager } from '@/core/AudioManager';
import type { WeaponHitReport } from '@/combat/WeaponSystem';

export interface TargetSpawnSpec {
  id: string;
  name: string;
  faction: Faction;
  isMutant: boolean;
  maxHp: number;
  speed: number;
  waypoints: Array<{ x: number; y: number; z: number }>;
}

export interface GameModeContext {
  events: EventBus;
  audio: AudioManager;
  spawnPoints: SpawnPoint[];
  patrolRoutes: Array<Array<{ x: number; y: number; z: number }>>;
  onPlayerRespawn: () => void;
  onMatchEnded: (summary: MatchResultSummary) => void;
}

const STREAK_TITLES: Record<number, { title: string; subtitle: string }> = {
  2: { title: 'DOUBLE KILL', subtitle: '双杀连击' },
  3: { title: 'MULTI KILL', subtitle: '三连杀' },
  4: { title: 'ULTRA KILL', subtitle: '四连杀' },
  5: { title: 'UNSTOPPABLE', subtitle: '五连杀 · 势不可挡' },
  6: { title: 'GODLIKE', subtitle: '超神杀戮' },
};

/**
 * 游戏模式抽象基类：
 * 统一封装完整对局循环（存活/阵亡3s复活/2s无敌护盾、实时战绩板、胜负结算、连杀徽章与击杀播报）。
 */
export abstract class GameModeBase {
  public abstract readonly id: GameModeId;
  public abstract readonly name: string;
  public abstract readonly mapName: string;
  public abstract readonly description: string;

  protected ctx!: GameModeContext;
  protected running = false;
  protected matchEnded = false;
  protected matchResult: MatchResultSummary | null = null;

  protected timerSeconds = 300;
  protected leftTeamName = '保卫者';
  protected rightTeamName = '潜伏者';
  protected leftScore = 0;
  protected rightScore = 0;
  protected targetScore = 40;

  protected playerForm: PlayerForm = 'human';
  protected playerAlive = true;
  protected playerRespawnTimer = 0;
  protected playerInvincibleTimer = 2.0;
  protected playerHp = 100;
  protected playerMaxHp = 100;
  protected playerArmor = 100;

  protected kills = 0;
  protected headshots = 0;
  protected deaths = 0;
  protected playerScore = 0;
  protected streak = 0;
  protected maxStreak = 0;
  protected streakWindowTimer = 0;

  protected phaseBanner: string | null = null;
  protected phaseTone: ModeHUDState['phaseTone'] = 'info';
  protected bannerTimer = 0;

  private feedIdCounter = 1;
  private bannerIdCounter = 1;
  protected killFeed: KillFeedItem[] = [];
  protected cachedScoreboard: ScoreboardEntry[] = [];

  public init(ctx: GameModeContext): void {
    this.ctx = ctx;
    this.killFeed = [];
    this.cachedScoreboard = [];
    this.kills = 0;
    this.headshots = 0;
    this.deaths = 0;
    this.playerScore = 0;
    this.streak = 0;
    this.maxStreak = 0;
    this.streakWindowTimer = 0;
    this.leftScore = 0;
    this.rightScore = 0;
    this.playerForm = 'human';
    this.playerAlive = true;
    this.playerRespawnTimer = 0;
    this.playerInvincibleTimer = 2.0;
    this.matchEnded = false;
    this.matchResult = null;
    this.onInit();
  }

  public start(): void {
    this.running = true;
    this.onStart();
  }

  public update(dt: number, targets: readonly CombatTarget[]): void {
    if (!this.running || this.matchEnded) return;

    if (this.playerInvincibleTimer > 0) {
      this.playerInvincibleTimer = Math.max(0, this.playerInvincibleTimer - dt);
    }

    if (this.timerSeconds > 0) {
      this.timerSeconds = Math.max(0, this.timerSeconds - dt);
      if (this.timerSeconds <= 0) {
        this.onTimerExpired(targets);
      }
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.phaseBanner = null;
      }
    }

    if (this.streakWindowTimer > 0) {
      this.streakWindowTimer -= dt;
      if (this.streakWindowTimer <= 0) {
        this.streak = 0;
      }
    }

    const now = performance.now();
    this.killFeed = this.killFeed.filter((item) => now - item.timestamp < 6000);

    this.onUpdate(dt, targets);
    this.cachedScoreboard = this.buildScoreboard(targets);
  }

  public stop(): void {
    this.running = false;
    this.onStop();
  }

  protected abstract onInit(): void;
  protected abstract onStart(): void;
  protected abstract onUpdate(dt: number, targets: readonly CombatTarget[]): void;
  protected abstract onTimerExpired(targets: readonly CombatTarget[]): void;
  protected abstract buildScoreboard(targets: readonly CombatTarget[]): ScoreboardEntry[];
  protected onStop(): void {
    // Optional override
  }

  public abstract getPlayerFaction(): Faction;
  public abstract getPlayerFactionLabel(): string;

  public getPlayerForm(): PlayerForm {
    return this.playerForm;
  }

  public isPlayerAlive(): boolean {
    return this.playerAlive;
  }

  public isPlayerInvincible(): boolean {
    return this.playerInvincibleTimer > 0;
  }

  public isPlayerMutant(): boolean {
    return this.playerForm === 'bio_mutant';
  }

  public isPlayerGhostHunter(): boolean {
    return this.playerForm === 'ghost_hunter';
  }

  public isMatchEnded(): boolean {
    return this.matchEnded;
  }

  public abstract isHostile(target: CombatTarget): boolean;
  public abstract getPlayerSpawnPoint(): SpawnPoint;
  public abstract getDesiredTargetConfigs(): TargetSpawnSpec[];
  public abstract getBioSkillState(): BioSkillHUDState;

  public getPlayerMoveModifiers(): PlayerMoveModifiers {
    return { speedMultiplier: 1.0, jumpMultiplier: 1.0 };
  }

  public onTriggerBioTransform(): boolean {
    return false;
  }

  public onTriggerGhostHunterTransform(): boolean {
    return false;
  }

  public onTargetDamaged(_report: WeaponHitReport): void {
    // Optional override
  }

  public abstract onTargetKilled(report: WeaponHitReport, targets: readonly CombatTarget[]): void;

  public onBotKilledBot(
    _attackerName: string,
    _attackerFaction: Faction,
    _weaponTag: string,
    _victimName: string,
    _victimFaction: Faction,
    _headshot: boolean,
    _targets: readonly CombatTarget[]
  ): void {
    // Implemented in subclasses
  }

  public onPlayerDamaged(
    _damage: number,
    _attackerName: string,
    _weaponTag: string,
    _targets: readonly CombatTarget[]
  ): void {
    // Implemented in subclasses
  }

  public onSupplyCratePickedUp(_spotName: string): void {
    // Implemented in BiohazardMode
  }

  protected finishMatch(
    outcome: MatchResultSummary['outcome'],
    title: string,
    reason: string,
    targets: readonly CombatTarget[]
  ): void {
    if (this.matchEnded) return;
    this.matchEnded = true;
    this.cachedScoreboard = this.buildScoreboard(targets);
    this.matchResult = {
      outcome,
      title,
      reason,
      modeName: this.name,
      mapName: this.mapName,
      leftTeamName: this.leftTeamName,
      leftScore: this.leftScore,
      rightTeamName: this.rightTeamName,
      rightScore: this.rightScore,
      playerKills: this.kills,
      playerHeadshots: this.headshots,
      playerDeaths: this.deaths,
      playerMaxStreak: this.maxStreak,
      scoreboard: [...this.cachedScoreboard],
    };
    this.ctx.audio.playMatchEnd(outcome === 'victory');
    this.ctx.onMatchEnded(this.matchResult);
  }

  protected registerKillStreakAndEmblem(report: WeaponHitReport): void {
    this.kills += 1;
    if (report.headshot) this.headshots += 1;
    this.playerScore += report.permanentKill ? 250 : report.headshot ? 150 : 100;
    this.streak += 1;
    if (this.streak > this.maxStreak) this.maxStreak = this.streak;
    this.streakWindowTimer = 6.5;

    const isMelee =
      report.weapon.category === 'melee' ||
      report.weapon.category === 'dual_kukri' ||
      report.weapon.category === 'bio_claw';

    this.ctx.audio.playStreakChime(this.streak, report.headshot, report.permanentKill);

    let event: KillBannerEvent;
    if (report.permanentKill) {
      event = {
        id: this.bannerIdCounter++,
        title: report.heavyAttack ? '重击 · 彻底消灭' : '刀杀 · 彻底消灭',
        subtitle: `${report.target.name} 已被永久清除`,
        icon: 'permakill',
        streakCount: this.streak,
        tone: 'cyan',
      };
    } else if (this.streak >= 2) {
      const meta = STREAK_TITLES[Math.min(6, this.streak)];
      event = {
        id: this.bannerIdCounter++,
        title: report.headshot ? `${meta.title} · 爆头` : meta.title,
        subtitle: `${meta.subtitle}（${this.streak} 连杀）`,
        icon: report.headshot ? 'headshot' : 'streak',
        streakCount: this.streak,
        tone: report.headshot ? 'gold' : 'red',
      };
    } else if (report.headshot) {
      event = {
        id: this.bannerIdCounter++,
        title: 'HEADSHOT',
        subtitle: '精准爆头 · 200% 伤害',
        icon: 'headshot',
        streakCount: 1,
        tone: 'gold',
      };
    } else if (isMelee) {
      event = {
        id: this.bannerIdCounter++,
        title: report.heavyAttack ? 'HEAVY SLASH' : 'MELEE KILL',
        subtitle: `${report.weapon.shortName} 近战斩杀`,
        icon: 'melee',
        streakCount: 1,
        tone: 'cyan',
      };
    } else {
      event = {
        id: this.bannerIdCounter++,
        title: 'KILL',
        subtitle: `使用 ${report.weapon.shortName} 击杀`,
        icon: 'streak',
        streakCount: 1,
        tone: 'red',
      };
    }

    this.ctx.events.emit('killBanner', event);
  }

  protected emitSpecialEmblem(
    title: string,
    subtitle: string,
    icon: KillBannerEvent['icon'],
    tone: KillBannerEvent['tone']
  ): void {
    this.ctx.events.emit('killBanner', {
      id: this.bannerIdCounter++,
      title,
      subtitle,
      icon,
      streakCount: 0,
      tone,
    });
  }

  protected setBanner(text: string, tone: ModeHUDState['phaseTone'] = 'info', duration = 3.2): void {
    this.phaseBanner = text;
    this.phaseTone = tone;
    this.bannerTimer = duration;
  }

  protected addKillFeed(
    attacker: string,
    weaponTag: string,
    victim: string,
    accent: KillFeedItem['accent'] = 'blue',
    badge?: string
  ): void {
    this.killFeed.unshift({
      id: this.feedIdCounter++,
      attacker,
      weaponTag,
      victim,
      badge,
      accent,
      timestamp: performance.now(),
    });
    if (this.killFeed.length > 5) {
      this.killFeed.length = 5;
    }
  }

  public getHUDState(): ModeHUDState {
    return {
      modeId: this.id,
      modeName: this.name,
      mapName: this.mapName,
      timerSeconds: this.timerSeconds,
      leftTeamName: this.leftTeamName,
      leftScore: this.leftScore,
      rightTeamName: this.rightTeamName,
      rightScore: this.rightScore,
      targetScore: this.targetScore,
      playerFactionLabel: this.getPlayerFactionLabel(),
      playerForm: this.playerForm,
      playerAlive: this.playerAlive,
      playerRespawnTimer: this.playerRespawnTimer,
      playerInvincibleTimer: this.playerInvincibleTimer,
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      playerArmor: this.playerArmor,
      kills: this.kills,
      headshots: this.headshots,
      deaths: this.deaths,
      streak: this.streak,
      maxStreak: this.maxStreak,
      phaseBanner: this.phaseBanner,
      phaseTone: this.phaseTone,
      bioSkill: this.getBioSkillState(),
      killFeed: [...this.killFeed],
      scoreboard: this.cachedScoreboard,
      matchEnded: this.matchEnded,
      matchResult: this.matchResult,
    };
  }
}
