import { QUALITY_ORDER, QUALITY_PRESETS } from '@/config/qualityPresets';
import type {
  ActiveControlMode,
  BioLmgChoice,
  CombatTarget,
  ControlPreference,
  GameModeId,
  GameSettings,
  KillBannerEvent,
  MapZoneMarker,
  MatchResultSummary,
  ModeHUDState,
  QualityLevel,
  RifleChoice,
  ScoreboardEntry,
  WeaponBarSlotView,
  WeaponSlot,
} from '@/types/game';
import type { WeaponHUDInfo } from '@/combat/WeaponSystem';
import type { SupplyCrateMarker } from '@/combat/SupplyCrateManager';

export interface GameHUDCallbacks {
  onResume: () => void;
  onRematch: () => void;
  onReturnMenu: () => void;
  onChangeQuality: (q: QualityLevel) => void;
  onChangeControl: (pref: ControlPreference) => void;
  onChangeRifle: (rifle: RifleChoice) => void;
  onChangeBioLmg: (lmg: BioLmgChoice) => void;
  onToggleAutoFire: (enabled: boolean) => void;
  onToggleAimAssist: (enabled: boolean) => void;
  onSwitchMode: (mode: GameModeId) => void;
  onRequestPointerLock: () => void;
  onSelectWeaponSlot: (slot: WeaponSlot) => void;
  onTriggerGhostHunter: () => void;
}

/**
 * 经典 CF 战斗 HUD + 实时战绩板 + 阵亡复活/护盾提示 + 局末结算面板：
 * - PC 按 Tab / 手机点击顶部比分栏随时呼出半透明战绩板（5v5 或 16 人局分组排行）
 * - 玩家阵亡 3 秒复活遮罩与 2 秒无敌护盾边框提示
 * - 对局结束弹出胜利/失败结算面板，支持【再来一局】与【返回主菜单】
 */
export class GameHUD {
  private readonly root: HTMLElement;
  private readonly callbacks: GameHUDCallbacks;

  private container!: HTMLDivElement;
  private radarCanvas!: HTMLCanvasElement;
  private radarCtx!: CanvasRenderingContext2D;

  private crosshairEl!: HTMLDivElement;
  private hitmarkerEl!: HTMLDivElement;
  private autoLockEl!: HTMLDivElement;
  private bannerEl!: HTMLDivElement;
  private bioVignetteEl!: HTMLDivElement;
  private hunterVignetteEl!: HTMLDivElement;
  private shieldVignetteEl!: HTMLDivElement;
  private shieldPillEl!: HTMLDivElement;
  private respawnOverlayEl!: HTMLDivElement;
  private lockPromptEl!: HTMLDivElement;
  private pauseModalEl!: HTMLDivElement;
  private scoreboardModalEl!: HTMLDivElement;
  private settlementModalEl!: HTMLDivElement;
  private pcBioBadgeEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private weaponBarEl!: HTMLDivElement;
  private killEmblemEl!: HTMLDivElement;
  private hunterPopupBtn!: HTMLButtonElement;

  private hitMarkerTimer = 0;
  private toastTimer = 0;
  private emblemTimer = 0;
  private fpsDisplay = 60;
  private qualityTag = '高画质 · 后处理开';
  private lastWeaponBarKey = '';
  private lastScoreboardSig = '';
  private scoreboardPinnedByTap = false;

  constructor(root: HTMLElement, callbacks: GameHUDCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.buildDOM();
    this.bindEvents();
  }

  public setVisible(visible: boolean): void {
    this.container.classList.toggle('is-visible', visible);
    if (!visible) {
      this.scoreboardPinnedByTap = false;
      this.scoreboardModalEl.classList.remove('is-visible');
      this.settlementModalEl.classList.remove('is-visible');
    }
  }

  public setControlMode(mode: ActiveControlMode): void {
    this.container.classList.toggle('mode-mobile', mode === 'mobile');
    this.container.classList.toggle('mode-desktop', mode === 'desktop');
  }

  public setPauseVisible(visible: boolean, settings: GameSettings): void {
    this.pauseModalEl.classList.toggle('is-visible', visible);
    if (visible) {
      this.scoreboardPinnedByTap = false;
      this.scoreboardModalEl.classList.remove('is-visible');
      this.syncPauseControls(settings);
    }
  }

  public setPointerLockPrompt(visible: boolean): void {
    this.lockPromptEl.classList.toggle('is-visible', visible);
  }

