import { QUALITY_ORDER, QUALITY_PRESETS } from '@/config/qualityPresets';
import type {
  ActiveControlMode,
  BioLmgChoice,
  ControlPreference,
  GameModeId,
  GameSettings,
  QualityLevel,
  RifleChoice,
} from '@/types/game';

export interface MainMenuCallbacks {
  onSelectMode: (mode: GameModeId) => void;
  onSelectQuality: (quality: QualityLevel) => void;
  onSelectControl: (pref: ControlPreference) => void;
  onSelectRifle: (rifle: RifleChoice) => void;
  onSelectBioLmg: (lmg: BioLmgChoice) => void;
  onToggleAutoFire: (enabled: boolean) => void;
  onToggleAimAssist: (enabled: boolean) => void;
  onStartGame: () => void;
}

/**
 * 响应式战术主菜单 UI：
 * - 适配电脑宽屏与手机横屏短高度视口，内置 CF 武器配装选择（AK-47 / M4A1 / 加特林 / RPK）
 */
export class MainMenuUI {
  private readonly root: HTMLElement;
  private readonly callbacks: MainMenuCallbacks;
  private container!: HTMLDivElement;

  private settings: GameSettings;
  private detectedMode: ActiveControlMode = 'desktop';

  constructor(root: HTMLElement, initialSettings: GameSettings, callbacks: MainMenuCallbacks) {
    this.root = root;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    this.buildDOM();
    this.syncUI();
  }

  public setVisible(visible: boolean): void {
    this.container.classList.toggle('is-visible', visible);
  }

  public updateState(settings: GameSettings, detectedMode: ActiveControlMode): void {
    this.settings = { ...settings };
    this.detectedMode = detectedMode;
    this.syncUI();
  }

  private buildDOM(): void {
    this.container = document.createElement('div');
    this.container.className = 'main-menu is-visible';
    this.container.innerHTML = `
      <div class="menu-backdrop-vignette"></div>
      <div class="menu-shell">
        <header class="menu-header">
          <div class="brand-block">
            <span class="brand-tag">PHASE 4 · 5v5 AI · 16-PLAYER BIOHAZARD · SCOREBOARD</span>
            <h1 class="brand-title">火线突击 <span class="brand-sub">CROSSFIRE WEB</span></h1>
          </div>
          <div class="device-badge" data-role="device-badge">设备检测中...</div>
        </header>

        <main class="menu-grid">
          <section class="menu-panel mode-panel">
            <div class="panel-heading">
              <span class="panel-accent"></span>
              <h2>选择作战模式与经典地图</h2>
            </div>

            <div class="mode-cards">
              <button type="button" class="mode-card" data-mode="tdm">
                <div class="mode-card-top">
                  <span class="mode-pill mode-pill-blue">团队竞技 · 5v5</span>
                  <span class="mode-map-tag">运输船</span>
                </div>
                <div class="mode-card-title">运输船 · 5v5 经典 40 杀对决</div>
                <p class="mode-card-desc">
                  保卫者 vs 潜伏者 10 人满编交火，AI 具备急停平移对枪与残血找掩体，阵亡 3 秒复活 + 2 秒无敌护盾。
                </p>
                <div class="mode-features">
                  <span>5v5 先达40杀</span>
                  <span>3秒复活+2秒护盾</span>
                  <span>战术AI对枪</span>
                </div>
              </button>

              <button type="button" class="mode-card" data-mode="biohazard">
                <div class="mode-card-top">
                  <span class="mode-pill mode-pill-bio">生化模式 · 16人局</span>
                  <span class="mode-map-tag">生化金字塔</span>
                </div>
                <div class="mode-card-title">生化金字塔 · 16人感染突围</div>
                <p class="mode-card-desc">
                  1 玩家 + 15 Bot：开局 15 秒抢占高台/笼子抱团集火，随机诞生 2 名红光狂暴母体，定时空投弹药补给箱！
                </p>
                <div class="mode-features">
                  <span>15秒分散+2母体</span>
                  <span>弹药补给箱</span>
                  <span>变身幽灵猎手</span>
                </div>
              </button>
            </div>
          </section>

          <section class="menu-panel config-panel">
            <div class="panel-heading">
              <span class="panel-accent"></span>
              <h2>CF 武器库 · 画质 · 跨端操控</h2>
            </div>

            <div class="config-group">
              <div class="config-label-row">
                <span class="config-label">主战武器</span>
                <span class="config-hint">战局内按 1/2/3/4/Q 或点击底部武器栏秒切</span>
              </div>
              <div class="weapon-pick-grid">
                <div class="segmented-row">
                  <button type="button" class="seg-btn" data-rifle="ak47_fire">AK-47</button>
                  <button type="button" class="seg-btn" data-rifle="m4a1_thunder">M4A1</button>
                </div>
                <div class="segmented-row">
                  <button type="button" class="seg-btn" data-biolmg="gatling_inferno">加特林 150发</button>
                  <button type="button" class="seg-btn" data-biolmg="rpk_dragon">RPK 120发</button>
                </div>
              </div>
            </div>

            <div class="config-group">
              <div class="config-label-row">
                <span class="config-label">画面质量</span>
                <span class="config-hint" data-role="quality-desc"></span>
              </div>
              <div class="segmented-row" data-role="quality-row">
                ${QUALITY_ORDER.map(
                  (q) =>
                    `<button type="button" class="seg-btn" data-quality="${q}">${QUALITY_PRESETS[q].label}</button>`
                ).join('')}
              </div>
            </div>

            <div class="config-group">
              <div class="config-label-row">
                <span class="config-label">操作端模式</span>
                <span class="config-hint">PC 可切手机触控体验底部武器栏与自动开火</span>
              </div>
              <div class="segmented-row" data-role="control-row">
                <button type="button" class="seg-btn" data-control="auto">自动检测</button>
                <button type="button" class="seg-btn" data-control="desktop">PC 键鼠</button>
                <button type="button" class="seg-btn" data-control="mobile">手机触控</button>
              </div>
            </div>

            <div class="config-group assist-row">
              <label class="toggle-chip">
                <input type="checkbox" data-role="autofire-toggle" />
                <span class="toggle-track"></span>
                <span class="toggle-text">移动端自动开火</span>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" data-role="aimassist-toggle" />
                <span class="toggle-track"></span>
                <span class="toggle-text">轻微辅助瞄准</span>
              </label>
            </div>

            <div class="controls-legend">
              <div class="legend-item">
                <strong>PC：</strong>1/2/3/4/Q 切枪 · Tab 查看战绩板 · 右键开镜/刀重击 · E 变身幽灵猎手 · Shift 静步 · Ctrl/C 下蹲
              </div>
              <div class="legend-item">
                <strong>手机：</strong>点击顶部比分栏看战绩 · 点击底部武器栏秒切 · 持刀自动切【重击】 · 定时拾取蓝金弹药补给箱
              </div>
            </div>

            <button type="button" class="deploy-btn" data-role="deploy-btn">
              <span class="deploy-title">进入战场</span>
              <span class="deploy-sub" data-role="deploy-sub">部署至运输船</span>
            </button>
          </section>
        </main>
      </div>
    `;

    this.root.appendChild(this.container);
    this.bindEvents();
  }

