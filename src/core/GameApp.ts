import * as THREE from 'three';
import { Engine } from './Engine';
import { EventBus } from './EventBus';
import { AudioManager } from './AudioManager';
import { getRecommendedQuality, QUALITY_PRESETS } from '@/config/qualityPresets';
import { CollisionWorld } from '@/physics/CollisionWorld';
import { PlayerController } from '@/physics/PlayerController';
import { InputManager } from '@/input/InputManager';
import { MapBase } from '@/maps/MapBase';
import { TransportShipMap } from '@/maps/TransportShipMap';
import { BioPyramidMap } from '@/maps/BioPyramidMap';
import { GameModeBase } from '@/modes/GameModeBase';
import { TeamDeathmatchMode } from '@/modes/TeamDeathmatchMode';
import { BiohazardMode } from '@/modes/BiohazardMode';
import { WeaponSystem } from '@/combat/WeaponSystem';
import { TargetEntityManager } from '@/combat/TargetEntityManager';
import { SupplyCrateManager } from '@/combat/SupplyCrateManager';
import { MainMenuUI } from '@/ui/MainMenuUI';
import { GameHUD } from '@/ui/GameHUD';
import { OrientationGuard } from '@/ui/OrientationGuard';
import type {
  AppScreen,
  BioLmgChoice,
  ControlPreference,
  GameModeId,
  GameSettings,
  MatchResultSummary,
  QualityLevel,
  RifleChoice,
  WeaponSlot,
} from '@/types/game';

/**
 * 游戏总编排器（GameApp）：
 * 驱动完整 5v5 团队竞技循环与 16 人局生化循环、AI 交火、补给箱刷新、战绩板与局末“再来一局”结算。
 */
export class GameApp {
  private readonly engine: Engine;
  private readonly events = new EventBus();
  private readonly audio = new AudioManager();
  private readonly collision = new CollisionWorld();
  private readonly player = new PlayerController();
  private readonly weapons: WeaponSystem;
  private readonly targets: TargetEntityManager;
  private readonly supplies: SupplyCrateManager;
  private readonly input: InputManager;
  private readonly menuUI: MainMenuUI;
  private readonly gameHUD: GameHUD;
  private readonly orientationGuard: OrientationGuard;

  private settings: GameSettings = {
    mode: 'tdm',
    quality: 'high',
    controlPreference: 'auto',
    preferredRifle: 'ak47_fire',
    preferredBioLmg: 'gatling_inferno',
    autoFire: true,
    aimAssist: true,
    mouseSensitivity: 0.0022,
    touchSensitivity: 0.0052,
    masterVolume: 0.45,
  };

  private screen: AppScreen = 'menu';
  private currentMap: MapBase | null = null;
  private currentMode: GameModeBase | null = null;

  private rafId = 0;
  private lastTimestamp = 0;
  private elapsed = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();

