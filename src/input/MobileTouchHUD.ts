import type { BioSkillHUDState, WeaponSlot } from '@/types/game';

export interface MobileRawInput {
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

export interface MobileHUDCallbacks {
  onToggleAutoFire: (enabled: boolean) => void;
  onToggleAimAssist: (enabled: boolean) => void;
  onPauseClick: () => void;
}

/**
 * 手机横屏触控 HUD：
 * - 左半屏动态虚拟摇杆，右半屏滑控视角（按住开火拖动可压枪跟瞄）
 * - 右侧半透明战术按钮：开火、跳跃、下蹲、换弹、切枪、瞄准/重击（持近战刀时自动变为【重击】键）、生化变身/变身猎手键
 */
export class MobileTouchHUD {
  private readonly root: HTMLElement;
  private readonly callbacks: MobileHUDCallbacks;

  private container!: HTMLDivElement;
  private leftZone!: HTMLDivElement;
  private rightZone!: HTMLDivElement;
  private joyBase!: HTMLDivElement;
  private joyKnob!: HTMLDivElement;

  private btnFire!: HTMLButtonElement;
  private btnJump!: HTMLButtonElement;
  private btnCrouch!: HTMLButtonElement;
  private btnReload!: HTMLButtonElement;
  private btnSwitch!: HTMLButtonElement;
  private btnBio!: HTMLButtonElement;
  private btnAutoFire!: HTMLButtonElement;
  private btnAimAssist!: HTMLButtonElement;
  private btnAimAds!: HTMLButtonElement;

  private visible = false;
  private sensitivity = 0.0052;
  private meleeHeavyMode = false;

  private stickPointerId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private readonly stickMaxRadius = 52;
  private moveX = 0;
  private moveZ = 0;

  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private pendingLookX = 0;
  private pendingLookY = 0;

  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;
  private fireHeld = false;

  private jumpHeld = false;
  private crouchToggled = false;
  private adsToggled = false;
  private pendingHeavyAttack = false;
  private pendingReload = false;
  private pendingSwitch: WeaponSlot | 'prev' | 'next' | null = null;
  private pendingBio = false;
  private pendingGhostHunter = false;

  private autoFireEnabled = true;
  private aimAssistEnabled = true;

  constructor(root: HTMLElement, callbacks: MobileHUDCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.buildDOM();
    this.bindEvents();
    this.setVisible(false);
  }

  public setSensitivity(sens: number): void {
    this.sensitivity = sens;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.classList.toggle('is-visible', visible);
    if (!visible) {
      this.resetStates();
    }
  }

  public setAssistToggles(autoFire: boolean, aimAssist: boolean): void {
    this.autoFireEnabled = autoFire;
    this.aimAssistEnabled = aimAssist;
    this.btnAutoFire.classList.toggle('is-on', autoFire);
    this.btnAutoFire.innerHTML = `<span class="pill-dot"></span>自动开火 ${autoFire ? '开' : '关'}`;
    this.btnAimAssist.classList.toggle('is-on', aimAssist);
    this.btnAimAssist.innerHTML = `<span class="pill-dot"></span>辅助瞄准 ${aimAssist ? '开' : '关'}`;
  }