  private bindEvents(): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as GameModeId;
        this.settings.mode = mode;
        this.syncUI();
        this.callbacks.onSelectMode(mode);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-rifle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = btn.dataset.rifle as RifleChoice;
        this.settings.preferredRifle = r;
        this.syncUI();
        this.callbacks.onSelectRifle(r);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-biolmg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lmg = btn.dataset.biolmg as BioLmgChoice;
        this.settings.preferredBioLmg = lmg;
        this.syncUI();
        this.callbacks.onSelectBioLmg(lmg);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const quality = btn.dataset.quality as QualityLevel;
        this.settings.quality = quality;
        this.syncUI();
        this.callbacks.onSelectQuality(quality);
      });
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pref = btn.dataset.control as ControlPreference;
        this.settings.controlPreference = pref;
        this.syncUI();
        this.callbacks.onSelectControl(pref);
      });
    });

    const autoFireInput = this.container.querySelector<HTMLInputElement>('[data-role="autofire-toggle"]')!;
    autoFireInput.addEventListener('change', () => {
      this.settings.autoFire = autoFireInput.checked;
      this.callbacks.onToggleAutoFire(autoFireInput.checked);
    });

    const aimAssistInput = this.container.querySelector<HTMLInputElement>('[data-role="aimassist-toggle"]')!;
    aimAssistInput.addEventListener('change', () => {
      this.settings.aimAssist = aimAssistInput.checked;
      this.callbacks.onToggleAimAssist(aimAssistInput.checked);
    });

    this.container.querySelector('[data-role="deploy-btn"]')?.addEventListener('click', () => {
      this.callbacks.onStartGame();
    });
  }

  private syncUI(): void {
    this.container.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.mode === this.settings.mode);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-rifle]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.rifle === this.settings.preferredRifle);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-biolmg]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.biolmg === this.settings.preferredBioLmg);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.quality === this.settings.quality);
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-control]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.control === this.settings.controlPreference);
    });

    const qualityDesc = this.container.querySelector('[data-role="quality-desc"]')!;
    const qPreset = QUALITY_PRESETS[this.settings.quality];
    qualityDesc.textContent = qPreset.shortSpec;

    const autoFireInput = this.container.querySelector<HTMLInputElement>('[data-role="autofire-toggle"]')!;
    autoFireInput.checked = this.settings.autoFire;

    const aimAssistInput = this.container.querySelector<HTMLInputElement>('[data-role="aimassist-toggle"]')!;
    aimAssistInput.checked = this.settings.aimAssist;

    const activeResolved =
      this.settings.controlPreference === 'auto' ? this.detectedMode : this.settings.controlPreference;
    const badge = this.container.querySelector('[data-role="device-badge"]')!;
    badge.textContent =
      activeResolved === 'mobile'
        ? `当前操控：手机横屏触控${this.settings.controlPreference === 'mobile' && this.detectedMode === 'desktop' ? ' (预览)' : ''}`
        : '当前操控：PC Pointer Lock 键鼠';

    const deploySub = this.container.querySelector('[data-role="deploy-sub"]')!;
    deploySub.textContent =
      this.settings.mode === 'tdm'
        ? `部署至 运输船 · ${this.settings.preferredRifle === 'ak47_fire' ? 'AK-47' : 'M4A1'} 配装`
        : `部署至 生化金字塔 · ${this.settings.preferredBioLmg === 'gatling_inferno' ? '加特林-炼狱' : 'RPK-盘龙'}`;
  }

  public dispose(): void {
    this.container.remove();
  }
}
