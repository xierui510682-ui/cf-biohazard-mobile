import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import type { QualityLevel, QualityPreset } from '@/types/game';

export type FogConfig =
  | { type: 'linear'; color: number; near: number; far: number }
  | { type: 'exp2'; color: number; density: number };

export interface AtmosphereEnvironmentConfig {
  skyTop: number;
  skyHorizon: number;
  groundColor: number;
  sunColor: number;
  sunDirection: THREE.Vector3;
  envIntensity: number;
  exposureMultiplier?: number;
  bloomMultiplier?: number;
}

interface TrackedPbrMaterial {
  material: THREE.MeshStandardMaterial;
  normalMap: THREE.Texture | null;
}

/**
 * 跨端高画质 Three.js 渲染引擎核心：
 * - 自适应画质分级（动态切换 DPR、阴影贴图分辨率、PBR 法线开关、后处理 EffectComposer + UnrealBloomPass）
 * - 支持双套大气雾效（晴朗海港线性雾 Fog 与生化模式暗绿/暗红指数雾 FogExp2）
 * - 程序化 PMREM 天空环境贴图生成，让金属集装箱、钢铁甲板与武器呈现真实物理反射
 */
export class Engine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly container: HTMLElement;

  private quality: QualityLevel = 'high';
  private sunLight: THREE.DirectionalLight | null = null;
  private pointLights: THREE.PointLight[] = [];
  private trackedTextures: THREE.Texture[] = [];
  private trackedPbrMaterials: TrackedPbrMaterial[] = [];

  private fogConfig: FogConfig | null = null;
  private exposureMultiplier = 1.0;
  private bloomMultiplier = 1.0;

  // Post-processing (only active on High quality; bypassed on Medium/Low for mobile 60 FPS)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;

  // Procedural PMREM environment for crisp PBR reflections
  private pmremGenerator: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, initialQuality: QualityLevel = 'high') {
    this.container = container;
    this.quality = initialQuality;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(75, width / height, 0.08, 320);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.className = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.applyQuality(initialQuality);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.handleResize);
  }

  public getQualityPreset(): QualityPreset {
    return QUALITY_PRESETS[this.quality];
  }

  public getQualityLevel(): QualityLevel {
    return this.quality;
  }

  public isPostProcessingActive(): boolean {
    return this.composer !== null && this.getQualityPreset().postProcessing;
  }

  public registerSunLight(light: THREE.DirectionalLight): void {
    this.sunLight = light;
    this.syncLightingToQuality();
  }

  public registerPointLights(lights: THREE.PointLight[]): void {
    this.pointLights = lights;
    this.syncLightingToQuality();
  }

  public registerTextures(textures: THREE.Texture[]): void {
    this.trackedTextures = textures;
    this.syncTexturesToQuality();
  }

  public registerPbrMaterials(materials: THREE.Material[]): void {
    this.trackedPbrMaterials = [];
    for (const mat of materials) {
      if (mat instanceof THREE.MeshStandardMaterial && mat.normalMap) {
        this.trackedPbrMaterials.push({
          material: mat,
          normalMap: mat.normalMap,
        });
      }
    }
    this.syncMaterialsToQuality();
  }

  public setFog(color: number, near: number, far: number): void {
    this.fogConfig = { type: 'linear', color, near, far };
    this.applyFogConfig();
  }

  public setExp2Fog(color: number, density: number): void {
    this.fogConfig = { type: 'exp2', color, density };
    this.applyFogConfig();
  }

  /**
   * 实时微调雾效颜色与浓度（如生化变身时加重暗绿压抑氛围）
   */
  public setFogOverride(color: number | null, densityScale = 1.0): void {
    if (!this.fogConfig) return;
    if (color === null) {
      this.applyFogConfig();
      return;
    }
    const preset = this.getQualityPreset();
    if (!preset.fogEnabled) return;
    if (this.fogConfig.type === 'exp2') {
      this.scene.fog = new THREE.FogExp2(color, this.fogConfig.density * densityScale);
    } else {
      this.scene.fog = new THREE.Fog(color, this.fogConfig.near, this.fogConfig.far);
    }
  }

  private applyFogConfig(): void {
    const preset = this.getQualityPreset();
    if (!this.fogConfig || !preset.fogEnabled) {
      this.scene.fog = null;
      return;
    }
    if (this.fogConfig.type === 'exp2') {
      this.scene.fog = new THREE.FogExp2(this.fogConfig.color, this.fogConfig.density);
    } else {
      this.scene.fog = new THREE.Fog(this.fogConfig.color, this.fogConfig.near, this.fogConfig.far);
    }
  }

  /**
   * 根据当前地图光影氛围生成程序化 PMREM 环境反射贴图（零外链 HDR 依赖，显著增强金属与粗糙度层次）
   */
  public applyProceduralEnvironment(cfg: AtmosphereEnvironmentConfig): void {
    this.exposureMultiplier = cfg.exposureMultiplier ?? 1.0;
    this.bloomMultiplier = cfg.bloomMultiplier ?? 1.0;

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }

    const envScene = new THREE.Scene();
    const skyGeo = new THREE.SphereGeometry(40, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        topColor: { value: new THREE.Color(cfg.skyTop) },
        horizonColor: { value: new THREE.Color(cfg.skyHorizon) },
        groundColor: { value: new THREE.Color(cfg.groundColor) },
        sunColor: { value: new THREE.Color(cfg.sunColor) },
        sunDir: { value: cfg.sunDirection.clone().normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 groundColor;
        uniform vec3 sunColor;
        uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h >= 0.0
            ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.6))
            : mix(horizonColor, groundColor, pow(clamp(-h, 0.0, 1.0), 0.55));
          float sunAmt = max(dot(d, normalize(sunDir)), 0.0);
          col += sunColor * pow(sunAmt, 42.0) * 1.45;
          col += sunColor * pow(sunAmt, 7.0) * 0.18;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skySphere = new THREE.Mesh(skyGeo, skyMat);
    envScene.add(skySphere);

    this.envRenderTarget = this.pmremGenerator.fromScene(envScene, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = cfg.envIntensity;

    skyGeo.dispose();
    skyMat.dispose();

    this.syncExposureAndBloom();
  }

  public clearMapBindings(): void {
    this.sunLight = null;
    this.pointLights = [];
    this.trackedTextures = [];
    this.trackedPbrMaterials = [];
    this.fogConfig = null;
    this.scene.fog = null;
    this.scene.environment = null;
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.exposureMultiplier = 1.0;
    this.bloomMultiplier = 1.0;
  }

  public applyQuality(level: QualityLevel): void {
    this.quality = level;
    const preset = QUALITY_PRESETS[level];

    const dpr = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio);
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.type = preset.shadowType;
    this.renderer.shadowMap.needsUpdate = true;

    this.applyFogConfig();
    this.syncLightingToQuality();
    this.syncTexturesToQuality();
    this.syncMaterialsToQuality();
    this.syncPostProcessing(preset);
    this.syncExposureAndBloom();
    this.handleResize();
  }

  private syncPostProcessing(preset: QualityPreset): void {
    if (!preset.postProcessing) {
      this.disposePostProcessing();
      return;
    }

    if (!this.composer) {
      const width = Math.max(1, this.container.clientWidth || window.innerWidth);
      const height = Math.max(1, this.container.clientHeight || window.innerHeight);

      this.composerTarget = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: this.renderer.capabilities.isWebGL2 ? 4 : 0,
      });

      this.composer = new EffectComposer(this.renderer, this.composerTarget);
      const renderPass = new RenderPass(this.scene, this.camera);
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        preset.bloomStrength * this.bloomMultiplier,
        preset.bloomRadius,
        preset.bloomThreshold
      );
      const outputPass = new OutputPass();

      this.composer.addPass(renderPass);
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(outputPass);
    }
  }

  private syncExposureAndBloom(): void {
    const preset = this.getQualityPreset();
    this.renderer.toneMappingExposure = preset.exposure * this.exposureMultiplier;
    if (this.bloomPass) {
      this.bloomPass.strength = preset.bloomStrength * this.bloomMultiplier;
      this.bloomPass.radius = preset.bloomRadius;
      this.bloomPass.threshold = preset.bloomThreshold;
    }
  }

  private disposePostProcessing(): void {
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }
    if (this.bloomPass) {
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
    if (this.composerTarget) {
      this.composerTarget.dispose();
      this.composerTarget = null;
    }
  }

  private syncLightingToQuality(): void {
    const preset = this.getQualityPreset();
    if (this.sunLight) {
      this.sunLight.castShadow = preset.shadows;
      if (
        this.sunLight.shadow.mapSize.width !== preset.shadowMapSize ||
        this.sunLight.shadow.mapSize.height !== preset.shadowMapSize
      ) {
        this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
        if (this.sunLight.shadow.map) {
          this.sunLight.shadow.map.dispose();
          this.sunLight.shadow.map = null;
        }
      }
      this.sunLight.shadow.needsUpdate = true;
    }

    this.pointLights.forEach((light, index) => {
      light.visible = index < preset.maxPointLights;
    });
  }

  private syncTexturesToQuality(): void {
    const preset = this.getQualityPreset();
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const target = Math.min(preset.textureAnisotropy, maxAniso);
    for (const tex of this.trackedTextures) {
      tex.anisotropy = target;
      tex.needsUpdate = true;
    }
  }

  private syncMaterialsToQuality(): void {
    const enableNormal = this.getQualityPreset().pbrNormalMaps;
    for (const entry of this.trackedPbrMaterials) {
      const desired = enableNormal ? entry.normalMap : null;
      if (entry.material.normalMap !== desired) {
        entry.material.normalMap = desired;
        entry.material.needsUpdate = true;
      }
    }
  }

  public readonly handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.getQualityPreset().maxPixelRatio);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);

    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  };

  public render(): void {
    if (this.composer && this.getQualityPreset().postProcessing) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.disposePostProcessing();
    this.clearMapBindings();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
  }
}