  public syncWeaponAndBioState(
    weaponShortName: string,
    isReloading: boolean,
    supportsHeavySlash: boolean,
    bioState: BioSkillHUDState,
    autoFireLocked: boolean
  ): void {
    if (!this.visible) return;

    this.meleeHeavyMode = supportsHeavySlash;
    const adsIcon = this.btnAimAds.querySelector('.btn-icon')!;
    const adsLabel = this.btnAimAds.querySelector('.btn-label')!;
    if (supportsHeavySlash) {
      adsIcon.textContent = '⚔';
      adsLabel.textContent = '重击';
      this.btnAimAds.classList.add('is-heavy-mode');
      this.btnAimAds.classList.remove('is-active');
      this.adsToggled = false;
    } else {
      adsIcon.textContent = '⊕';
      adsLabel.textContent = '瞄准';
      this.btnAimAds.classList.remove('is-heavy-mode');
    }

    this.btnSwitch.querySelector('.btn-sub')!.textContent = weaponShortName;
    this.btnReload.classList.toggle('is-busy', isReloading);
    this.btnFire.classList.toggle('is-auto-locked', autoFireLocked);
    this.btnFire.querySelector('.btn-label')!.textContent = supportsHeavySlash ? '轻击' : '开火';

    this.btnBio.classList.toggle('is-hidden', !bioState.visible);
    if (bioState.visible) {
      this.btnBio.classList.toggle('is-mutant', bioState.isMutant);
      this.btnBio.classList.toggle('is-hunter', bioState.canBecomeGhostHunter || bioState.isGhostHunter);
      this.btnBio.classList.toggle('is-cooling', !bioState.ready);
      const labelEl = this.btnBio.querySelector('.btn-label')!;
      const subEl = this.btnBio.querySelector('.btn-sub')!;
      labelEl.textContent = bioState.label;
      subEl.textContent = bioState.canBecomeGhostHunter
        ? 'HUNTER!'
        : bioState.isGhostHunter
          ? 'ACTIVE'
          : bioState.ready
            ? 'READY'
            : `${bioState.cooldownRemaining.toFixed(1)}s`;
    }
  }

  public resetStates(): void {
    this.stickPointerId = null;
    this.lookPointerId = null;
    this.firePointerId = null;
    this.moveX = 0;
    this.moveZ = 0;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.fireHeld = false;
    this.jumpHeld = false;
    this.crouchToggled = false;
    this.adsToggled = false;
    this.pendingHeavyAttack = false;
    this.pendingReload = false;
    this.pendingSwitch = null;
    this.pendingBio = false;
    this.pendingGhostHunter = false;
    this.btnCrouch.classList.remove('is-active');
    this.btnAimAds.classList.remove('is-active');
    this.btnFire.classList.remove('is-pressed');
    this.resetJoystickVisual();
  }

  public consume(): MobileRawInput {
    const mag = Math.hypot(this.moveX, this.moveZ);
    const out: MobileRawInput = {
      moveX: this.moveX,
      moveZ: this.moveZ,
      lookDeltaX: this.pendingLookX,
      lookDeltaY: this.pendingLookY,
      jump: this.jumpHeld,
      walk: mag > 0.08 && mag < 0.45,
      crouch: this.crouchToggled,
      fire: this.fireHeld,
      aim: this.adsToggled && !this.meleeHeavyMode,
      heavyAttack: this.pendingHeavyAttack,
      reload: this.pendingReload,
      switchSlot: this.pendingSwitch,
      bioTransform: this.pendingBio,
      ghostHunterTransform: this.pendingGhostHunter,
      scoreboardHeld: false,
      pause: false,
    };

    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pendingHeavyAttack = false;
    this.pendingReload = false;
    this.pendingSwitch = null;
    this.pendingBio = false;
    this.pendingGhostHunter = false;
    return out;
  }