  public showMatchSettlement(summary: MatchResultSummary): void {
    this.scoreboardPinnedByTap = false;
    this.scoreboardModalEl.classList.remove('is-visible');
    this.lockPromptEl.classList.remove('is-visible');
    this.pauseModalEl.classList.remove('is-visible');
    this.respawnOverlayEl.classList.remove('is-visible');

    const kd = (summary.playerKills / Math.max(1, summary.playerDeaths)).toFixed(2);
    const outcomeTag =
      summary.outcome === 'victory'
        ? 'VICTORY'
        : summary.outcome === 'defeat'
          ? 'DEFEAT'
          : 'DRAW';

    const leftRows = this.renderScoreRows(summary.scoreboard.filter((e) => e.teamSide === 'left'));
    const rightRows = this.renderScoreRows(summary.scoreboard.filter((e) => e.teamSide === 'right'));

    this.settlementModalEl.dataset.outcome = summary.outcome;
    this.settlementModalEl.innerHTML = `
      <div class="settlement-card">
        <div class="settlement-header">
          <div class="settlement-badge">${outcomeTag}</div>
          <h2 class="settlement-title">${summary.title}</h2>
          <p class="settlement-reason">${summary.reason}</p>
        </div>

        <div class="settlement-score-strip">
          <div class="set-team set-left">
            <span>${summary.leftTeamName}</span>
            <strong>${summary.leftScore}</strong>
          </div>
          <div class="set-vs">${summary.modeName}</div>
          <div class="set-team set-right">
            <strong>${summary.rightScore}</strong>
            <span>${summary.rightTeamName}</span>
          </div>
        </div>

        <div class="settlement-player-stats">
          <div class="stat-pill"><span>击杀</span><strong>${summary.playerKills}</strong></div>
          <div class="stat-pill"><span>爆头</span><strong>${summary.playerHeadshots}</strong></div>
          <div class="stat-pill"><span>阵亡</span><strong>${summary.playerDeaths}</strong></div>
          <div class="stat-pill"><span>K/D</span><strong>${kd}</strong></div>
          <div class="stat-pill"><span>最高连杀</span><strong>${summary.playerMaxStreak}</strong></div>
        </div>

        <div class="sb-columns settlement-sb">
          <div class="sb-col">
            <div class="sb-col-head sb-head-left">${summary.leftTeamName}</div>
            <div class="sb-table">${leftRows || '<div class="sb-empty">无存活成员</div>'}</div>
          </div>
          <div class="sb-col">
            <div class="sb-col-head sb-head-right">${summary.rightTeamName}</div>
            <div class="sb-table">${rightRows || '<div class="sb-empty">无成员</div>'}</div>
          </div>
        </div>

        <div class="settlement-actions">
          <button type="button" class="btn-primary settlement-rematch" data-role="settlement-rematch">再来一局</button>
          <button type="button" class="btn-ghost settlement-menu" data-role="settlement-menu">返回主菜单</button>
        </div>
      </div>
    `;

    this.settlementModalEl.querySelector('[data-role="settlement-rematch"]')?.addEventListener('click', () => {
      this.settlementModalEl.classList.remove('is-visible');
      this.callbacks.onRematch();
    });
    this.settlementModalEl.querySelector('[data-role="settlement-menu"]')?.addEventListener('click', () => {
      this.settlementModalEl.classList.remove('is-visible');
      this.callbacks.onReturnMenu();
    });

    this.settlementModalEl.classList.add('is-visible');
  }

  public hideMatchSettlement(): void {
    this.settlementModalEl.classList.remove('is-visible');
    this.toastTimer = 0;
    this.toastEl.classList.remove('is-visible');
    this.emblemTimer = 0;
    this.killEmblemEl.classList.remove('is-visible');
    this.scoreboardPinnedByTap = false;
    this.scoreboardModalEl.classList.remove('is-visible');
  }

  public setQualityTag(label: string, postProcessing: boolean): void {
    this.qualityTag = postProcessing ? `${label} · 后处理开` : label;
    this.renderFpsLine();
  }

  public setFps(fps: number): void {
    this.fpsDisplay = Math.round(fps);
    this.renderFpsLine();
  }

  private renderFpsLine(): void {
    const el = this.container.querySelector('[data-role="fps"]');
    if (el) el.textContent = `${this.fpsDisplay} FPS · ${this.qualityTag}`;
  }

  public triggerHitMarker(headshot: boolean, kill: boolean, permakill = false): void {
    this.hitMarkerTimer = kill ? 0.3 : 0.18;
    this.hitmarkerEl.classList.add('is-active');
    this.hitmarkerEl.classList.toggle('is-headshot', headshot);
    this.hitmarkerEl.classList.toggle('is-kill', kill);
    this.hitmarkerEl.classList.toggle('is-permakill', permakill);
    this.crosshairEl.classList.add('is-hit-flash');
  }