  constructor() {
    const viewportRoot = document.getElementById('viewport-root')!;
    const hudRoot = document.getElementById('hud-root')!;
    const touchHudRoot = document.getElementById('touch-hud-root')!;
    const menuRoot = document.getElementById('menu-root')!;
    const orientationRoot = document.getElementById('orientation-root')!;

    this.engine = new Engine(viewportRoot, this.settings.quality);
    this.weapons = new WeaponSystem(this.engine.scene, this.engine.camera, this.audio, this.events);
    this.targets = new TargetEntityManager(this.engine.scene);
    this.supplies = new SupplyCrateManager(this.engine.scene);

    this.input = new InputManager(
      this.engine.renderer.domElement,
      touchHudRoot,
      this.settings.controlPreference,
      {
        onToggleAutoFire: (enabled) => this.setAutoFire(enabled),
        onToggleAimAssist: (enabled) => this.setAimAssist(enabled),
        onPauseClick: () => this.openPause(),
      }
    );

    const detectedDeviceMode = this.input.device.getState().detectedMode;
    this.settings.quality = getRecommendedQuality(detectedDeviceMode);
    this.engine.applyQuality(this.settings.quality);
    this.weapons.vfx.applyQuality(this.engine.getQualityPreset());

    this.input.desktop.setSensitivity(this.settings.mouseSensitivity);
    this.input.mobile.setSensitivity(this.settings.touchSensitivity);
    this.input.mobile.setAssistToggles(this.settings.autoFire, this.settings.aimAssist);

    this.input.desktop.setOnLockChange((locked) => {
      if (this.screen === 'playing' && this.input.getActiveMode() === 'desktop') {
        this.gameHUD.setPointerLockPrompt(!locked);
      }
    });

    this.orientationGuard = new OrientationGuard(orientationRoot, this.input.device);

    this.menuUI = new MainMenuUI(menuRoot, this.settings, {
      onSelectMode: (mode) => this.selectModeInMenu(mode),
      onSelectQuality: (q) => this.setQuality(q),
      onSelectControl: (pref) => this.setControlPreference(pref),
      onSelectRifle: (r) => this.setPreferredRifle(r),
      onSelectBioLmg: (lmg) => this.setPreferredBioLmg(lmg),
      onToggleAutoFire: (enabled) => this.setAutoFire(enabled),
      onToggleAimAssist: (enabled) => this.setAimAssist(enabled),
      onStartGame: () => this.startMatch(),
    });

    this.gameHUD = new GameHUD(hudRoot, {
      onResume: () => this.resumeMatch(),
      onRematch: () => this.startMatch(),
      onReturnMenu: () => this.returnToMenu(),
      onChangeQuality: (q) => this.setQuality(q),
      onChangeControl: (pref) => this.setControlPreference(pref),
      onChangeRifle: (r) => this.setPreferredRifle(r),
      onChangeBioLmg: (lmg) => this.setPreferredBioLmg(lmg),
      onToggleAutoFire: (enabled) => this.setAutoFire(enabled),
      onToggleAimAssist: (enabled) => this.setAimAssist(enabled),
      onSwitchMode: (mode) => this.switchModeLive(mode),
      onRequestPointerLock: () => this.input.desktop.requestPointerLock(),
      onSelectWeaponSlot: (slot) => this.selectWeaponSlot(slot),
      onTriggerGhostHunter: () => this.currentMode?.onTriggerGhostHunterTransform(),
    });

    this.input.device.subscribe((devState) => {
      this.menuUI.updateState(this.settings, devState.detectedMode);
      this.gameHUD.setControlMode(devState.activeMode);
      if (this.screen === 'playing') {
        this.gameHUD.setPointerLockPrompt(
          devState.activeMode === 'desktop' && !this.input.desktop.isPointerLocked()
        );
      }
    });

    this.events.on('hitMarker', ({ headshot, kill, permakill }) => {
      this.gameHUD.triggerHitMarker(headshot, kill, Boolean(permakill));
    });

    this.events.on('killBanner', (event) => {
      this.gameHUD.showKillEmblem(event);
    });

    this.events.on('playerFormChanged', ({ form }) => {
      this.weapons.setPlayerForm(form);
      if (form === 'bio_mutant') {
        this.engine.setFogOverride(0x0c2115, 1.16);
      } else if (form === 'ghost_hunter') {
        this.engine.setFogOverride(0x101c28, 0.88);
      } else {
        this.engine.setFogOverride(null);
      }
    });

    this.events.on('toast', ({ text, tone }) => {
      this.gameHUD.showToast(text, tone);
    });

    window.addEventListener('keydown', this.onGlobalKeyDown);

    this.loadScenario(this.settings.mode, false);

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly onGlobalKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Escape') {
      if (this.screen === 'paused') {
        this.resumeMatch();
      } else if (this.screen === 'playing' && this.input.getActiveMode() === 'mobile') {
        this.openPause();
      }
    }
  };

  private createMapForMode(mode: GameModeId): MapBase {
    return mode === 'tdm' ? new TransportShipMap() : new BioPyramidMap();
  }

  private createModeInstance(mode: GameModeId): GameModeBase {
    return mode === 'tdm' ? new TeamDeathmatchMode() : new BiohazardMode();
  }

  private loadScenario(modeId: GameModeId, startModeImmediately: boolean): void {
    this.currentMode?.stop();
    this.currentMap?.dispose(this.engine);
    this.collision.clear();
    this.targets.clear();
    this.supplies.configure(modeId === 'biohazard');

    const map = this.createMapForMode(modeId);
    map.build(this.engine, this.collision);
    this.currentMap = map;

    const mode = this.createModeInstance(modeId);
    if (mode instanceof BiohazardMode) {
      mode.setBioHandlers({
        onOutbreakTrigger: () => {
          const mothers = this.targets.spawnRandomMotherMutants(2);
          for (const m of mothers) {
            this.weapons.vfx.spawnTargetHitSplash(
              m.pos.clone().add(new THREE.Vector3(0, 1.3, 0)),
              true,
              true,
              true,
              this.engine.getQualityPreset()
            );
          }
          return mothers;
        },
        onRefillPlayerAmmo: () => {
          this.weapons.refillAllAmmo();
        },
      });
    }

    mode.init({
      events: this.events,
      audio: this.audio,
      spawnPoints: map.getSpawnPoints(),
      patrolRoutes: map.getPatrolRoutes(),
      onPlayerRespawn: () => {
        if (this.currentMode) {
          this.player.spawn(this.currentMode.getPlayerSpawnPoint());
          this.weapons.refillAllAmmo();
        }
      },
      onMatchEnded: (summary: MatchResultSummary) => {
        this.handleMatchEnded(summary);
      },
    });
    this.currentMode = mode;

    this.weapons.configureLoadout(modeId, this.settings.preferredRifle, this.settings.preferredBioLmg);
    this.weapons.vfx.clearSceneEffects();
    this.weapons.vfx.applyQuality(this.engine.getQualityPreset());
    this.targets.spawnFromSpecs(mode.getDesiredTargetConfigs());
    this.player.spawn(mode.getPlayerSpawnPoint());

    if (startModeImmediately) {
      mode.start();
    }
  }

  private handleMatchEnded(summary: MatchResultSummary): void {
    this.screen = 'ended';
    this.input.setGameplayActive(false);
    this.gameHUD.showMatchSettlement(summary);
  }

  private selectModeInMenu(mode: GameModeId): void {
    if (this.settings.mode === mode && this.currentMap) return;
    this.settings.mode = mode;
    this.loadScenario(mode, false);
  }

  private setPreferredRifle(rifle: RifleChoice): void {
    this.settings.preferredRifle = rifle;
    this.menuUI.updateState(this.settings, this.input.device.getState().detectedMode);
    this.gameHUD.syncPauseControls(this.settings);
    if (this.screen !== 'menu' && this.currentMode && this.currentMode.getPlayerForm() === 'human') {
      this.weapons.configureLoadout(this.settings.mode, rifle, this.settings.preferredBioLmg);
      this.gameHUD.showToast(`主战步枪已切换：${rifle === 'ak47_fire' ? 'AK-47' : 'M4A1'}`, 'info');
    }
  }

  private setPreferredBioLmg(lmg: BioLmgChoice): void {
    this.settings.preferredBioLmg = lmg;
    this.menuUI.updateState(this.settings, this.input.device.getState().detectedMode);
    this.gameHUD.syncPauseControls(this.settings);
    if (this.screen !== 'menu' && this.currentMode && this.currentMode.getPlayerForm() === 'human') {
      this.weapons.configureLoadout(this.settings.mode, this.settings.preferredRifle, lmg);
      this.gameHUD.showToast(
        `生化机枪已切换：${lmg === 'gatling_inferno' ? '加特林 · 炼狱' : 'RPK · 盘龙'}`,
        'bio'
      );
    }
  }

  private selectWeaponSlot(slot: WeaponSlot): void {
    if (this.screen !== 'playing') return;
    this.audio.unlock();
    this.weapons.switchSlot(slot);
  }

  private setQuality(quality: QualityLevel): void {
    this.settings.quality = quality;
    this.engine.applyQuality(quality);
    const preset = QUALITY_PRESETS[quality];
    this.weapons.vfx.applyQuality(preset);
    this.menuUI.updateState(this.settings, this.input.device.getState().detectedMode);
    this.gameHUD.syncPauseControls(this.settings);
    this.gameHUD.setQualityTag(preset.label, preset.postProcessing);
    this.gameHUD.showToast(`画质已切换：${preset.label}（${preset.shortSpec}）`, 'info');
  }

  private setControlPreference(pref: ControlPreference): void {
    this.settings.controlPreference = pref;
    this.input.setControlPreference(pref);
    const dev = this.input.device.getState();
    this.menuUI.updateState(this.settings, dev.detectedMode);
    this.gameHUD.setControlMode(dev.activeMode);
    this.gameHUD.syncPauseControls(this.settings);
    this.gameHUD.showToast(
      `操控模式已切换：${dev.activeMode === 'mobile' ? '手机触控 HUD' : 'PC 键鼠 Pointer Lock'}`,
      'info'
    );
  }

  private setAutoFire(enabled: boolean): void {
    this.settings.autoFire = enabled;
    this.input.mobile.setAssistToggles(this.settings.autoFire, this.settings.aimAssist);
    this.menuUI.updateState(this.settings, this.input.device.getState().detectedMode);
    this.gameHUD.syncPauseControls(this.settings);
    this.gameHUD.showToast(`移动端自动开火：${enabled ? '已开启' : '已关闭'}`, 'info');
  }

  private setAimAssist(enabled: boolean): void {
    this.settings.aimAssist = enabled;
    this.input.mobile.setAssistToggles(this.settings.autoFire, this.settings.aimAssist);
    this.menuUI.updateState(this.settings, this.input.device.getState().detectedMode);
    this.gameHUD.syncPauseControls(this.settings);
    this.gameHUD.showToast(`轻微辅助瞄准：${enabled ? '已开启' : '已关闭'}`, 'info');
  }

  private startMatch(): void {
    this.audio.unlock();
    this.gameHUD.hideMatchSettlement();
    this.loadScenario(this.settings.mode, true);
    this.screen = 'playing';

    this.menuUI.setVisible(false);
    this.gameHUD.setVisible(true);
    this.gameHUD.setPauseVisible(false, this.settings);
    this.gameHUD.setControlMode(this.input.getActiveMode());
    const preset = this.engine.getQualityPreset();
    this.gameHUD.setQualityTag(preset.label, preset.postProcessing);

    this.input.setGameplayActive(true);

    if (this.input.getActiveMode() === 'desktop') {
      this.input.desktop.requestPointerLock();
      this.gameHUD.setPointerLockPrompt(!this.input.desktop.isPointerLocked());
    } else {
      this.gameHUD.setPointerLockPrompt(false);
      if (this.input.device.getState().isMobileUserAgent) {
        void this.orientationGuard.tryLockLandscape();
      }
    }
  }

  private switchModeLive(mode: GameModeId): void {
    this.settings.mode = mode;
    this.startMatch();
  }

  private openPause(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.input.setGameplayActive(false);
    this.gameHUD.setPointerLockPrompt(false);
    this.gameHUD.setPauseVisible(true, this.settings);
  }

  private resumeMatch(): void {
    if (this.screen === 'menu' || this.screen === 'ended') return;
    this.screen = 'playing';
    this.gameHUD.setPauseVisible(false, this.settings);
    this.input.setGameplayActive(true);
    if (this.input.getActiveMode() === 'desktop') {
      this.input.desktop.requestPointerLock();
      this.gameHUD.setPointerLockPrompt(!this.input.desktop.isPointerLocked());
    }
  }

  private returnToMenu(): void {
    this.screen = 'menu';
    this.input.setGameplayActive(false);
    this.gameHUD.hideMatchSettlement();
    this.gameHUD.setPauseVisible(false, this.settings);
    this.gameHUD.setPointerLockPrompt(false);
    this.gameHUD.setVisible(false);
    this.menuUI.setVisible(true);
    this.loadScenario(this.settings.mode, false);
  }

  private readonly loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.4) {
      this.gameHUD.setFps(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    this.currentMap?.update(dt, this.elapsed);

    if (this.screen === 'menu') {
      this.updateMenuShowcaseCamera();
      this.targets.update(dt, this.engine.camera, this.collision);
      this.engine.render();
      return;
    }

    if (this.screen === 'playing' && this.currentMode && this.currentMap) {
      this.updateGameplay(dt, this.currentMode, this.currentMap);
    } else if (this.screen === 'ended') {
      this.weapons.vfx.update(dt);
    }

    this.engine.render();
  };

  private updateMenuShowcaseCamera(): void {
    const cam = this.engine.camera;
    const angle = this.elapsed * 0.16;
    if (this.settings.mode === 'tdm') {
      cam.position.set(Math.sin(angle) * 20, 11.5 + Math.sin(angle * 1.4) * 1.2, Math.cos(angle) * 24);
      cam.lookAt(0, 1.5, 0);
    } else {
      cam.position.set(Math.sin(angle) * 21, 10.2 + Math.sin(angle * 1.3) * 1.0, Math.cos(angle) * 21);
      cam.lookAt(-3, 2.0, -3);
    }
  }

  private updateGameplay(dt: number, mode: GameModeBase, map: MapBase): void {
    const snapshot = this.input.poll();

    if (snapshot.pause) {
      this.openPause();
      return;
    }

    const playerAlive = mode.isPlayerAlive();
    const activeControl = this.input.getActiveMode();
    const isMobile = activeControl === 'mobile';
    const currentWeapon = this.weapons.getCurrentWeapon();
    const isMelee = this.weapons.isCurrentWeaponMelee();
    const isBioMode = mode instanceof BiohazardMode;
    const allTargets = this.targets.getTargets();

    let reticleOnTarget = false;
    let shouldAutoFire = false;

    if (playerAlive) {
      if (snapshot.switchSlot !== null) {
        this.weapons.switchSlot(snapshot.switchSlot);
      }
      if (snapshot.reload) {
        this.weapons.startReload();
      }
      if (snapshot.ghostHunterTransform) {
        mode.onTriggerGhostHunterTransform();
      } else if (snapshot.bioTransform) {
        mode.onTriggerBioTransform();
      }

      this.player.getEyePosition(this.tmpEye);
      this.player.getForwardDirection(this.tmpFwd);

      const assist = this.input.aimAssist.evaluate({
        dt,
        eyePos: this.tmpEye,
        forwardDir: this.tmpFwd,
        playerYaw: this.player.yaw,
        playerPitch: this.player.pitch,
        targets: allTargets,
        isHostile: (t) => mode.isHostile(t),
        world: this.collision,
        weaponRange: currentWeapon.range,
        isMelee,
        enableAimAssist: isMobile && this.settings.aimAssist,
        enableAutoFire: isMobile && this.settings.autoFire,
        isPlayerActiveInput:
          Math.hypot(snapshot.moveX, snapshot.moveZ) > 0.1 ||
          Math.hypot(snapshot.lookDeltaX, snapshot.lookDeltaY) > 0.0005 ||
          snapshot.fire,
      });

      reticleOnTarget = assist.reticleOnTarget;
      shouldAutoFire = assist.shouldAutoFire;

      if (isMobile && this.settings.aimAssist) {
        snapshot.lookDeltaX *= assist.lookSlowdown;
        snapshot.lookDeltaY *= assist.lookSlowdown;
        if (Math.abs(assist.nudgeYaw) > 0 || Math.abs(assist.nudgePitch) > 0) {
          this.player.applyAimAssistNudge(assist.nudgeYaw, assist.nudgePitch);
        }
      }

      const modeMods = mode.getPlayerMoveModifiers();
      this.player.update(
        dt,
        snapshot,
        this.collision,
        this.engine.camera,
        {
          speedMultiplier: modeMods.speedMultiplier * currentWeapon.moveSpeedMultiplier,
          jumpMultiplier: modeMods.jumpMultiplier,
        },
        this.audio
      );
    }

    const effectiveFire = playerAlive && (snapshot.fire || (isMobile && shouldAutoFire));

    // Update Mode timer, respawn, outbreak countdown, and scoreboard
    mode.update(dt, allTargets);

    // Update all Bot AI (5v5 Tactical AI OR 16-player Biohazard Squad & Pack AI)
    const qualityPreset = this.engine.getQualityPreset();
    this.targets.update(dt, this.engine.camera, this.collision, {
      modeId: mode.id,
      outbreakActive: mode instanceof BiohazardMode ? mode.isOutbreakActive() : true,
      matchEnded: mode.isMatchEnded(),
      playerAlive: mode.isPlayerAlive(),
      playerPos: this.player.feetPosition,
      playerFaction: mode.getPlayerFaction(),
      playerIsMutant: mode.isPlayerMutant(),
      playerInvincible: mode.isPlayerInvincible(),
      onBotFiredTracer: (start, end, colorHex) => {
        this.weapons.vfx.spawnTracer(start, end, colorHex, qualityPreset);
      },
      onBotKilledBot: (atkName, atkFac, wpn, vicName, vicFac, hs) => {
        mode.onBotKilledBot(atkName, atkFac, wpn, vicName, vicFac, hs, allTargets);
      },
      onBotHitPlayer: (dmg, atkName, wpn) => {
        mode.onPlayerDamaged(dmg, atkName, wpn, allTargets);
      },
      onHumanAllyInfected: (victim, attacker, pos) => {
        if (mode instanceof BiohazardMode) {
          mode.onAllyInfected(victim, attacker);
          this.weapons.vfx.spawnTargetHitSplash(
            pos.clone().add(new THREE.Vector3(0, 1.1, 0)),
            true,
            false,
            true,
            qualityPreset
          );
        }
      },
      onMutantScratchPlayer: (atkName, isMother) => {
        if (mode instanceof BiohazardMode) {
          mode.onMutantScratchPlayer(atkName, isMother, allTargets);
        }
      },
      onMotherBerserk: (motherName) => {
        if (mode instanceof BiohazardMode) {
          mode.onMotherBerserk(motherName);
        }
      },
    });

    // Update Biohazard Supply Crates & live population win/loss checks
    if (mode instanceof BiohazardMode) {
      this.supplies.update({
        dt,
        allowSpawn: mode.isOutbreakActive() && !mode.isMatchEnded(),
        playerPos: this.player.feetPosition,
        canPlayerPickup: mode.isPlayerAlive() && !mode.isPlayerMutant(),
        onSpawned: (spotName) => mode.onSupplyCrateSpawned(spotName),
        onPickedUp: (spotName) => mode.onSupplyCratePickedUp(spotName),
      });

      const pop = this.targets.getBioPopulation(
        mode.isPlayerAlive() && !mode.isPlayerMutant(),
        mode.isPlayerAlive() && mode.isPlayerMutant()
      );
      mode.syncPopulation(pop.aliveHumans, pop.aliveMutants, pop.remainingMutantThreats, allTargets);
    }

    // Update Weapons & VFX
    this.weapons.update({
      dt,
      fireInput: effectiveFire,
      aimInput: playerAlive && snapshot.aim,
      heavyAttackInput: playerAlive && snapshot.heavyAttack,
      isMobileControl: isMobile,
      isMoving: playerAlive && this.player.isMoving,
      isCrouching: this.player.isCrouching,
      isWalking: this.player.isWalking,
      isAirborne: !this.player.grounded,
      playerFeetY: this.player.feetPosition.y,
      isBioMode,
      world: this.collision,
      targets: this.targets,
      resolveSurface: (tag) => map.resolveSurfaceType(tag),
      isHostile: (t) => mode.isHostile(t),
      onHitTarget: (report) => {
        mode.onTargetDamaged(report);
        if (report.killed) {
          mode.onTargetKilled(report, allTargets);
        }
      },
      onRecoil: (pitch, yaw) => {
        const mult = this.player.isCrouching ? 0.68 : snapshot.aim && !isMelee ? 0.72 : 1.0;
        this.player.addRecoil(pitch * mult, yaw * mult);
      },
      quality: qualityPreset,
    });

    const hudState = mode.getHUDState();
    const weaponInfo = this.weapons.getHUDInfo();

    const stanceText = !hudState.playerAlive
      ? '阵亡复活中'
      : mode.isPlayerGhostHunter()
        ? '幽灵猎手'
        : mode.isPlayerMutant()
          ? '生化幽灵'
          : this.player.isCrouching
            ? '下蹲'
            : this.player.isWalking
              ? '静步'
              : this.player.grounded
                ? '站立'
                : '腾空';

    this.gameHUD.update({
      dt,
      hud: hudState,
      weapon: weaponInfo,
      stanceText,
      reticleOnTarget,
      autoFireLocked: isMobile && shouldAutoFire,
      scoreboardHeld: snapshot.scoreboardHeld,
      playerPos: this.player.feetPosition,
      playerYaw: this.player.yaw,
      targets: allTargets,
      isHostile: (t) => mode.isHostile(t),
      zoneMarkers: map.getZoneMarkers(),
      supplyMarkers: this.supplies.getActiveMarkers(),
      mapBoundsRadius: map.boundsRadius,
      controlMode: activeControl,
    });

    if (isMobile) {
      this.input.mobile.syncWeaponAndBioState(
        weaponInfo.shortName,
        weaponInfo.isReloading,
        weaponInfo.supportsHeavySlash,
        hudState.bioSkill,
        shouldAutoFire
      );
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.currentMap?.dispose(this.engine);
    this.supplies.dispose();
    this.weapons.dispose();
    this.targets.dispose();
    this.input.dispose();
    this.menuUI.dispose();
    this.gameHUD.dispose();
    this.orientationGuard.dispose();
    this.engine.dispose();
  }
}