  private buildDOM(): void {
    this.container = document.createElement('div');
    this.container.className = 'touch-hud';
    this.container.innerHTML = `
      <div class="touch-zone-left" data-zone="left">
        <div class="joystick-base">
          <div class="joystick-ring"></div>
          <div class="joystick-knob"></div>
        </div>
        <div class="zone-hint">滑动移动</div>
      </div>

      <div class="touch-zone-right" data-zone="right"></div>

      <div class="touch-top-toggles">
        <button type="button" class="touch-pill is-on" data-action="autofire">
          <span class="pill-dot"></span>自动开火 开
        </button>
        <button type="button" class="touch-pill is-on" data-action="aimassist">
          <span class="pill-dot"></span>辅助瞄准 开
        </button>
        <button type="button" class="touch-pill touch-pill-pause" data-action="pause">
          暂停
        </button>
      </div>

      <div class="touch-action-cluster">
        <button type="button" class="touch-btn touch-btn-bio is-hidden" data-action="bio">
          <span class="btn-icon">☣</span>
          <span class="btn-label">生化变身</span>
          <span class="btn-sub">READY</span>
        </button>

        <button type="button" class="touch-btn touch-btn-ads" data-action="ads">
          <span class="btn-icon">⊕</span>
          <span class="btn-label">瞄准</span>
        </button>

        <button type="button" class="touch-btn touch-btn-jump" data-action="jump">
          <span class="btn-icon">▲</span>
          <span class="btn-label">跳跃</span>
        </button>

        <button type="button" class="touch-btn touch-btn-crouch" data-action="crouch">
          <span class="btn-icon">▼</span>
          <span class="btn-label">下蹲</span>
        </button>

        <button type="button" class="touch-btn touch-btn-reload" data-action="reload">
          <span class="btn-icon">↻</span>
          <span class="btn-label">换弹</span>
        </button>

        <button type="button" class="touch-btn touch-btn-switch" data-action="switch">
          <span class="btn-icon">⇄</span>
          <span class="btn-label">切枪</span>
          <span class="btn-sub">AK-47</span>
        </button>

        <button type="button" class="touch-btn touch-btn-fire" data-action="fire">
          <span class="fire-ring"></span>
          <span class="btn-label">开火</span>
        </button>
      </div>
    `;

    this.root.appendChild(this.container);

    this.leftZone = this.container.querySelector('.touch-zone-left')!;
    this.rightZone = this.container.querySelector('.touch-zone-right')!;
    this.joyBase = this.container.querySelector('.joystick-base')!;
    this.joyKnob = this.container.querySelector('.joystick-knob')!;

    this.btnFire = this.container.querySelector('[data-action="fire"]')!;
    this.btnJump = this.container.querySelector('[data-action="jump"]')!;
    this.btnCrouch = this.container.querySelector('[data-action="crouch"]')!;
    this.btnReload = this.container.querySelector('[data-action="reload"]')!;
    this.btnSwitch = this.container.querySelector('[data-action="switch"]')!;
    this.btnBio = this.container.querySelector('[data-action="bio"]')!;
    this.btnAimAds = this.container.querySelector('[data-action="ads"]')!;
    this.btnAutoFire = this.container.querySelector('[data-action="autofire"]')!;
    this.btnAimAssist = this.container.querySelector('[data-action="aimassist"]')!;
  }

