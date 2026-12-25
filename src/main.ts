import './styles/main.css';
import { GameApp } from '@/core/GameApp';
import { initNativeMobileRuntime } from '@/native/capacitorSetup';

declare global {
  interface Window {
    __CF_GAME_APP__?: GameApp;
  }
}

void initNativeMobileRuntime();
const app = new GameApp();
window.__CF_GAME_APP__ = app;
