import type { WeaponSlot } from '@/types/game';

export interface DesktopRawInput {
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

/**
 * PC 端键鼠输入处理器（Pointer Lock API）：
 * - WASD 移动、鼠标瞄准、Space 跳跃、Shift 静步、Ctrl / C 下蹲
 * - 左键开火/轻击、右键开镜/尼泊尔重击、R 换弹
 * - 1/2/3/4 直切槽位、Q 切回上一把武器（经典 CF 手感）、滚轮轮切
 * - E 键变身幽灵猎手、F 键生化变身体验
 */
export class DesktopInput {
  private readonly targetElement: HTMLElement;
  private readonly keys = new Set<string>();

  private enabled = false;
  private isLocked = false;
  private mouseDownLeft = false;
  private mouseDownRight = false;

  private pendingLookX = 0;
  private pendingLookY = 0;
  private pendingReload = false;
  private pendingSwitchSlot: WeaponSlot | 'prev' | 'next' | null = null;
  private pendingBioTransform = false;
  private pendingGhostHunter = false;
  private pendingPause = false;

  private sensitivity = 0.0022;
  private onLockChangeCallback?: (locked: boolean) => void;

  constructor(targetElement: HTMLElement) {
    this.targetElement = targetElement;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.targetElement.addEventListener('contextmenu', this.onContextMenu);
  }

  public setSensitivity(value: number): void {
    this.sensitivity = value;
  }

  public setOnLockChange(cb: (locked: boolean) => void): void {
    this.onLockChangeCallback = cb;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.resetStates();
      if (document.pointerLockElement === this.targetElement) {
        document.exitPointerLock?.();
      }
    }
  }

  public isPointerLocked(): boolean {
    return this.isLocked;
  }

  public requestPointerLock(): void {
    if (!this.enabled) return;
    try {
      const result = this.targetElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Ignore browser rejection outside user gesture
        });
      }
    } catch {
      // Ignore
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  public resetStates(): void {
    this.keys.clear();
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pendingReload = false;
    this.pendingSwitchSlot = null;
    this.pendingBioTransform = false;
    this.pendingGhostHunter = false;
    this.pendingPause = false;
  }

  public consume(): DesktopRawInput {
    let moveX = 0;
    let moveZ = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveZ += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveZ -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;

    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    const out: DesktopRawInput = {
      moveX,
      moveZ,
      lookDeltaX: this.pendingLookX,
      lookDeltaY: this.pendingLookY,
      jump: this.keys.has('Space'),
      walk: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      crouch:
        this.keys.has('ControlLeft') ||
        this.keys.has('ControlRight') ||
        this.keys.has('KeyC'),
      fire: this.mouseDownLeft && this.isLocked,
      aim: this.mouseDownRight && this.isLocked,
      heavyAttack: this.mouseDownRight && this.isLocked,
      reload: this.pendingReload,
      switchSlot: this.pendingSwitchSlot,
      bioTransform: this.pendingBioTransform,
      ghostHunterTransform: this.pendingGhostHunter,
      scoreboardHeld: this.keys.has('Tab'),
      pause: this.pendingPause,
    };

    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pendingReload = false;
    this.pendingSwitchSlot = null;
    this.pendingBioTransform = false;
    this.pendingGhostHunter = false;
    this.pendingPause = false;

    return out;
  }

  private readonly onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.targetElement;
    this.isLocked = locked;
    if (!locked) {
      this.mouseDownLeft = false;
      this.mouseDownRight = false;
      this.keys.clear();
    }
    this.onLockChangeCallback?.(locked);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'Tab') {
      e.preventDefault();
    }
    if (!this.isLocked && e.code !== 'Escape' && e.code !== 'KeyP' && e.code !== 'KeyE' && e.code !== 'Tab') {
      return;
    }

    const firstPress = !this.keys.has(e.code);
    this.keys.add(e.code);

    if (firstPress) {
      if (e.code === 'KeyR') this.pendingReload = true;
      else if (e.code === 'Digit1') this.pendingSwitchSlot = 0;
      else if (e.code === 'Digit2') this.pendingSwitchSlot = 1;
      else if (e.code === 'Digit3') this.pendingSwitchSlot = 2;
      else if (e.code === 'Digit4') this.pendingSwitchSlot = 3;
      else if (e.code === 'KeyQ') this.pendingSwitchSlot = 'prev';
      else if (e.code === 'KeyF') this.pendingBioTransform = true;
      else if (e.code === 'KeyE') this.pendingGhostHunter = true;
      else if (e.code === 'KeyP') this.pendingPause = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.enabled || !this.isLocked) return;
    const dx = Math.max(-240, Math.min(240, e.movementX));
    const dy = Math.max(-240, Math.min(240, e.movementY));
    this.pendingLookX += dx * this.sensitivity;
    this.pendingLookY += dy * this.sensitivity;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.enabled) return;
    if (!this.isLocked) {
      if (e.target === this.targetElement) {
        this.requestPointerLock();
      }
      return;
    }
    if (e.button === 0) this.mouseDownLeft = true;
    if (e.button === 2) this.mouseDownRight = true;
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDownLeft = false;
    if (e.button === 2) this.mouseDownRight = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.enabled || !this.isLocked) return;
    if (Math.abs(e.deltaY) > 4) {
      this.pendingSwitchSlot = 'next';
    }
  };

  private readonly onBlur = (): void => {
    this.resetStates();
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    if (this.enabled) e.preventDefault();
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.targetElement.removeEventListener('contextmenu', this.onContextMenu);
  }
}
