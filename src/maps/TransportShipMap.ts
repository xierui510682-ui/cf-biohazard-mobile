import * as THREE from 'three';
import { MapBase } from './MapBase';
import type { Engine } from '@/core/Engine';
import type { CollisionWorld } from '@/physics/CollisionWorld';

/**
 * 团队竞技经典地图：运输船（Transport Ship）
 * 阶段二高画质升级：
 * - 晴朗海港光影：程序化碧蓝海港天空穹顶 + PMREM 物理环境反射 + ACESFilmic 影调 + 2K 实时软阴影
 * - 全套程序化 PBR 材质：集装箱波纹钢板（法线/粗糙度/金属度）、防滑菱形钢甲板、木质补给箱
 */
export class TransportShipMap extends MapBase {
  public readonly id = 'transport_ship';
  public readonly name = '运输船 · TRANSPORT SHIP';
  public readonly boundsRadius = 34;

  private oceanMesh: THREE.Mesh | null = null;

  protected onBuild(engine: Engine, collision: CollisionWorld): void {
    // 1. Bright Sunny Harbor Atmosphere (晴朗海港光照 · 明亮通透)
    const sunDir = new THREE.Vector3(32, 46, 22).normalize();
    engine.scene.background = new THREE.Color(0x6bb8f5);
    engine.setFog(0xa8d8fa, 54, 195);

    this.addSkyDome({
      topColor: 0x1a72d4,
      horizonColor: 0xbde4ff,
      bottomColor: 0x0c4a6e,
      sunColor: 0xfff5d6,
      sunDirection: sunDir,
      sunSize: 280,
      hazeColor: 0xdbeafe,
      hazeStrength: 0.35,
    });

    engine.applyProceduralEnvironment({
      skyTop: 0x2a82e0,
      skyHorizon: 0xd0ecff,
      groundColor: 0x1a4a6e,
      sunColor: 0xfff4d2,
      sunDirection: sunDir,
      envIntensity: 1.05,
      exposureMultiplier: 1.04,
      bloomMultiplier: 0.82,
    });

    // Sky-to-sea hemisphere bounce light + crisp golden harbor sunlight + cool rim fill
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x264869, 1.05);
    this.root.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff6e0, 2.25);
    sun.position.copy(sunDir).multiplyScalar(62);
    sun.shadow.camera.left = -38;
    sun.shadow.camera.right = 38;
    sun.shadow.camera.top = 38;
    sun.shadow.camera.bottom = -38;
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 135;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.032;
    this.root.add(sun);
    engine.registerSunLight(sun);

    const seaBounce = new THREE.DirectionalLight(0x7dd3fc, 0.45);
    seaBounce.position.set(-28, 18, -26);
    this.root.add(seaBounce);

    // 2. Full Procedural PBR Materials (Albedo + Normal + Roughness + Metalness)
    const deckPbr = this.textures.createShipDeckPBR(10, 18);
    const deckMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: deckPbr.map,
        normalMap: deckPbr.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: deckPbr.roughnessMap,
        metalnessMap: deckPbr.metalnessMap,
        roughness: 0.88,
        metalness: 0.72,
      })
    );

    const rampPbr = this.textures.createShipDeckPBR(2, 4);
    const steelRampMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: rampPbr.map,
        normalMap: rampPbr.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: rampPbr.roughnessMap,
        metalnessMap: rampPbr.metalnessMap,
        color: 0xb0c0d4,
        roughness: 0.72,
        metalness: 0.85,
      })
    );

    const hullMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x3b4a5e,
        roughness: 0.56,
        metalness: 0.58,
      })
    );
    const redHullStripeMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xa62020, roughness: 0.52, metalness: 0.35 })
    );

    const makeContainerMat = (base: string, dark: string, code: string) => {
      const pbr = this.textures.createContainerPBR(base, dark, code);
      return this.trackMaterial(
        new THREE.MeshStandardMaterial({
          map: pbr.map,
          normalMap: pbr.normalMap,
          normalScale: new THREE.Vector2(1.35, 1.35),
          roughnessMap: pbr.roughnessMap,
          metalnessMap: pbr.metalnessMap,
          roughness: 0.85,
          metalness: 0.76,
        })
      );
    };

    const blueContainerMat = makeContainerMat('#1e54d8', '#152554', 'GR-01');
    const redContainerMat = makeContainerMat('#c42323', '#490c0c', 'BL-02');
    const greenContainerMat = makeContainerMat('#326745', '#152c1d', 'MIL-07');
    const orangeContainerMat = makeContainerMat('#cf601d', '#4f1e07', 'CARGO');

    const woodPbr = this.textures.createWoodCratePBR();
    const woodCrateMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: woodPbr.map,
        normalMap: woodPbr.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: woodPbr.roughnessMap,
        metalnessMap: woodPbr.metalnessMap,
        roughness: 0.94,
        metalness: 0.4,
      })
    );

    const hazardMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: this.textures.createHazardStripeTexture(4, 1),
        roughness: 0.58,
        metalness: 0.28,
      })
    );
    const tunnelWallMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: this.textures.createTunnelConcreteTexture(6, 1),
        roughness: 0.78,
        metalness: 0.22,
      })
    );
    const tunnelFloorPbr = this.textures.createShipDeckPBR(2, 10);
    const tunnelFloorMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: tunnelFloorPbr.map,
        normalMap: tunnelFloorPbr.normalMap,
        roughnessMap: tunnelFloorPbr.roughnessMap,
        metalnessMap: tunnelFloorPbr.metalnessMap,
        color: 0x73849c,
        roughness: 0.82,
        metalness: 0.65,
      })
    );
    const warmLightMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xfef9c3,
        emissive: 0xf59e0b,
        emissiveIntensity: 2.2,
      })
    );

    // 3. Main Deck partitioned cleanly around the two underground tunnel stairwells
    this.addSolidBox(collision, -9.45, -0.2, 0, 15.1, 0.4, 63.0, deckMat, {
      castShadow: false,
      tag: 'deck_west',
    });
    this.addSolidBox(collision, 9.45, -0.2, 0, 15.1, 0.4, 63.0, deckMat, {
      castShadow: false,
      tag: 'deck_east',
    });
    this.addSolidBox(collision, 0, -0.2, -25.5, 3.8, 0.4, 12.0, deckMat, {
      castShadow: false,
      tag: 'deck_north_cap',
    });
    this.addSolidBox(collision, 0, -0.2, 25.5, 3.8, 0.4, 12.0, deckMat, {
      castShadow: false,
      tag: 'deck_south_cap',
    });
    this.addSolidBox(collision, 0, -0.14, 0, 3.8, 0.28, 25.0, deckMat, {
      castShadow: false,
      tag: 'tunnel_roof',
    });

    // 4. Underground Tunnel Structure (地道: Y = -2.6m to -0.28m)
    this.addSolidBox(collision, 0, -2.8, 0, 4.4, 0.4, 27.0, tunnelFloorMat, {
      castShadow: false,
      tag: 'tunnel_floor',
    });
    this.addSolidBox(collision, -2.1, -1.45, 0, 0.4, 2.9, 39.2, tunnelWallMat, {
      castShadow: false,
      tag: 'tunnel_wall_west',
    });
    this.addSolidBox(collision, 2.1, -1.45, 0, 0.4, 2.9, 39.2, tunnelWallMat, {
      castShadow: false,
      tag: 'tunnel_wall_east',
    });
    this.addSolidBox(collision, 0, -1.45, 19.7, 4.4, 2.9, 0.4, tunnelWallMat, { castShadow: false });
    this.addSolidBox(collision, 0, -1.45, -19.7, 4.4, 2.9, 0.4, tunnelWallMat, { castShadow: false });

    this.addSolidRamp(
      collision,
      {
        minX: -1.9,
        maxX: 1.9,
        minZ: 12.5,
        maxZ: 19.5,
        yStart: -2.6,
        yEnd: 0.0,
        axis: 'z',
        direction: 1,
        tag: 'tunnel_ramp_south',
      },
      steelRampMat,
      false
    );
    this.addSolidRamp(
      collision,
      {
        minX: -1.9,
        maxX: 1.9,
        minZ: -19.5,
        maxZ: -12.5,
        yStart: -2.6,
        yEnd: 0.0,
        axis: 'z',
        direction: -1,
        tag: 'tunnel_ramp_north',
      },
      steelRampMat,
      false
    );

    for (const s of [-1, 1]) {
      this.addSolidBox(collision, -2.02, 0.36, s * 16.0, 0.24, 0.72, 7.0, hazardMat, { tag: 'tunnel_curb' });
      this.addSolidBox(collision, 2.02, 0.36, s * 16.0, 0.24, 0.72, 7.0, hazardMat, { tag: 'tunnel_curb' });
      this.addDecorBox(-2.02, 1.3, s * 19.4, 0.24, 2.6, 0.24, hazardMat, true);
      this.addDecorBox(2.02, 1.3, s * 19.4, 0.24, 2.6, 0.24, hazardMat, true);
      this.addDecorBox(0, 2.6, s * 19.4, 4.3, 0.28, 0.35, hazardMat, true);
    }

    for (const tz of [-9, 0, 9]) {
      this.addDecorBox(0, -0.34, tz, 1.8, 0.08, 0.35, warmLightMat, false);
      this.addPointLight(0, -0.75, tz, 0xffb347, 5.5, 14);
    }

    // 5. Ship Perimeter Hull Walls
    this.addSolidBox(collision, -16.85, 1.8, 0, 0.7, 4.0, 63.0, hullMat, { tag: 'hull_west' });
    this.addSolidBox(collision, 16.85, 1.8, 0, 0.7, 4.0, 63.0, hullMat, { tag: 'hull_east' });
    this.addSolidBox(collision, 0, 2.2, -31.35, 34.4, 4.8, 0.7, hullMat, { tag: 'hull_north' });
    this.addSolidBox(collision, 0, 2.2, 31.35, 34.4, 4.8, 0.7, hullMat, { tag: 'hull_south' });

    // 6. Symmetrical Shipping Containers, Crates & Elevated Sniper Ramps
    for (const s of [-1, 1]) {
      const teamMat = s > 0 ? blueContainerMat : redContainerMat;
      const altMat = s > 0 ? greenContainerMat : orangeContainerMat;

      this.addSolidBox(collision, -6.2, 1.4, s * 23.2, 5.2, 2.8, 2.6, teamMat, { tag: 'container_spawn' });
      this.addSolidBox(collision, 6.2, 1.4, s * 23.2, 5.2, 2.8, 2.6, teamMat, { tag: 'container_spawn' });

      this.addSolidBox(collision, -14.8, 2.7, s * 8.5, 3.0, 5.4, 9.2, altMat, { tag: 'container_flank' });
      this.addSolidBox(collision, 14.8, 2.7, s * 8.5, 3.0, 5.4, 9.2, altMat, { tag: 'container_flank' });

      this.addSolidBox(collision, -7.6, 1.4, s * 8.2, 2.9, 2.8, 7.6, teamMat, { tag: 'container_mid' });
      this.addSolidBox(collision, 7.6, 1.4, s * 8.2, 2.9, 2.8, 7.6, teamMat, { tag: 'container_mid' });

      this.addSolidBox(collision, -5.4, 0.65, s * 10.8, 1.3, 1.3, 1.3, woodCrateMat, { tag: 'crate' });
      this.addSolidBox(collision, 5.4, 0.65, s * 10.8, 1.3, 1.3, 1.3, woodCrateMat, { tag: 'crate' });
      this.addSolidBox(collision, -11.5, 0.7, s * 3.8, 1.5, 1.4, 1.5, woodCrateMat, { tag: 'crate' });
      this.addSolidBox(collision, 11.5, 0.7, s * 3.8, 1.5, 1.4, 1.5, woodCrateMat, { tag: 'crate' });

      this.addSolidBox(collision, -11.45, 2.65, s * 14.75, 3.3, 0.3, 5.5, steelRampMat, {
        tag: 'catwalk_west',
      });
      this.addSolidBox(collision, 11.45, 2.65, s * 14.75, 3.3, 0.3, 5.5, steelRampMat, {
        tag: 'catwalk_east',
      });

      this.addSolidBox(collision, -9.4, 2.65, s * 11.4, 2.2, 0.3, 2.0, steelRampMat, { tag: 'bridge' });
      this.addSolidBox(collision, 9.4, 2.65, s * 11.4, 2.2, 0.3, 2.0, steelRampMat, { tag: 'bridge' });

      for (const px of [-12.9, -9.95, 9.95, 12.9]) {
        this.addSolidBox(collision, px, 1.25, s * 12.2, 0.25, 2.5, 0.25, hullMat, { tag: 'pillar' });
      }

      this.addSolidBox(collision, -9.95, 3.25, s * 15.0, 0.22, 0.9, 4.4, hazardMat, { tag: 'rail' });
      this.addSolidBox(collision, 9.95, 3.25, s * 15.0, 0.22, 0.9, 4.4, hazardMat, { tag: 'rail' });

      const rampMinZ = s > 0 ? 17.5 : -23.5;
      const rampMaxZ = s > 0 ? 23.5 : -17.5;
      const rampDir: 1 | -1 = s > 0 ? -1 : 1;

      this.addSolidRamp(
        collision,
        {
          minX: -13.1,
          maxX: -9.8,
          minZ: rampMinZ,
          maxZ: rampMaxZ,
          yStart: 0.0,
          yEnd: 2.8,
          axis: 'z',
          direction: rampDir,
          tag: 'sniper_ramp_west',
        },
        steelRampMat
      );
      this.addSolidRamp(
        collision,
        {
          minX: 9.8,
          maxX: 13.1,
          minZ: rampMinZ,
          maxZ: rampMaxZ,
          yStart: 0.0,
          yEnd: 2.8,
          axis: 'z',
          direction: rampDir,
          tag: 'sniper_ramp_east',
        },
        steelRampMat
      );

      this.addDecorBox(0, 4.4, s * 28.8, 16.0, 0.35, 5.2, hullMat, true);
      this.addPointLight(0, 3.6, s * 27.5, s > 0 ? 0x38bdf8 : 0xf97316, 4.5, 18);
    }

    // 7. Central Staggered Crossfire Containers
    this.addSolidBox(collision, -3.9, 1.3, 2.8, 2.6, 2.6, 5.8, orangeContainerMat, {
      tag: 'container_center_a',
    });
    this.addSolidBox(collision, 3.9, 1.3, -2.8, 2.6, 2.6, 5.8, greenContainerMat, {
      tag: 'container_center_b',
    });
    this.addSolidBox(collision, -3.9, 0.65, 6.4, 1.4, 1.3, 1.4, woodCrateMat, { tag: 'crate' });
    this.addSolidBox(collision, 3.9, 0.65, -6.4, 1.4, 1.3, 1.4, woodCrateMat, { tag: 'crate' });
    this.addSolidBox(collision, 0, 0.65, 0, 1.5, 1.3, 1.5, woodCrateMat, { tag: 'crate_mid' });

    // 8. Shimmering Harbor Ocean, Ship Superstructure & Crane Arches
    const oceanGeo = new THREE.PlaneGeometry(460, 460);
    this.geometries.push(oceanGeo);
    const oceanMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x0b5880,
        roughness: 0.16,
        metalness: 0.45,
      })
    );
    this.oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    this.oceanMesh.rotation.x = -Math.PI / 2;
    this.oceanMesh.position.y = -4.6;
    this.root.add(this.oceanMesh);

    this.addDecorBox(0, -2.4, 0, 36.2, 4.4, 72.0, redHullStripeMat, false);
    this.addDecorBox(0, 8.5, -36.5, 24.0, 14.0, 9.0, hullMat, true);
    this.addDecorBox(0, 16.5, -36.0, 14.0, 4.5, 5.5, deckMat, true);
    this.addDecorBox(
      0,
      16.8,
      -33.2,
      11.5,
      1.8,
      0.4,
      this.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0ea5e9,
          emissiveIntensity: 1.35,
          roughness: 0.12,
          metalness: 0.85,
        })
      ),
      false
    );
    for (const cz of [-14, 14]) {
      this.addDecorBox(-17.5, 10.0, cz, 1.1, 18.0, 1.4, hazardMat, false);
      this.addDecorBox(17.5, 10.0, cz, 1.1, 18.0, 1.4, hazardMat, false);
      this.addDecorBox(0, 18.8, cz, 36.5, 1.3, 1.6, hazardMat, false);
    }

    // 9. Spawn Points & Patrol Routes
    this.spawnPoints = [
      { position: new THREE.Vector3(0, 0.05, 27.0), yaw: 0, faction: 'defender' },
      { position: new THREE.Vector3(-4.5, 0.05, 27.5), yaw: 0, faction: 'defender' },
      { position: new THREE.Vector3(4.5, 0.05, 27.5), yaw: 0, faction: 'defender' },
      { position: new THREE.Vector3(0, 0.05, -27.0), yaw: Math.PI, faction: 'attacker' },
      { position: new THREE.Vector3(-4.5, 0.05, -27.5), yaw: Math.PI, faction: 'attacker' },
      { position: new THREE.Vector3(4.5, 0.05, -27.5), yaw: Math.PI, faction: 'attacker' },
    ];

    this.patrolRoutes = [
      [
        { x: -11.4, y: 0, z: -12 },
        { x: -11.4, y: 0, z: 0 },
        { x: -6.2, y: 0, z: 1.5 },
        { x: -11.4, y: 0, z: -6 },
      ],
      [
        { x: 11.4, y: 0, z: -12 },
        { x: 11.4, y: 0, z: 1.5 },
        { x: 6.2, y: 0, z: 4.5 },
        { x: 11.4, y: 0, z: -5 },
      ],
      [
        { x: 0, y: 0, z: -11 },
        { x: -1.8, y: 0, z: -4.2 },
        { x: 1.8, y: 0, z: 4.2 },
        { x: 0, y: 0, z: -8 },
      ],
      [
        { x: -11.4, y: 2.8, z: -16.2 },
        { x: -11.4, y: 2.8, z: -13.0 },
        { x: -7.6, y: 2.8, z: -10.2 },
        { x: -11.4, y: 2.8, z: -15.5 },
      ],
      [
        { x: 11.4, y: 2.8, z: -16.2 },
        { x: 11.4, y: 2.8, z: -13.0 },
        { x: 7.6, y: 2.8, z: -10.2 },
        { x: 11.4, y: 2.8, z: -15.5 },
      ],
      [
        { x: 0, y: -2.6, z: -10.5 },
        { x: 0, y: -2.6, z: 0 },
        { x: 0, y: -2.6, z: 10.5 },
        { x: 0, y: -2.6, z: 0 },
      ],
    ];

    this.zoneMarkers = [
      { name: '保卫者基地', x: 0, z: 27, color: '#38bdf8' },
      { name: '潜伏者基地', x: 0, z: -27, color: '#f87171' },
      { name: '地下通道', x: 0, z: 0, color: '#fbbf24' },
      { name: '西斜坡高台', x: -11.5, z: 15, color: '#94a3b8' },
      { name: '东斜坡高台', x: 11.5, z: 15, color: '#94a3b8' },
    ];
  }

  public override update(_dt: number, elapsed: number): void {
    if (this.oceanMesh) {
      this.oceanMesh.position.y = -4.6 + Math.sin(elapsed * 0.9) * 0.14;
    }
  }
}
