import type { DeviceDetector, DeviceState } from '@/input/DeviceDetector';

/**
 * 手机横屏游玩引导守卫：
 * 检测到移动触控模式且当前为竖屏时，弹出精致的横屏引导遮罩，并支持一键尝试进入全屏并锁定横屏方向。
 */
export class OrientationGuard {
  private readonly root: HTMLElement;
  private readonly overlay: HTMLDivElement;
  private dismissedTemporarily = false;
  private unsubscribe: () => void;

  constructor(root: HTMLElement, detector: DeviceDetector) {
    this.root = root;
    this.overlay = document.createElement('div');
    this.overlay.className = 'orientation-guard';
    this.overlay.innerHTML = `
      <div class="orientation-card">
        <div class="phone-rotate-anim" aria-hidden="true">
          <div class="phone-frame">
            <div class="phone-screen"></div>
          </div>
        </div>
        <h2 class="orientation-title">请横屏游玩</h2>
        <p class="orientation-desc">
          火线突击采用双指虚拟摇杆与右侧战术按键布局，横向握持手机将获得最佳 3D FPS 视野与操控体验。
        </p>
        <div class="orientation-actions">
          <button type="button" class="btn-primary orientation-lock-btn">一键全屏横屏</button>
          <button type="button" class="btn-ghost orientation-skip-btn">暂不切换</button>
        </div>
        <div class="orientation-hint">如系统未自动旋转，请开启手机“自动旋转”后横置设备</div>
      </div>
    `;

    this.root.appendChild(this.overlay);

    this.overlay.querySelector('.orientation-lock-btn')?.addEventListener('click', () => {
      void this.tryLockLandscape();
    });
    this.overlay.querySelector('.orientation-skip-btn')?.addEventListener('click', () => {
      this.dismissedTemporarily = true;
      this.overlay.classList.remove('is-visible');
    });

    this.unsubscribe = detector.subscribe((state) => this.sync(state));
  }

  public async tryLockLandscape(): Promise<void> {
    try {
      const docEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (!document.fullscreenElement) {
        if (docEl.requestFullscreen) {
          await docEl.requestFullscreen();
        } else if (docEl.webkitRequestFullscreen) {
          await docEl.webkitRequestFullscreen();
        }
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (type: 'landscape' | 'landscape-primary') => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape');
      }
    } catch {
      // iOS Safari or desktop browsers may disallow programmatic orientation lock; user rotates manually
    }
  }

  private sync(state: DeviceState): void {
    if (!state.isPortrait) {
      this.dismissedTemporarily = false;
    }
    const shouldShow = state.activeMode === 'mobile' && state.isPortrait && !this.dismissedTemporarily;
    this.overlay.classList.toggle('is-visible', shouldShow);
  }

  public dispose(): void {
    this.unsubscribe();
    this.overlay.remove();
  }
}