  public showKillEmblem(event: KillBannerEvent): void {
    this.emblemTimer = 2.45;
    const iconGlyph =
      event.icon === 'headshot'
        ? '☠'
        : event.icon === 'permakill'
          ? '⚔'
          : event.icon === 'melee'
            ? '🔪'
            : event.icon === 'hunter'
              ? '👑'
              : '★';

    const streakTag = event.streakCount >= 2 ? `<span class="emblem-count">×${event.streakCount}</span>` : '';
    this.killEmblemEl.dataset.tone = event.tone;
    this.killEmblemEl.innerHTML = `
      <div class="emblem-ring"></div>
      <div class="emblem-medal">
        <span class="emblem-icon">${iconGlyph}</span>
        ${streakTag}
      </div>
      <div class="emblem-title">${event.title}</div>
      <div class="emblem-sub">${event.subtitle}</div>
    `;

    this.killEmblemEl.classList.remove('is-visible');
    void this.killEmblemEl.offsetWidth;
    this.killEmblemEl.classList.add('is-visible');
  }

  public showToast(text: string, tone: 'info' | 'warning' | 'bio' | 'hunter' = 'info'): void {
    this.toastEl.textContent = text;
    this.toastEl.dataset.tone = tone;
    this.toastEl.classList.add('is-visible');
    this.toastTimer = 2.6;
  }

