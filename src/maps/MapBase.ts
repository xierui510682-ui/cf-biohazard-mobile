import * as THREE from 'three';
import type { CollisionWorld, RampCollider } from '@/physics/CollisionWorld';
import type { Engine } from '@/core/Engine';
import type { MapZoneMarker, SpawnPoint, SurfaceMaterialType } from '@/types/game';
import { TextureFactory } from '@/core/TextureFactory';

export interface SkyDomeConfig {
  topColor: number;
  horizonColor: number;
  bottomColor: number;
  sunColor: number;
  sunDirection: THREE.Vector3;
  sunSize?: number;
  hazeColor?: number;
  hazeStrength?: number;
}

/**
 * 3D 地图基类：
 * 负责构建场景网格、程序化天空穹顶、注册严密碰撞盒/斜坡、绑定 PBR 材质与纹理，
 * 并在切换地图时安全释放所有 GPU 资源。
 */
export abstract class MapBase {
  public abstract readonly id: string;
  public abstract readonly name: string;
  public abstract readonly boundsRadius: number;

  protected readonly root = new THREE.Group();
  protected readonly textures = new TextureFactory();
  protected readonly geometries: THREE.BufferGeometry[] = [];
  protected readonly materials: THREE.Material[] = [];
  protected readonly pointLights: THREE.PointLight[] = [];

  protected spawnPoints: SpawnPoint[] = [];
  protected patrolRoutes: Array<Array<{ x: number; y: number; z: number }>> = [];
  protected zoneMarkers: MapZoneMarker[] = [];

  public build(engine: Engine, collision: CollisionWorld): void {
    this.spawnPoints = [];
    this.patrolRoutes = [];
    this.zoneMarkers = [];
    this.onBuild(engine, collision);
    engine.scene.add(this.root);
    engine.registerPointLights(this.pointLights);
    engine.registerTextures(this.textures.getTrackedTextures());
    engine.registerPbrMaterials(this.materials);
  }

  protected abstract onBuild(engine: Engine, collision: CollisionWorld): void;

  public getSpawnPoints(): SpawnPoint[] {
    return this.spawnPoints;
  }

  public getPatrolRoutes(): Array<Array<{ x: number; y: number; z: number }>> {
    return this.patrolRoutes;
  }

  public getZoneMarkers(): MapZoneMarker[] {
    return this.zoneMarkers;
  }

  public resolveSurfaceType(tag?: string): SurfaceMaterialType {
    if (!tag) return 'metal';
    if (tag.includes('bio')) return 'bio';
    if (tag.includes('crate') || tag.includes('wood')) return 'wood';
    if (
      tag.includes('plaza') ||
      tag.includes('temple') ||
      tag.includes('pyramid') ||
      tag.includes('high_platform') ||
      tag.includes('east_platform') ||
      tag.includes('obelisk') ||
      tag.includes('parapet') ||
      tag.includes('narrow_bridge') ||
      tag.includes('east_pillar')
    ) {
      return 'stone';
    }
    return 'metal';
  }

  public update(_dt: number, _elapsed: number): void {
    // Optional animated lighting / ocean / bio-beacons
  }

