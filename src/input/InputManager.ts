import type { ActiveControlMode, ControlPreference, InputSnapshot } from '@/types/game';
import { DeviceDetector, type DeviceState } from './DeviceDetector';
import { DesktopInput } from './DesktopInput';
import { MobileTouchHUD, type MobileHUDCallbacks } from './MobileTouchHUD';
import { AimAssistSystem } from './AimAssistSystem';

/**
 * 统一跨端输入调度器：
 * 屏蔽 PC Pointer Lock 与手机多指触控 HUD 的底层差异，向核心玩法输出统一的 InputSnapshot。
 */
export class InputManager {
  public readonly device: DeviceDetector;
  public readonly desktop: DesktopInput;
  public readonly mobile: MobileTouchHUD;
  public readonly aimAssist: AimAssistSystem;

  private activeMode: ActiveControlMode = 'desktop';
  private gameplayActive = false;

  constructor(
    canvasElement: HTMLElement,
    touchHudRoot: HTMLElement,
    initialPreference: ControlPreference,
    mobileCallbacks: MobileHUDCallbacks
  ) {
    this.device = new DeviceDetector(initialPreference);
    this.desktop = new DesktopInput(canvasElement);
    this.mobile = new MobileTouchHUD(touchHudRoot, mobileCallbacks);
    this.aimAssist = new AimAssistSystem();

    this.device.subscribe((state) => this.handleDeviceChange(state));
  }

  public getActiveMode(): ActiveControlMode {
    return this.activeMode;
  }

  public setControlPreference(pref: ControlPreference): void {
    this.device.setPreference(pref);
  }

  public setGameplayActive(active: boolean): void {
    this.gameplayActive = active;
    this.syncActiveController();
  }

  private handleDeviceChange(state: DeviceState): void {
    this.activeMode = state.activeMode;
    this.syncActiveController();
  }

  private syncActiveController(): void {
    if (!this.gameplayActive) {
      this.desktop.setEnabled(false);
      this.mobile.setVisible(false);
      return;
    }

    if (this.activeMode === 'mobile') {
      this.desktop.setEnabled(false);
      this.mobile.setVisible(true);
    } else {
      this.mobile.setVisible(false);
      this.desktop.setEnabled(true);
    }
  }

  public poll(): InputSnapshot {
    if (!this.gameplayActive) {
      return {
        moveX: 0,
        moveZ: 0,
        lookDeltaX: 0,
        lookDeltaY: 0,
        jump: false,
        walk: false,
        crouch: false,
        fire: false,
        aim: false,
        heavyAttack: false,
        reload: false,
        switchSlot: null,
        bioTransform: false,
        ghostHunterTransform: false,
        scoreboardHeld: false,
        pause: false,
      };
    }

    if (this.activeMode === 'mobile') {
      return this.mobile.consume();
    }
    return this.desktop.consume();
  }

  public dispose(): void {
    this.desktop.dispose();
    this.mobile.dispose();
    this.device.dispose();
  }
}
