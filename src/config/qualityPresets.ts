import * as THREE from 'three';
import type { ActiveControlMode, QualityLevel, QualityPreset } from '@/types/game';

/**
 * 跨端自适应画质分级配置：
 * - 高画质（PC 默认）：高 DPR (2.0) + 2K PCFSoft 柔化阴影 + PBR 法线/粗糙度/金属度 + UnrealBloom 后处理 + 全特效对象池
 * - 中画质（手机默认稳 60 帧）：平衡 DPR (1.3) + 1K 阴影 + PBR 纹理 + 关闭后处理大幅降发热 + 中规模对象池
 * - 低画质（低配防发烫）：1.0 DPR + 关闭阴影与后处理 + 精简法线与粒子预算，极限保帧
 */
export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  high: {
    id: 'high',
    label: '高画质',
    shortSpec: 'DPR 2.0 · 2K软阴影 · 后处理开',
    description: 'PC 推荐 · 2K 柔化阴影 · 全 PBR 贴图 · UnrealBloom 泛光后处理 · 满配对象池',
    maxPixelRatio: 2.0,
    shadows: true,
    shadowMapSize: 2048,
    shadowType: THREE.PCFSoftShadowMap,
    postProcessing: true,
    bloomStrength: 0.36,
    bloomRadius: 0.32,
    bloomThreshold: 0.88,
    pbrNormalMaps: true,
    fogEnabled: true,
    textureAnisotropy: 8,
    maxPointLights: 10,
    tracerEnabled: true,
    impactParticles: true,
    maxDecals: 64,
    maxShells: 42,
    maxParticles: 160,
    exposure: 1.14,
  },
  medium: {
    id: 'medium',
    label: '中画质',
    shortSpec: 'DPR 1.3 · 1K阴影 · 稳60帧',
    description: '手机默认 · 1K 实时阴影 · 全 PBR 质感 · 关闭后处理防发烫稳 60 帧',
    maxPixelRatio: 1.3,
    shadows: true,
    shadowMapSize: 1024,
    shadowType: THREE.PCFShadowMap,
    postProcessing: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
    pbrNormalMaps: true,
    fogEnabled: true,
    textureAnisotropy: 4,
    maxPointLights: 5,
    tracerEnabled: true,
    impactParticles: true,
    maxDecals: 36,
    maxShells: 20,
    maxParticles: 84,
    exposure: 1.1,
  },
  low: {
    id: 'low',
    label: '低画质',
    shortSpec: 'DPR 1.0 · 无阴影 · 极致省电',
    description: '低配畅玩 · 关闭阴影/后处理/弹壳 · 轻量化 PBR 渲染，最低发热功耗',
    maxPixelRatio: 1.0,
    shadows: false,
    shadowMapSize: 512,
    shadowType: THREE.BasicShadowMap,
    postProcessing: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
    pbrNormalMaps: false,
    fogEnabled: true,
    textureAnisotropy: 1,
    maxPointLights: 2,
    tracerEnabled: false,
    impactParticles: true,
    maxDecals: 18,
    maxShells: 0,
    maxParticles: 36,
    exposure: 1.06,
  },
};

export const QUALITY_ORDER: QualityLevel[] = ['high', 'medium', 'low'];

export function getRecommendedQuality(mode: ActiveControlMode): QualityLevel {
  return mode === 'mobile' ? 'medium' : 'high';
}