  private bindEvents(): void {
    this.leftZone.addEventListener('pointerdown', (e) => {
      if (!this.visible || this.stickPointerId !== null) return;
      e.preventDefault();
      this.stickPointerId = e.pointerId;
      this.leftZone.setPointerCapture?.(e.pointerId);

      const rect = this.leftZone.getBoundingClientRect();
      const localX = Math.max(66, Math.min(rect.width - 66, e.clientX - rect.left));
      const localY = Math.max(66, Math.min(rect.height - 66, e.clientY - rect.top));
      this.stickOriginX = e.clientX;
      this.stickOriginY = e.clientY;

      this.joyBase.style.left = `${localX}px`;
      this.joyBase.style.top = `${localY}px`;
      this.joyBase.classList.add('is-active');
      this.updateJoystick(e.clientX, e.clientY);
    });

    this.leftZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateJoystick(e.clientX, e.clientY);
    });

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      this.moveX = 0;
      this.moveZ = 0;
      this.resetJoystickVisual();
    };
    this.leftZone.addEventListener('pointerup', endStick);
    this.leftZone.addEventListener('pointercancel', endStick);

    this.rightZone.addEventListener('pointerdown', (e) => {
      if (!this.visible || this.lookPointerId !== null) return;
      e.preventDefault();
      this.lookPointerId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.rightZone.setPointerCapture?.(e.pointerId);
    });

    this.rightZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.pendingLookX += dx * this.sensitivity;
      this.pendingLookY += dy * this.sensitivity;
    });

    const endLook = (e: PointerEvent) => {
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    this.rightZone.addEventListener('pointerup', endLook);
    this.rightZone.addEventListener('pointercancel', endLook);

    this.btnFire.addEventListener('pointerdown', (e) => {
      if (!this.visible) return;
      e.preventDefault();
      e.stopPropagation();
      this.firePointerId = e.pointerId;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      this.fireHeld = true;
      this.btnFire.classList.add('is-pressed');
      this.btnFire.setPointerCapture?.(e.pointerId);
    });

    this.btnFire.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.firePointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.fireLastX;
      const dy = e.clientY - this.fireLastY;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      this.pendingLookX += dx * this.sensitivity * 0.85;
      this.pendingLookY += dy * this.sensitivity * 0.85;
    });

    const endFire = (e: PointerEvent) => {
      if (e.pointerId !== this.firePointerId) return;
      this.firePointerId = null;
      this.fireHeld = false;
      this.btnFire.classList.remove('is-pressed');
    };
    this.btnFire.addEventListener('pointerup', endFire);
    this.btnFire.addEventListener('pointercancel', endFire);

    this.btnJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.jumpHeld = true;
      this.btnJump.classList.add('is-pressed');
    });
    const endJump = () => {
      this.jumpHeld = false;
      this.btnJump.classList.remove('is-pressed');
    };
    this.btnJump.addEventListener('pointerup', endJump);
    this.btnJump.addEventListener('pointercancel', endJump);
    this.btnJump.addEventListener('pointerleave', endJump);

    this.btnCrouch.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.crouchToggled = !this.crouchToggled;
      this.btnCrouch.classList.toggle('is-active', this.crouchToggled);
    });

    // ADS toggle for firearms OR Heavy Slash trigger for Kukri / Dual Kukri!
    this.btnAimAds.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.meleeHeavyMode) {
        this.pendingHeavyAttack = true;
        this.flashButton(this.btnAimAds);
      } else {
        this.adsToggled = !this.adsToggled;
        this.btnAimAds.classList.toggle('is-active', this.adsToggled);
      }
    });

    this.btnReload.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.pendingReload = true;
      this.flashButton(this.btnReload);
    });

    this.btnSwitch.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.pendingSwitch = 'prev';
      this.flashButton(this.btnSwitch);
    });

    this.btnBio.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.pendingBio = true;
      this.flashButton(this.btnBio);
    });

    this.btnAutoFire.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.autoFireEnabled = !this.autoFireEnabled;
      this.setAssistToggles(this.autoFireEnabled, this.aimAssistEnabled);
      this.callbacks.onToggleAutoFire(this.autoFireEnabled);
    });

    this.btnAimAssist.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.aimAssistEnabled = !this.aimAssistEnabled;
      this.setAssistToggles(this.autoFireEnabled, this.aimAssistEnabled);
      this.callbacks.onToggleAimAssist(this.aimAssistEnabled);
    });

    const pauseBtn = this.container.querySelector('[data-action="pause"]')!;
    pauseBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onPauseClick();
    });
  }

  private flashButton(el: HTMLElement): void {
    el.classList.add('is-pressed');
    window.setTimeout(() => el.classList.remove('is-pressed'), 130);
  }

  private updateJoystick(clientX: number, clientY: number): void {
    const dx = clientX - this.stickOriginX;
    const dy = clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(this.stickMaxRadius, dist);
    const angle = Math.atan2(dy, dx);

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.joyKnob.style.transform = `translate3d(${knobX}px, ${knobY}px, 0)`;

    const norm = clampedDist / this.stickMaxRadius;
    if (norm < 0.1) {
      this.moveX = 0;
      this.moveZ = 0;
    } else {
      const scaled = (norm - 0.1) / 0.9;
      this.moveX = Math.cos(angle) * scaled;
      this.moveZ = -Math.sin(angle) * scaled;
    }
  }

  private resetJoystickVisual(): void {
    this.joyBase.classList.remove('is-active');
    this.joyBase.style.left = '';
    this.joyBase.style.top = '';
    this.joyKnob.style.transform = 'translate3d(0, 0, 0)';
  }

  public dispose(): void {
    this.container.remove();
  }
}
