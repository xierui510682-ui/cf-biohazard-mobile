import * as THREE from 'three';

export type GameModeId = 'tdm' | 'biohazard';
export type QualityLevel = 'high' | 'medium' | 'low';
export type ControlPreference = 'auto' | 'desktop' | 'mobile';
export type ActiveControlMode = 'desktop' | 'mobile';
export type WeaponSlot = 0 | 1 | 2 | 3;
export type Faction = 'defender' | 'attacker' | 'human' | 'mutant';
export type AppScreen = 'menu' | 'playing' | 'paused' | 'ended';
export type SurfaceMaterialType = 'metal' | 'stone' | 'wood' | 'bio';
export type PlayerForm = 'human' | 'ghost_hunter' | 'bio_mutant';
export type BioLmgChoice = 'gatling_inferno' | 'rpk_dragon';
export type RifleChoice = 'ak47_fire' | 'm4a1_thunder';

export interface QualityPreset {
  id: QualityLevel;
  label: string;
  shortSpec: string;
  description: string;
  maxPixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  shadowType: THREE.ShadowMapType;
  postProcessing: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  pbrNormalMaps: boolean;
  fogEnabled: boolean;
  textureAnisotropy: number;
  maxPointLights: number;
  tracerEnabled: boolean;
  impactParticles: boolean;
  maxDecals: number;
  maxShells: number;
  maxParticles: number;
  exposure: number;
}

export interface WeaponConfig {
  id: string;
  name: string;
  shortName: string;
  category: 'rifle' | 'lmg' | 'pistol' | 'melee' | 'dual_kukri' | 'bio_claw';
  slot: WeaponSlot;
  damage: number;
  heavyDamage?: number;
  headshotMultiplier: number;
  fireRate: number;
  heavyFireRate?: number;
  automatic: boolean;
  magazineSize: number;
  reserveAmmo: number;
  reloadTime: number;
  range: number;
  heavyRange?: number;
  accurateShots: number;
  baseSpread: number;
  spraySpread: number;
  moveSpread: number;
  recoilPitch: number;
  recoilYaw: number;
  tRiseShots: number;
  tSwayAmplitude: number;
  adsFov: number;
  moveSpeedMultiplier: number;
  bioKnockback: number;
  bioSlowFactor: number;
  bioSlowDuration: number;
  canPermakillMutant: boolean;
  primaryColor: number;
  accentColor: number;
  glowColor: number;
  soundProfile: 'ak47' | 'm4a1' | 'deagle' | 'gatling' | 'rpk' | 'kukri' | 'bio_claw';
}

export interface InputSnapshot {
  moveX: number;
  moveZ: number;
  lookDeltaX: number;
  lookDeltaY: number;
  jump: boolean;
  walk: boolean;
  crouch: boolean;
  fire: boolean;
  aim: boolean;
  heavyAttack: boolean;
  reload: boolean;
  switchSlot: WeaponSlot | 'prev' | 'next' | null;
  bioTransform: boolean;
  ghostHunterTransform: boolean;
  scoreboardHeld: boolean;
  pause: boolean;
}

export interface SpawnPoint {
  position: THREE.Vector3;
  yaw: number;
  faction: Faction;
}

export interface MapZoneMarker {
  name: string;
  x: number;
  z: number;
  color: string;
}

export interface RaycastHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  tag?: string;
}

export interface CombatTarget {
  id: string;
  name: string;
  faction: Faction;
  alive: boolean;
  permanentlyDead: boolean;
  hp: number;
  maxHp: number;
  isMutant: boolean;
  isMotherMutant: boolean;
  isBerserk: boolean;
  invincibleTimer: number;
  kills: number;
  deaths: number;
  score: number;
  position: THREE.Vector3;
  height: number;
  radius: number;
  speed: number;
  getHeadCenter(out?: THREE.Vector3): THREE.Vector3;
  getBodyCenter(out?: THREE.Vector3): THREE.Vector3;
}

export interface ScoreboardEntry {
  id: string;
  name: string;
  isPlayer: boolean;
  teamSide: 'left' | 'right';
  roleLabel: string;
  kills: number;
  deaths: number;
  score: number;
  alive: boolean;
  highlight?: 'mother' | 'hunter' | 'player' | 'dead';
}

export interface MatchResultSummary {
  outcome: 'victory' | 'defeat' | 'draw';
  title: string;
  reason: string;
  modeName: string;
  mapName: string;
  leftTeamName: string;
  leftScore: number;
  rightTeamName: string;
  rightScore: number;
  playerKills: number;
  playerHeadshots: number;
  playerDeaths: number;
  playerMaxStreak: number;
  scoreboard: ScoreboardEntry[];
}

export interface BioSkillHUDState {
  visible: boolean;
  ready: boolean;
  active: boolean;
  isMutant: boolean;
  isGhostHunter: boolean;
  canBecomeGhostHunter: boolean;
  outbreakCountdown: number;
  aliveHumans: number;
  aliveMutants: number;
  cooldownRemaining: number;
  cooldownTotal: number;
  label: string;
  hint: string;
}

export interface KillFeedItem {
  id: number;
  attacker: string;
  weaponTag: string;
  victim: string;
  badge?: string;
  accent: 'blue' | 'red' | 'green' | 'gold' | 'cyan';
  timestamp: number;
}

export interface KillBannerEvent {
  id: number;
  title: string;
  subtitle: string;
  icon: 'headshot' | 'streak' | 'melee' | 'permakill' | 'hunter';
  streakCount: number;
  tone: 'gold' | 'red' | 'cyan' | 'green';
}

export interface WeaponBarSlotView {
  slot: WeaponSlot;
  keyHint: string;
  id: string;
  shortName: string;
  ammoLabel: string;
  active: boolean;
  locked?: boolean;
}

export interface ModeHUDState {
  modeId: GameModeId;
  modeName: string;
  mapName: string;
  timerSeconds: number;
  leftTeamName: string;
  leftScore: number;
  rightTeamName: string;
  rightScore: number;
  targetScore: number;
  playerFactionLabel: string;
  playerForm: PlayerForm;
  playerAlive: boolean;
  playerRespawnTimer: number;
  playerInvincibleTimer: number;
  playerHp: number;
  playerMaxHp: number;
  playerArmor: number;
  kills: number;
  headshots: number;
  deaths: number;
  streak: number;
  maxStreak: number;
  phaseBanner: string | null;
  phaseTone: 'info' | 'warning' | 'bio' | 'victory' | 'hunter';
  bioSkill: BioSkillHUDState;
  killFeed: KillFeedItem[];
  scoreboard: ScoreboardEntry[];
  matchEnded: boolean;
  matchResult: MatchResultSummary | null;
}

export interface GameSettings {
  mode: GameModeId;
  quality: QualityLevel;
  controlPreference: ControlPreference;
  preferredRifle: RifleChoice;
  preferredBioLmg: BioLmgChoice;
  autoFire: boolean;
  aimAssist: boolean;
  mouseSensitivity: number;
  touchSensitivity: number;
  masterVolume: number;
}