  public update(params: {
    dt: number;
    hud: ModeHUDState;
    weapon: WeaponHUDInfo;
    stanceText: string;
    reticleOnTarget: boolean;
    autoFireLocked: boolean;
    scoreboardHeld: boolean;
    playerPos: { x: number; y: number; z: number };
    playerYaw: number;
    targets: readonly CombatTarget[];
    isHostile: (t: CombatTarget) => boolean;
    zoneMarkers: readonly MapZoneMarker[];
    supplyMarkers: readonly SupplyCrateMarker[];
    mapBoundsRadius: number;
    controlMode: ActiveControlMode;
  }): void {
    const { dt, hud, weapon } = params;

    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) {
        this.hitmarkerEl.classList.remove('is-active', 'is-headshot', 'is-kill', 'is-permakill');
        this.crosshairEl.classList.remove('is-hit-flash');
      }
    }

    if (this.emblemTimer > 0) {
      this.emblemTimer -= dt;
      if (this.emblemTimer <= 0) {
        this.killEmblemEl.classList.remove('is-visible');
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('is-visible');
      }
    }

    // Scoreboard & timer
    const mins = Math.floor(hud.timerSeconds / 60);
    const secs = Math.floor(hud.timerSeconds % 60);
    const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    this.setText('[data-role="left-name"]', hud.leftTeamName);
    this.setText('[data-role="left-score"]', String(hud.leftScore));
    this.setText('[data-role="right-name"]', hud.rightTeamName);
    this.setText('[data-role="right-score"]', String(hud.rightScore));
    this.setText('[data-role="timer"]', timerStr);
    this.setText('[data-role="map-badge"]', `${hud.modeName} · 战绩`);

    // Live Tab / Tap Scoreboard overlay
    const showScoreboard = !hud.matchEnded && (params.scoreboardHeld || this.scoreboardPinnedByTap);
    this.scoreboardModalEl.classList.toggle('is-visible', showScoreboard);
    if (showScoreboard) {
      this.syncLiveScoreboard(hud);
    }

    // Respawn Overlay (3s countdown) & 2s Invincibility Shield
    const showRespawn = !hud.playerAlive && !hud.matchEnded;
    this.respawnOverlayEl.classList.toggle('is-visible', showRespawn);
    if (showRespawn) {
      const text =
        hud.playerRespawnTimer > 0
          ? `阵亡重生倒计时 ${hud.playerRespawnTimer.toFixed(1)}s`
          : '等待本局结算...';
      this.respawnOverlayEl.querySelector('.respawn-time')!.textContent = text;
    }

    const shieldActive = hud.playerAlive && hud.playerInvincibleTimer > 0;
    this.shieldVignetteEl.classList.toggle('is-active', shieldActive);
    this.shieldPillEl.classList.toggle('is-visible', shieldActive);
    if (shieldActive) {
      this.shieldPillEl.textContent = `⛨ 无敌护盾 ${hud.playerInvincibleTimer.toFixed(1)}s`;
    }

    // Banner
    if (hud.phaseBanner) {
      this.bannerEl.textContent = hud.phaseBanner;
      this.bannerEl.dataset.tone = hud.phaseTone;
      this.bannerEl.classList.add('is-visible');
    } else {
      this.bannerEl.classList.remove('is-visible');
    }

    // Edge vignettes
    this.bioVignetteEl.classList.toggle('is-active', hud.bioSkill.isMutant);
    this.hunterVignetteEl.classList.toggle('is-active', hud.bioSkill.isGhostHunter);

    // Ghost Hunter Popup Button
    const showHunterPopup = hud.bioSkill.canBecomeGhostHunter && !hud.matchEnded;
    this.hunterPopupBtn.classList.toggle('is-visible', showHunterPopup);
    if (showHunterPopup) {
      const keyLabel = params.controlMode === 'desktop' ? '按 E 键或点击' : '点击立即变身';
      this.hunterPopupBtn.querySelector('.hunter-popup-sub')!.textContent =
        `${keyLabel} · 双持尼泊尔重击 · 7000 HP 极速`;
    }

    // PC Bio skill hint pill
    const showPcBio =
      params.controlMode === 'desktop' && hud.bioSkill.visible && !showHunterPopup && !hud.matchEnded;
    this.pcBioBadgeEl.classList.toggle('is-visible', showPcBio);
    if (showPcBio) {
      this.pcBioBadgeEl.classList.toggle('is-mutant', hud.bioSkill.isMutant);
      this.pcBioBadgeEl.classList.toggle('is-hunter', hud.bioSkill.isGhostHunter);
      const status = hud.bioSkill.isGhostHunter
        ? '左键轻击 / 右键重击'
        : hud.bioSkill.outbreakCountdown > 0
          ? `母体倒计时 ${Math.ceil(hud.bioSkill.outbreakCountdown)}s`
          : hud.bioSkill.ready
            ? '[F] 体验变身'
            : `冷却 ${hud.bioSkill.cooldownRemaining.toFixed(1)}s`;
      this.pcBioBadgeEl.innerHTML = `<span class="bio-icon">${hud.bioSkill.isGhostHunter ? '⚔' : '☣'}</span> <span>${hud.bioSkill.label}</span> <strong>${status}</strong>`;
    }

    // Crosshair
    this.crosshairEl.style.setProperty('--spread', `${weapon.spreadPx}px`);
    this.crosshairEl.classList.toggle('is-enemy', params.reticleOnTarget);
    this.crosshairEl.classList.toggle('is-bio', weapon.isBioClaw);
    this.crosshairEl.classList.toggle('is-hunter', weapon.isGhostHunter);
    this.autoLockEl.classList.toggle('is-visible', params.autoFireLocked);

    // Health, Armor & Stance
    this.setText('[data-role="hp-val"]', String(hud.playerHp));
    this.setText('[data-role="armor-val"]', String(hud.playerArmor));
    this.setText('[data-role="stance-badge"]', params.stanceText);
    this.setText('[data-role="faction-label"]', hud.playerFactionLabel);
    const hpPct = Math.max(0, Math.min(100, (hud.playerHp / Math.max(1, hud.playerMaxHp)) * 100));
    const hpFill = this.container.querySelector<HTMLElement>('[data-role="hp-bar"]');
    if (hpFill) {
      hpFill.style.width = `${hpPct}%`;
      hpFill.classList.toggle('is-mutant', hud.bioSkill.isMutant);
      hpFill.classList.toggle('is-hunter', hud.bioSkill.isGhostHunter);
    }

    // Weapon Card
    this.setText('[data-role="weapon-name"]', weapon.name);
    this.setText(
      '[data-role="ammo-text"]',
      weapon.isMelee ? (weapon.supportsHeavySlash ? '轻/重击' : '∞') : `${weapon.inMag} / ${weapon.reserve}`
    );
    const reloadBar = this.container.querySelector<HTMLElement>('[data-role="reload-bar"]');
    if (reloadBar) {
      reloadBar.style.width = weapon.isReloading ? `${Math.round(weapon.reloadProgress * 100)}%` : '0%';
    }

    this.renderWeaponBar(weapon.barSlots);

    // Top-right Kill Feed
    const feedEl = this.container.querySelector('[data-role="kill-feed"]')!;
    const feedHtml = hud.killFeed
      .map((item) => {
        const badgeHtml = item.badge ? `<span class="feed-badge">${item.badge}</span>` : '';
        return `<div class="feed-row feed-${item.accent}">
          <span class="feed-atk">${item.attacker}</span>
          <span class="feed-wpn">[${item.weaponTag}]</span>
          ${badgeHtml}
          <span class="feed-vic">${item.victim}</span>
        </div>`;
      })
      .join('');
    if (feedEl.innerHTML !== feedHtml) {
      feedEl.innerHTML = feedHtml;
    }

    this.drawRadar(
      params.playerPos,
      params.playerYaw,
      params.targets,
      params.isHostile,
      params.zoneMarkers,
      params.supplyMarkers,
      params.mapBoundsRadius
    );
  }

  private syncLiveScoreboard(hud: ModeHUDState): void {
    const sig = `${hud.leftScore}:${hud.rightScore}:${hud.scoreboard.map((e) => `${e.id}${e.kills}${e.deaths}${e.roleLabel}${e.alive}`).join(',')}`;
    if (sig === this.lastScoreboardSig) return;
    this.lastScoreboardSig = sig;

    const leftEntries = hud.scoreboard.filter((e) => e.teamSide === 'left');
    const rightEntries = hud.scoreboard.filter((e) => e.teamSide === 'right');

    const titleEl = this.scoreboardModalEl.querySelector('[data-role="sb-title"]')!;
    titleEl.textContent = `${hud.modeName} · ${hud.mapName}`;
    this.scoreboardModalEl.querySelector('[data-role="sb-left-head"]')!.textContent =
      `${hud.leftTeamName}（${leftEntries.length}人 · 比分 ${hud.leftScore}）`;
    this.scoreboardModalEl.querySelector('[data-role="sb-right-head"]')!.textContent =
      `${hud.rightTeamName}（${rightEntries.length}人 · 比分 ${hud.rightScore}）`;
    this.scoreboardModalEl.querySelector('[data-role="sb-left-rows"]')!.innerHTML =
      this.renderScoreRows(leftEntries) || '<div class="sb-empty">暂无成员</div>';
    this.scoreboardModalEl.querySelector('[data-role="sb-right-rows"]')!.innerHTML =
      this.renderScoreRows(rightEntries) || '<div class="sb-empty">暂无感染体</div>';
  }

  private renderScoreRows(entries: ScoreboardEntry[]): string {
    return entries
      .map(
        (e) => `
      <div class="sb-row ${e.isPlayer ? 'is-me' : ''} ${!e.alive ? 'is-dead' : ''} ${e.highlight ? `hl-${e.highlight}` : ''}">
        <span class="sb-name">${e.name}</span>
        <span class="sb-role">${e.roleLabel}</span>
        <span class="sb-num">${e.kills}</span>
        <span class="sb-num">${e.deaths}</span>
        <span class="sb-score">${e.score}</span>
      </div>`
      )
      .join('');
  }

  private renderWeaponBar(slots: WeaponBarSlotView[]): void {
    const sig = slots.map((s) => `${s.id}:${s.active}:${s.ammoLabel}`).join('|');
    if (sig === this.lastWeaponBarKey) return;
    this.lastWeaponBarKey = sig;

    this.weaponBarEl.innerHTML = slots
      .map(
        (s) => `
        <button type="button" class="wbar-item ${s.active ? 'is-active' : ''}" data-wbar-slot="${s.slot}">
          <span class="wbar-top">
            <span class="wbar-key">${s.keyHint}</span>
            <span class="wbar-name">${s.shortName}</span>
          </span>
          <span class="wbar-ammo">${s.ammoLabel}</span>
        </button>`
      )
      .join('');
  }

  private drawRadar(
    playerPos: { x: number; y: number; z: number },
    playerYaw: number,
    targets: readonly CombatTarget[],
    isHostile: (t: CombatTarget) => boolean,
    zoneMarkers: readonly MapZoneMarker[],
    supplyMarkers: readonly SupplyCrateMarker[],
    boundsRadius: number
  ): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scale = (w * 0.44) / boundsRadius;

    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(10, 18, 30, 0.72)';
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, w * 0.26, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.lineTo(cx, h - 6);
    ctx.moveTo(6, cy);
    ctx.lineTo(w - 6, cy);
    ctx.stroke();

    const cos = Math.cos(playerYaw);
    const sin = Math.sin(playerYaw);
    const project = (wx: number, wz: number): [number, number] => {
      const dx = wx - playerPos.x;
      const dz = wz - playerPos.z;
      const rx = dx * cos - dz * sin;
      const rz = dx * sin + dz * cos;
      return [cx + rx * scale, cy + rz * scale];
    };

    for (const z of zoneMarkers) {
      const [px, py] = project(z.x, z.z);
      if (Math.hypot(px - cx, py - cy) > w * 0.45) continue;
      ctx.fillStyle = z.color;
      ctx.globalAlpha = 0.65;
      ctx.fillRect(px - 2, py - 2, 4, 4);
      ctx.globalAlpha = 1;
    }

    // Glowing gold-cyan diamonds for Ammo Supply Crates!
    for (const crate of supplyMarkers) {
      const [px, py] = project(crate.x, crate.z);
      const dist = Math.hypot(px - cx, py - cy);
      const dx = dist > w * 0.44 ? cx + ((px - cx) / dist) * w * 0.44 : px;
      const dy = dist > w * 0.44 ? cy + ((py - cy) / dist) * w * 0.44 : py;
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(dx, dy - 4.5);
      ctx.lineTo(dx + 4.5, dy);
      ctx.lineTo(dx, dy + 4.5);
      ctx.lineTo(dx - 4.5, dy);
      ctx.closePath();
      ctx.fill();
    }

    for (const t of targets) {
      if (!t.alive) continue;
      const [px, py] = project(t.position.x, t.position.z);
      const dist = Math.hypot(px - cx, py - cy);
      const drawX = dist > w * 0.44 ? cx + ((px - cx) / dist) * w * 0.44 : px;
      const drawY = dist > w * 0.44 ? cy + ((py - cy) / dist) * w * 0.44 : py;
      ctx.fillStyle = t.isMotherMutant
        ? '#ff2d2d'
        : t.isMutant
          ? '#4ade80'
          : isHostile(t)
            ? '#f87171'
            : '#38bdf8';
      ctx.beginPath();
      ctx.arc(drawX, drawY, t.isMotherMutant ? 4.2 : 3.0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, w * 0.34, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx - 4.5, cy + 4.5);
    ctx.lineTo(cx + 4.5, cy + 4.5);
    ctx.closePath();
    ctx.fill();
  }

  private setText(selector: string, text: string): void {
    const el = this.container.querySelector(selector);
    if (el && el.textContent !== text) {
      el.textContent = text;
    }
  }

  private buildDOM(): void {
    this.container = document.createElement('div');
    this.container.className = 'game-hud';
    this.container.innerHTML = `
      <div class="bio-vignette"></div>
      <div class="hunter-vignette"></div>
      <div class="shield-vignette"></div>

      <div class="hud-top-left">
        <div class="radar-wrap">
          <canvas class="radar-canvas" width="128" height="128"></canvas>
          <span class="radar-fps" data-role="fps">60 FPS · 高画质 · 后处理开</span>
        </div>
      </div>

      <div class="hud-top-center">
        <button type="button" class="scoreboard" data-role="scoreboard-toggle" title="点击或按 Tab 查看战绩板">
          <div class="team-box team-left">
            <span class="team-name" data-role="left-name">保卫者</span>
            <span class="team-score" data-role="left-score">0</span>
          </div>
          <div class="timer-box">
            <span class="timer-val" data-role="timer">08:00</span>
            <span class="map-badge" data-role="map-badge">团队竞技 5v5 · 战绩</span>
          </div>
          <div class="team-box team-right">
            <span class="team-score" data-role="right-score">0</span>
            <span class="team-name" data-role="right-name">潜伏者</span>
          </div>
        </button>
        <div class="phase-banner"></div>
        <div class="shield-pill">⛨ 无敌护盾 2.0s</div>
      </div>

      <div class="hud-top-right">
        <div class="desktop-pause-hint">Tab 战绩板 · Esc 暂停 · 1/2/3/4/Q 切枪</div>
        <div class="kill-feed" data-role="kill-feed"></div>
      </div>

      <div class="crosshair-wrap">
        <div class="crosshair">
          <span class="ch-line ch-top"></span>
          <span class="ch-line ch-bottom"></span>
          <span class="ch-line ch-left"></span>
          <span class="ch-line ch-right"></span>
          <span class="ch-dot"></span>
        </div>
        <div class="hitmarker">
          <span></span><span></span><span></span><span></span>
        </div>
        <div class="auto-lock-badge">AUTO FIRE</div>
      </div>

      <div class="hud-toast"></div>
      <div class="kill-emblem" data-tone="gold"></div>

      <button type="button" class="hunter-transform-popup" data-role="hunter-popup">
        <span class="hunter-popup-icon">⚔</span>
        <span class="hunter-popup-body">
          <span class="hunter-popup-title">变身幽灵猎手</span>
          <span class="hunter-popup-sub">按 E 键或点击 · 双持尼泊尔重击 · 7000 HP</span>
        </span>
      </button>

      <div class="pc-bio-badge"></div>
      <div class="bottom-weapon-bar" data-role="weapon-bar"></div>

      <div class="hud-bottom-left">
        <div class="status-card">
          <div class="status-top">
            <span class="faction-tag" data-role="faction-label">保卫者</span>
            <span class="stance-tag" data-role="stance-badge">站立</span>
          </div>
          <div class="vitals-row">
            <div class="vital-item">
              <span class="vital-icon">✚</span>
              <span class="vital-num" data-role="hp-val">100</span>
            </div>
            <div class="vital-item vital-armor">
              <span class="vital-icon">⛨</span>
              <span class="vital-num" data-role="armor-val">100</span>
            </div>
          </div>
          <div class="hp-bar-track">
            <div class="hp-bar-fill" data-role="hp-bar"></div>
          </div>
        </div>
      </div>

      <div class="hud-bottom-right">
        <div class="weapon-card">
          <div class="weapon-main-row">
            <span class="weapon-name" data-role="weapon-name">AK-47 · 火麒麟风</span>
            <span class="ammo-text" data-role="ammo-text">35 / 140</span>
          </div>
          <div class="reload-track">
            <div class="reload-fill" data-role="reload-bar"></div>
          </div>
        </div>
      </div>

      <!-- 阵亡 3 秒复活提示遮罩 -->
      <div class="respawn-overlay">
        <div class="respawn-box">
          <div class="respawn-title">已阵亡</div>
          <div class="respawn-time">阵亡重生倒计时 3.0s</div>
          <div class="respawn-tip">复活后自动获得 2 秒无敌护盾</div>
        </div>
      </div>

      <!-- 半透明实时战绩板（PC 按 Tab / 手机点击顶部比分栏） -->
      <div class="scoreboard-modal" data-role="scoreboard-modal">
        <div class="sb-card">
          <div class="sb-header">
            <span class="sb-title" data-role="sb-title">实时战绩板</span>
            <button type="button" class="btn-ghost btn-sm" data-role="sb-close">关闭</button>
          </div>
          <div class="sb-columns">
            <div class="sb-col">
              <div class="sb-col-head sb-head-left" data-role="sb-left-head">保卫者</div>
              <div class="sb-legend"><span>玩家</span><span>身份</span><span>杀</span><span>死</span><span>分</span></div>
              <div class="sb-table" data-role="sb-left-rows"></div>
            </div>
            <div class="sb-col">
              <div class="sb-col-head sb-head-right" data-role="sb-right-head">潜伏者</div>
              <div class="sb-legend"><span>玩家</span><span>身份</span><span>杀</span><span>死</span><span>分</span></div>
              <div class="sb-table" data-role="sb-right-rows"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- 对局结束结算面板（再来一局 / 返回主菜单） -->
      <div class="settlement-modal" data-role="settlement-modal"></div>

      <div class="pointer-lock-prompt">
        <div class="lock-prompt-card">
          <h3>点击画面进入瞄准模式</h3>
          <p>1/2/3/4/Q 切枪 · Tab 战绩板 · 右键开镜/刀重击 · E 变身幽灵猎手 · Shift 静步 · Ctrl/C 下蹲</p>
          <div class="lock-prompt-actions">
            <button type="button" class="btn-primary" data-role="lock-resume-btn">点击继续战斗</button>
            <button type="button" class="btn-ghost" data-role="lock-pause-btn">打开设置菜单</button>
          </div>
        </div>
      </div>

      <div class="pause-modal">
        <div class="pause-card">
          <div class="pause-header">
            <h2>战术暂停 · 武器与实时画质设置</h2>
            <button type="button" class="btn-ghost btn-sm" data-role="pause-resume-x">返回战场</button>
          </div>

          <div class="pause-grid">
            <div class="config-group">
              <span class="config-label">切换地图与模式</span>
              <div class="segmented-row">
                <button type="button" class="seg-btn" data-pause-mode="tdm">团队竞技 5v5 · 运输船</button>
                <button type="button" class="seg-btn" data-pause-mode="biohazard">生化 16人局 · 金字塔</button>
              </div>
            </div>

            <div class="config-group">
              <span class="config-label">主战步枪 &amp; 生化高载弹机枪</span>
              <div class="weapon-pick-grid">
                <div class="segmented-row">
                  <button type="button" class="seg-btn" data-pause-rifle="ak47_fire">AK-47</button>
                  <button type="button" class="seg-btn" data-pause-rifle="m4a1_thunder">M4A1</button>
                </div>
                <div class="segmented-row">
                  <button type="button" class="seg-btn" data-pause-lmg="gatling_inferno">加特林 150发</button>
                  <button type="button" class="seg-btn" data-pause-lmg="rpk_dragon">RPK 120发</button>
                </div>
              </div>
            </div>

            <div class="config-group">
              <span class="config-label">实时画质档位</span>
              <div class="segmented-row">
                ${QUALITY_ORDER.map(
                  (q) =>
                    `<button type="button" class="seg-btn" data-pause-quality="${q}">${QUALITY_PRESETS[q].label}</button>`
                ).join('')}
              </div>
            </div>

            <div class="config-group">
              <span class="config-label">控制端模式</span>
              <div class="segmented-row">
                <button type="button" class="seg-btn" data-pause-control="auto">自动检测</button>
                <button type="button" class="seg-btn" data-pause-control="desktop">PC 键鼠</button>
                <button type="button" class="seg-btn" data-pause-control="mobile">手机触控</button>
              </div>
            </div>

            <div class="config-group assist-row">
              <label class="toggle-chip">
                <input type="checkbox" data-role="pause-autofire" />
                <span class="toggle-track"></span>
                <span class="toggle-text">移动端自动开火</span>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" data-role="pause-aimassist" />
                <span class="toggle-track"></span>
                <span class="toggle-text">轻微辅助瞄准</span>
              </label>
            </div>
          </div>

          <div class="pause-footer">
            <button type="button" class="btn-primary" data-role="pause-resume-btn">继续战斗</button>
            <button type="button" class="btn-ghost" data-role="pause-rematch-btn">重新开局</button>
            <button type="button" class="btn-danger" data-role="pause-menu-btn">返回主菜单</button>
          </div>
        </div>
      </div>
    `;

    this.root.appendChild(this.container);
    this.radarCanvas = this.container.querySelector('.radar-canvas')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.crosshairEl = this.container.querySelector('.crosshair')!;
    this.hitmarkerEl = this.container.querySelector('.hitmarker')!;
    this.autoLockEl = this.container.querySelector('.auto-lock-badge')!;
    this.bannerEl = this.container.querySelector('.phase-banner')!;
    this.bioVignetteEl = this.container.querySelector('.bio-vignette')!;
    this.hunterVignetteEl = this.container.querySelector('.hunter-vignette')!;
    this.shieldVignetteEl = this.container.querySelector('.shield-vignette')!;
    this.shieldPillEl = this.container.querySelector('.shield-pill')!;
    this.respawnOverlayEl = this.container.querySelector('.respawn-overlay')!;
    this.lockPromptEl = this.container.querySelector('.pointer-lock-prompt')!;
    this.pauseModalEl = this.container.querySelector('.pause-modal')!;
    this.scoreboardModalEl = this.container.querySelector('[data-role="scoreboard-modal"]')!;
    this.settlementModalEl = this.container.querySelector('[data-role="settlement-modal"]')!;
    this.pcBioBadgeEl = this.container.querySelector('.pc-bio-badge')!;
    this.toastEl = this.container.querySelector('.hud-toast')!;
    this.weaponBarEl = this.container.querySelector('[data-role="weapon-bar"]')!;
    this.killEmblemEl = this.container.querySelector('.kill-emblem')!;
    this.hunterPopupBtn = this.container.querySelector('[data-role="hunter-popup"]')!;
  }

  private bindEvents(): void {
    // Top Scoreboard tap/click toggles translucent Scoreboard Overlay (Mobile & PC!)
    this.container.querySelector('[data-role="scoreboard-toggle"]')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.scoreboardPinnedByTap = !this.scoreboardPinnedByTap;
      this.scoreboardModalEl.classList.toggle('is-visible', this.scoreboardPinnedByTap);
    });

    this.container.querySelector('[data-role="sb-close"]')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.scoreboardPinnedByTap = false;
      this.scoreboardModalEl.classList.remove('is-visible');
    });

    this.weaponBarEl.addEventListener('pointerdown', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-wbar-slot]');
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      const slot = Number(target.dataset.wbarSlot) as WeaponSlot;
      this.callbacks.onSelectWeaponSlot(slot);
    });

    this.hunterPopupBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onTriggerGhostHunter();
    });

    this.container.querySelector('[data-role="lock-resume-btn"]')?.addEventListener('click', () => {
      this.callbacks.onRequestPointerLock();
    });
    this.container.querySelector('[data-role="lock-pause-btn"]')?.addEventListener('click', () => {
      this.lockPromptEl.classList.remove('is-visible');
      this.pauseModalEl.classList.add('is-visible');
    });
    this.container.querySelector('[data-role="pause-resume-btn"]')?.addEventListener('click', () => {
      this.callbacks.onResume();
    });
    this.container.querySelector('[data-role="pause-resume-x"]')?.addEventListener('click', () => {
      this.callbacks.onResume();
    });
    this.container.querySelector('[data-role="pause-rematch-btn"]')?.addEventListener('click', () => {
      this.callbacks.onRematch();
    });
    this.container.querySelector('[data-role="pause-menu-btn"]')?.addEventListener('click', () => {
      this.callbacks.onReturnMenu();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onChangeQuality(btn.dataset.pauseQuality as QualityLevel);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-control]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onChangeControl(btn.dataset.pauseControl as ControlPreference);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onSwitchMode(btn.dataset.pauseMode as GameModeId);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-rifle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onChangeRifle(btn.dataset.pauseRifle as RifleChoice);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-lmg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onChangeBioLmg(btn.dataset.pauseLmg as BioLmgChoice);
      });
    });

    const af = this.container.querySelector<HTMLInputElement>('[data-role="pause-autofire"]')!;
    af.addEventListener('change', () => this.callbacks.onToggleAutoFire(af.checked));

    const aa = this.container.querySelector<HTMLInputElement>('[data-role="pause-aimassist"]')!;
    aa.addEventListener('change', () => this.callbacks.onToggleAimAssist(aa.checked));
  }

  public syncPauseControls(settings: GameSettings): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-quality]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.pauseQuality === settings.quality);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-control]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.pauseControl === settings.controlPreference);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-mode]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.pauseMode === settings.mode);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-rifle]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.pauseRifle === settings.preferredRifle);
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-pause-lmg]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.pauseLmg === settings.preferredBioLmg);
    });
    const af = this.container.querySelector<HTMLInputElement>('[data-role="pause-autofire"]')!;
    af.checked = settings.autoFire;
    const aa = this.container.querySelector<HTMLInputElement>('[data-role="pause-aimassist"]')!;
    aa.checked = settings.aimAssist;
  }

  public dispose(): void {
    this.container.remove();
  }
}
