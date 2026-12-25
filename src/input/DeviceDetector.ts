import type { ActiveControlMode, ControlPreference } from '@/types/game';

export interface DeviceState {
  isTouchCapable: boolean;
  isCoarsePointer: boolean;
  isMobileUserAgent: boolean;
  isPortrait: boolean;
  detectedMode: ActiveControlMode;
  activeMode: ActiveControlMode;
  width: number;
  height: number;
}

type DeviceListener = (state: DeviceState) => void;

/**
 * 自动设备与屏幕方向检测模块：
 * - 综合 Pointer MediaQuery、maxTouchPoints、UA 与视口尺寸判断 PC / 移动端
 * - 支持手动偏好覆写（自动 / 强制PC / 强制手机触控测试），方便在电脑浏览器直接调试手机触控 HUD
 */
export class DeviceDetector {
  private preference: ControlPreference = 'auto';
  private listeners = new Set<DeviceListener>();
  private state: DeviceState;
  private pointerMedia: MediaQueryList | null = null;

  constructor(initialPreference: ControlPreference = 'auto') {
    this.preference = initialPreference;
    this.state = this.computeState();

    window.addEventListener('resize', this.handleChange);
    window.addEventListener('orientationchange', this.handleChange);

    if (typeof window.matchMedia === 'function') {
      this.pointerMedia = window.matchMedia('(pointer: coarse)');
      this.pointerMedia.addEventListener?.('change', this.handleChange);
    }
  }

  public setPreference(pref: ControlPreference): void {
    this.preference = pref;
    this.handleChange();
  }

  public getPreference(): ControlPreference {
    return this.preference;
  }

  public getState(): DeviceState {
    return this.state;
  }

  public subscribe(listener: DeviceListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private computeState(): DeviceState {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const isPortrait = height > width;
    const isTouchCapable =
      'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;
    const isCoarsePointer =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)').matches
        : false;
    const ua = navigator.userAgent || '';
    const isMobileUserAgent = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|HarmonyOS/i.test(
      ua
    );

    const detectedMode: ActiveControlMode =
      isMobileUserAgent || isCoarsePointer || (isTouchCapable && Math.min(width, height) <= 920)
        ? 'mobile'
        : 'desktop';

    const activeMode: ActiveControlMode =
      this.preference === 'auto' ? detectedMode : this.preference;

    return {
      isTouchCapable,
      isCoarsePointer,
      isMobileUserAgent,
      isPortrait,
      detectedMode,
      activeMode,
      width,
      height,
    };
  }

  private readonly handleChange = (): void => {
    const next = this.computeState();
    const changed =
      next.activeMode !== this.state.activeMode ||
      next.detectedMode !== this.state.detectedMode ||
      next.isPortrait !== this.state.isPortrait ||
      next.width !== this.state.width ||
      next.height !== this.state.height;
    this.state = next;
    if (changed) {
      for (const listener of this.listeners) {
        listener(this.state);
      }
    }
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleChange);
    window.removeEventListener('orientationchange', this.handleChange);
    this.pointerMedia?.removeEventListener?.('change', this.handleChange);
    this.listeners.clear();
  }
}