  /**
   * 程序化大气天空穹顶（不受 Fog 影响，呈现晴朗海港或压抑血月黄昏天际线）
   */
  protected addSkyDome(cfg: SkyDomeConfig): THREE.Mesh {
    const geo = new THREE.SphereGeometry(220, 32, 20);
    this.geometries.push(geo);

    const mat = this.trackMaterial(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uTop: { value: new THREE.Color(cfg.topColor) },
          uHorizon: { value: new THREE.Color(cfg.horizonColor) },
          uBottom: { value: new THREE.Color(cfg.bottomColor) },
          uSunColor: { value: new THREE.Color(cfg.sunColor) },
          uSunDir: { value: cfg.sunDirection.clone().normalize() },
          uSunPower: { value: cfg.sunSize ?? 220.0 },
          uHazeColor: { value: new THREE.Color(cfg.hazeColor ?? cfg.horizonColor) },
          uHazeStrength: { value: cfg.hazeStrength ?? 0.2 },
        },
        vertexShader: `
          varying vec3 vWorldDir;
          void main() {
            vWorldDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uTop;
          uniform vec3 uHorizon;
          uniform vec3 uBottom;
          uniform vec3 uSunColor;
          uniform vec3 uSunDir;
          uniform float uSunPower;
          uniform vec3 uHazeColor;
          uniform float uHazeStrength;
          varying vec3 vWorldDir;
          void main() {
            vec3 d = normalize(vWorldDir);
            float y = d.y;
            vec3 col = y >= 0.0
              ? mix(uHorizon, uTop, pow(clamp(y, 0.0, 1.0), 0.58))
              : mix(uHorizon, uBottom, pow(clamp(-y, 0.0, 1.0), 0.5));
            float horizonBand = exp(-abs(y) * 9.0) * uHazeStrength;
            col = mix(col, uHazeColor, clamp(horizonBand, 0.0, 0.8));
            float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
            col += uSunColor * pow(sunDot, uSunPower) * 1.8;
            col += uSunColor * pow(sunDot, 12.0) * 0.25;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -10;
    this.root.add(mesh);
    return mesh;
  }

  protected addSolidBox(
    collision: CollisionWorld,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    material: THREE.Material,
    options?: { castShadow?: boolean; receiveShadow?: boolean; tag?: string }
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    this.root.add(mesh);
    collision.addBoxFromCenter(cx, cy, cz, sx, sy, sz, options?.tag);
    return mesh;
  }

  protected addDecorBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    material: THREE.Material,
    castShadow = false
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    this.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(cx, cy, cz);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    return mesh;
  }

  protected addSolidRamp(
    collision: CollisionWorld,
    ramp: RampCollider,
    material: THREE.Material,
    castShadow = true
  ): THREE.Mesh {
    const minX = Math.min(ramp.minX, ramp.maxX);
    const maxX = Math.max(ramp.minX, ramp.maxX);
    const minZ = Math.min(ramp.minZ, ramp.maxZ);
    const maxZ = Math.max(ramp.minZ, ramp.maxZ);
    const yBase = Math.min(ramp.yStart, ramp.yEnd);

    const calcY = (x: number, z: number): number => {
      let t =
        ramp.axis === 'z'
          ? (z - minZ) / Math.max(1e-4, maxZ - minZ)
          : (x - minX) / Math.max(1e-4, maxX - minX);
      t = Math.max(0, Math.min(1, t));
      if (ramp.direction === -1) t = 1 - t;
      return ramp.yStart + (ramp.yEnd - ramp.yStart) * t;
    };

    const y00 = calcY(minX, minZ);
    const y10 = calcY(maxX, minZ);
    const y11 = calcY(maxX, maxZ);
    const y01 = calcY(minX, maxZ);

    const positions: number[] = [];
    const uvs: number[] = [];

    const pushQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number]
    ) => {
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    };

    pushQuad([minX, y00, minZ], [minX, y01, maxZ], [maxX, y11, maxZ], [maxX, y10, minZ]);
    pushQuad([minX, yBase, minZ], [maxX, yBase, minZ], [maxX, yBase, maxZ], [minX, yBase, maxZ]);
    pushQuad([minX, yBase, minZ], [minX, y00, minZ], [maxX, y10, minZ], [maxX, yBase, minZ]);
    pushQuad([maxX, yBase, maxZ], [maxX, y11, maxZ], [minX, y01, maxZ], [minX, yBase, maxZ]);
    pushQuad([minX, yBase, maxZ], [minX, y01, maxZ], [minX, y00, minZ], [minX, yBase, minZ]);
    pushQuad([maxX, yBase, minZ], [maxX, y10, minZ], [maxX, y11, maxZ], [maxX, yBase, maxZ]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    this.geometries.push(geo);

    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    this.root.add(mesh);

    collision.addRamp(ramp);
    return mesh;
  }

  protected trackMaterial<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  protected addPointLight(
    x: number,
    y: number,
    z: number,
    color: number,
    intensity: number,
    distance: number
  ): THREE.PointLight {
    const light = new THREE.PointLight(color, intensity, distance, 1.5);
    light.position.set(x, y, z);
    this.root.add(light);
    this.pointLights.push(light);
    return light;
  }

  public dispose(engine: Engine): void {
    engine.scene.remove(this.root);
    engine.clearMapBindings();
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.textures.disposeAll();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.pointLights.length = 0;
    this.root.clear();
  }
}
