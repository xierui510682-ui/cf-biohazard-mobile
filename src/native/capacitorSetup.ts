import { Capacitor } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';

/**
 * Capacitor 原生移动运行时初始化：
 * - 在 Android / iOS 原生壳中自动隐藏系统状态栏并开启全屏沉浸模式
 * - 切回前台或屏幕焦点恢复时自动重新隐藏状态栏，防止误滑下拉后残留系统栏
 * - 同时在支持的移动浏览器中尝试锁定横屏方向（Landscape）
 */
export async function initNativeMobileRuntime(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  const hideBars = async () => {
    try {
      await StatusBar.setOverlaysWebView({ overlay: true });
      await StatusBar.hide();
    } catch {
      // Native MainActivity immersive sticky insets will still enforce fullscreen
    }
  };

  await hideBars();

  // Lock orientation via Web Screen Orientation API as secondary guard alongside AndroidManifest sensorLandscape
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (mode: 'landscape' | 'landscape-primary') => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
    }
  } catch {
    // Handled natively by android:screenOrientation="sensorLandscape"
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void hideBars();
    }
  });
  window.addEventListener('focus', () => {
    void hideBars();
  });
}
