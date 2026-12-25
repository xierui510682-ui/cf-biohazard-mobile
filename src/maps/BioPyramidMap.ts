import * as THREE from 'three';
import { MapBase } from './MapBase';
import type { Engine } from '@/core/Engine';
import type { CollisionWorld } from '@/physics/CollisionWorld';

/**
 * 生化模式经典地图：生化金字塔风格（Bio Pyramid）
 * 阶段二高画质升级：
 * - 压抑恐怖光影氛围：暗沉夜幕血月天空穹顶 + 暗绿/暗红指数距离雾（FogExp2） + 摇曳火把与毒绿笼子冷光强对比
 * - 全套程序化 PBR 材质：古砂岩凿刻法线/粗糙度贴图、自发光生化密封箱、高金属度铁笼栏杆
 */
export class BioPyramidMap extends MapBase {
  public readonly id = 'bio_pyramid';
  public readonly name = '生化金字塔 · BIO PYRAMID';
  public readonly boundsRadius = 28;

  private pulsingLights: Array<{ light: THREE.PointLight; base: number; phase: number; speed: number }> = [];

  protected onBuild(engine: Engine, collision: CollisionWorld): void {
    this.pulsingLights = [];

    // 1. Dark Dusk / Haunted Night Atmosphere + FogExp2 (偏暗黄昏夜色 + 暗红/暗绿压抑雾效)
    const moonDir = new THREE.Vector3(-28, 22, -22).normalize();
    engine.scene.background = new THREE.Color(0x130e14);
    engine.setExp2Fog(0x1b1418, 0.0265);

    this.addSkyDome({
      topColor: 0x090812,
      horizonColor: 0x2c1419,
      bottomColor: 0x0a130f,
      sunColor: 0xe14b3c,
      sunDirection: moonDir,
      sunSize: 160,
      hazeColor: 0x16291c,
      hazeStrength: 0.45,
    });

    engine.applyProceduralEnvironment({
      skyTop: 0x140f1f,
      skyHorizon: 0x3b181d,
      groundColor: 0x0f1f17,
      sunColor: 0xf97316,
      sunDirection: moonDir,
      envIntensity: 0.46,
      exposureMultiplier: 0.94,
      bloomMultiplier: 1.25,
    });

    // Low eerie dusk hemisphere light (crimson dusk sky / dark bio-tinted ground)
    const hemi = new THREE.HemisphereLight(0x88424d, 0x0e2219, 0.48);
    this.root.add(hemi);

    // Low-angle ominous dusk directional rim light with crisp soft shadows
    const duskSun = new THREE.DirectionalLight(0xe5815a, 1.25);
    duskSun.position.set(-28, 28, 18);
    duskSun.shadow.camera.left = -34;
    duskSun.shadow.camera.right = 34;
    duskSun.shadow.camera.top = 34;
    duskSun.shadow.camera.bottom = -34;
    duskSun.shadow.camera.near = 4;
    duskSun.shadow.camera.far = 115;
    duskSun.shadow.bias = -0.0005;
    duskSun.shadow.normalBias = 0.035;
    this.root.add(duskSun);
    engine.registerSunLight(duskSun);

    // Subtle eerie toxic-green moonlight fill from west cage direction
    const bioRim = new THREE.DirectionalLight(0x22c55e, 0.24);
    bioRim.position.set(-30, 14, 10);
    this.root.add(bioRim);

    // 2. Full Procedural PBR Materials for Sandstone, Bio Crates & Steel Cage
    const floorPbr = this.textures.createSandstonePBR(12, 12, '#a87d4c', 3.0);
    const floorSandMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: floorPbr.map,
        normalMap: floorPbr.normalMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: floorPbr.roughnessMap,
        roughness: 0.95,
        metalness: 0.06,
      })
    );

    const wallPbr = this.textures.createSandstonePBR(4, 3, '#b88b55', 3.3);
    const wallSandMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: wallPbr.map,
        normalMap: wallPbr.normalMap,
        normalScale: new THREE.Vector2(1.35, 1.35),
        roughnessMap: wallPbr.roughnessMap,
        roughness: 0.92,
        metalness: 0.08,
      })
    );

    const darkStonePbr = this.textures.createSandstonePBR(2, 2, '#6d5034', 3.4);
    const darkStoneMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: darkStonePbr.map,
        normalMap: darkStonePbr.normalMap,
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughnessMap: darkStonePbr.roughnessMap,
        roughness: 0.92,
        metalness: 0.1,
      })
    );

    const rampPbr = this.textures.createSandstonePBR(2, 4, '#9a7144', 3.0);
    const rampStoneMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: rampPbr.map,
        normalMap: rampPbr.normalMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: rampPbr.roughnessMap,
        roughness: 0.9,
        metalness: 0.1,
      })
    );

    const bioPbr = this.textures.createBioCratePBR();
    const bioCrateMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: bioPbr.map,
        normalMap: bioPbr.normalMap,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: bioPbr.roughnessMap,
        metalnessMap: bioPbr.metalnessMap,
        emissive: new THREE.Color(0x22c55e),
        emissiveMap: bioPbr.emissiveMap,
        emissiveIntensity: 1.45,
        roughness: 0.65,
        metalness: 0.72,
      })
    );

    const cageBarsMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: this.textures.createCageBarsTexture(3, 2),
        transparent: true,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.36,
        metalness: 0.85,
      })
    );
    const cageFrameMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.38,
        metalness: 0.84,
      })
    );
    const bioGlowMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x4ade80,
        emissive: 0x22c55e,
        emissiveIntensity: 2.5,
      })
    );
    const torchGlowMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xff6b1a,
        emissiveIntensity: 2.8,
      })
    );
    const hazardMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: this.textures.createHazardStripeTexture(3, 1),
        roughness: 0.62,
        metalness: 0.28,
      })
    );

    // 3. Main Open Plaza Floor (Y = 0) & Perimeter Ancient Temple Walls
    this.addSolidBox(collision, 0, -0.5, 0, 54, 1.0, 54, floorSandMat, {
      castShadow: false,
      tag: 'plaza_floor',
    });

    this.addSolidBox(collision, -26.6, 4.2, 0, 1.2, 8.8, 54.4, wallSandMat, { tag: 'temple_wall_w' });
    this.addSolidBox(collision, 26.6, 4.2, 0, 1.2, 8.8, 54.4, wallSandMat, { tag: 'temple_wall_e' });
    this.addSolidBox(collision, 0, 4.2, -26.6, 54.4, 8.8, 1.2, wallSandMat, { tag: 'temple_wall_n' });
    this.addSolidBox(collision, 0, 4.2, 26.6, 54.4, 8.8, 1.2, wallSandMat, { tag: 'temple_wall_s' });

    // 4. Main Stepped Pyramid High-Ground Defense Platform (Y = 3.6m)
    this.addSolidBox(collision, 0, 1.8, -17.5, 12.0, 3.6, 8.0, wallSandMat, { tag: 'high_platform_main' });
    this.addSolidBox(collision, -7.6, 1.8, -15.5, 3.2, 3.6, 4.0, darkStoneMat, { tag: 'high_platform_w' });
    this.addSolidBox(collision, 7.6, 1.8, -15.5, 3.2, 3.6, 4.0, darkStoneMat, { tag: 'high_platform_e' });
    this.addSolidBox(collision, 0, 3.2, -23.5, 16.0, 6.4, 4.0, darkStoneMat, { tag: 'pyramid_backdrop' });
    this.addDecorBox(0, 7.6, -24.2, 11.0, 3.0, 3.2, wallSandMat, true);
    this.addDecorBox(0, 10.2, -24.6, 6.0, 2.6, 2.6, darkStoneMat, true);

    this.addSolidBox(collision, -3.5, 4.08, -13.8, 2.2, 0.96, 0.6, darkStoneMat, { tag: 'parapet' });
    this.addSolidBox(collision, 3.5, 4.08, -13.8, 2.2, 0.96, 0.6, darkStoneMat, { tag: 'parapet' });

    this.addSolidRamp(
      collision,
      {
        minX: -9.2,
        maxX: -6.0,
        minZ: -13.5,
        maxZ: -4.5,
        yStart: 0.0,
        yEnd: 3.6,
        axis: 'z',
        direction: -1,
        tag: 'pyramid_ramp_west',
      },
      rampStoneMat
    );
    this.addSolidRamp(
      collision,
      {
        minX: 6.0,
        maxX: 9.2,
        minZ: -13.5,
        maxZ: -4.5,
        yStart: 0.0,
        yEnd: 3.6,
        axis: 'z',
        direction: -1,
        tag: 'pyramid_ramp_east',
      },
      rampStoneMat
    );

    // 5. Narrow-Corridor "Cage" Stronghold (西侧窄道“笼子”)
    this.addSolidBox(collision, -20.5, 3.35, 6.5, 8.2, 0.3, 9.2, cageFrameMat, { tag: 'cage_roof' });
    this.addSolidBox(collision, -24.5, 1.6, 6.5, 0.28, 3.2, 9.0, cageBarsMat, { tag: 'cage_wall_w' });
    this.addSolidBox(collision, -20.5, 1.6, 11.0, 8.2, 3.2, 0.28, cageBarsMat, { tag: 'cage_wall_s' });

    this.addSolidBox(collision, -22.95, 1.6, 2.0, 3.1, 3.2, 0.28, cageBarsMat, { tag: 'cage_wall_nw' });
    this.addSolidBox(collision, -18.05, 1.6, 2.0, 3.1, 3.2, 0.28, cageBarsMat, { tag: 'cage_wall_ne' });
    this.addSolidBox(collision, -20.5, 2.31, 2.0, 1.8, 1.78, 0.36, hazardMat, { tag: 'cage_crouch_lintel' });

    this.addSolidBox(collision, -16.5, 1.6, 3.8, 0.28, 3.2, 3.6, cageBarsMat, { tag: 'cage_wall_en' });
    this.addSolidBox(collision, -16.5, 1.6, 9.2, 0.28, 3.2, 3.6, cageBarsMat, { tag: 'cage_wall_es' });
    this.addSolidBox(collision, -16.5, 2.69, 6.5, 0.34, 1.02, 1.8, cageFrameMat, { tag: 'cage_header' });

    this.addSolidBox(collision, -12.5, 1.15, 5.42, 8.0, 2.3, 0.32, cageBarsMat, { tag: 'cage_tube_n' });
    this.addSolidBox(collision, -12.5, 1.15, 7.58, 8.0, 2.3, 0.32, cageBarsMat, { tag: 'cage_tube_s' });
    this.addSolidBox(collision, -12.5, 2.32, 6.5, 8.2, 0.28, 2.5, cageFrameMat, { tag: 'cage_tube_roof' });

    this.addDecorBox(-8.5, 1.2, 5.35, 0.26, 2.4, 0.26, bioGlowMat, false);
    this.addDecorBox(-8.5, 1.2, 7.65, 0.26, 2.4, 0.26, bioGlowMat, false);
    this.addDecorBox(-8.5, 2.46, 6.5, 0.3, 0.26, 2.6, bioGlowMat, false);

    const cageLight = this.addPointLight(-20.5, 2.6, 6.5, 0x22c55e, 9.0, 19);
    this.pulsingLights.push({ light: cageLight, base: 9.0, phase: 0, speed: 3.1 });
    const tubeLight = this.addPointLight(-10.5, 2.0, 6.5, 0x4ade80, 6.5, 14);
    this.pulsingLights.push({ light: tubeLight, base: 6.5, phase: 1.5, speed: 3.5 });

    this.addSolidBox(collision, -14.8, 0.58, 9.2, 1.6, 1.16, 1.6, bioCrateMat, { tag: 'bio_crate' });
    this.addSolidBox(collision, -14.8, 1.16, 11.1, 1.6, 2.32, 1.6, bioCrateMat, { tag: 'bio_crate' });

    // 6. Secondary East Watchtower High Platform & Narrow Bridge
    this.addSolidBox(collision, 20.0, 1.5, 10.75, 9.0, 3.0, 9.5, wallSandMat, { tag: 'east_platform' });
    this.addSolidRamp(
      collision,
      {
        minX: 16.5,
        maxX: 19.8,
        minZ: 15.5,
        maxZ: 23.0,
        yStart: 0.0,
        yEnd: 3.0,
        axis: 'z',
        direction: -1,
        tag: 'east_platform_ramp',
      },
      rampStoneMat
    );
    this.addSolidBox(collision, 16.5, 2.84, 1.5, 1.6, 0.32, 9.0, darkStoneMat, { tag: 'narrow_bridge' });
    this.addSolidBox(collision, 16.5, 1.5, -4.8, 3.6, 3.0, 3.6, darkStoneMat, { tag: 'east_pillar_top' });
    this.addSolidBox(collision, 13.7, 0.55, -4.8, 1.5, 1.1, 1.5, bioCrateMat, { tag: 'bio_crate' });
    this.addSolidBox(collision, 13.7, 1.05, -2.9, 1.5, 2.1, 1.5, bioCrateMat, { tag: 'bio_crate' });

    // 7. Open Central Plaza Landmarks & Kiting Cover
    this.addSolidBox(collision, 1.5, 0.12, 4.5, 7.0, 0.24, 7.0, darkStoneMat, {
      castShadow: false,
      tag: 'plaza_altar',
    });
    for (const [px, pz] of [
      [-4.0, 14.5],
      [8.0, 14.5],
      [-15.5, -15.5],
      [17.5, -16.5],
    ]) {
      this.addSolidBox(collision, px, 2.8, pz, 2.2, 5.6, 2.2, wallSandMat, { tag: 'obelisk' });
      this.addDecorBox(px, 5.85, pz, 2.5, 0.5, 2.5, darkStoneMat, true);
    }

    this.addSolidBox(collision, 2.5, 0.65, 11.2, 1.4, 1.3, 1.4, bioCrateMat, { tag: 'bio_crate' });
    this.addSolidBox(collision, 4.1, 1.1, 11.2, 1.4, 2.2, 1.4, bioCrateMat, { tag: 'bio_crate' });
    this.addSolidBox(collision, -2.5, 0.65, -0.5, 1.4, 1.3, 1.4, bioCrateMat, { tag: 'bio_crate' });
    this.addSolidBox(collision, 8.8, 0.65, 2.8, 1.4, 1.3, 1.4, bioCrateMat, { tag: 'bio_crate' });

    // 8. Flickering Horror Torches & Eerie Crimson Plaza Glow
    const torchPositions: Array<[number, number, number]> = [
      [-6.0, 4.6, -13.6],
      [6.0, 4.6, -13.6],
      [16.0, 4.0, 6.2],
      [-4.0, 3.8, 13.2],
      [8.0, 3.8, 13.2],
    ];
    torchPositions.forEach(([tx, ty, tz], idx) => {
      this.addDecorBox(tx, ty - 0.35, tz, 0.35, 0.7, 0.35, darkStoneMat, false);
      this.addDecorBox(tx, ty + 0.15, tz, 0.42, 0.42, 0.42, torchGlowMat, false);
      const l = this.addPointLight(tx, ty + 0.55, tz, 0xff6e24, 8.2, 22);
      this.pulsingLights.push({ light: l, base: 8.2, phase: idx * 1.35, speed: 6.8 });
    });

    // Distant colossal dark desert pyramids silhouetted against blood-crimson dusk
    const pyramidGeo = new THREE.ConeGeometry(28, 36, 4);
    this.geometries.push(pyramidGeo);
    const distantMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0x3b2620, roughness: 0.96, metalness: 0.02 })
    );
    const bigPyramid = new THREE.Mesh(pyramidGeo, distantMat);
    bigPyramid.position.set(-48, 17, -62);
    bigPyramid.rotation.y = Math.PI / 4;
    this.root.add(bigPyramid);

    const bigPyramid2 = new THREE.Mesh(pyramidGeo, distantMat);
    bigPyramid2.scale.set(0.75, 0.75, 0.75);
    bigPyramid2.position.set(56, 13, -55);
    bigPyramid2.rotation.y = Math.PI / 4;
    this.root.add(bigPyramid2);

    // 9. Spawn Points & Patrol Routes
    this.spawnPoints = [
      { position: new THREE.Vector3(1.5, 0.3, 18.5), yaw: 0, faction: 'human' },
      { position: new THREE.Vector3(0, 3.65, -16.8), yaw: Math.PI, faction: 'human' },
      { position: new THREE.Vector3(-20.5, 0.05, 6.5), yaw: -Math.PI / 2, faction: 'human' },
      { position: new THREE.Vector3(20.0, 3.05, 10.5), yaw: Math.PI / 2, faction: 'human' },
    ];

    this.patrolRoutes = [
      [
        { x: -3.5, y: 0, z: 3.0 },
        { x: 6.5, y: 0, z: 3.0 },
        { x: 6.5, y: 0, z: 9.0 },
        { x: -3.5, y: 0, z: 9.0 },
      ],
      [
        { x: -6.2, y: 0, z: 6.5 },
        { x: -10.5, y: 0, z: 6.5 },
        { x: -14.8, y: 0, z: 6.5 },
        { x: -6.2, y: 0, z: 6.5 },
      ],
      [
        { x: -7.6, y: 0, z: -2.0 },
        { x: -7.6, y: 3.6, z: -15.0 },
        { x: 0, y: 3.6, z: -15.5 },
        { x: 7.6, y: 3.6, z: -15.0 },
        { x: 7.6, y: 0, z: -2.0 },
      ],
      [
        { x: 18.0, y: 0, z: 24.0 },
        { x: 18.0, y: 3.0, z: 12.0 },
        { x: 22.0, y: 3.0, z: 8.5 },
        { x: 18.0, y: 0, z: 23.5 },
      ],
      [
        { x: -13.0, y: 0, z: -3.0 },
        { x: -19.0, y: 0, z: -8.0 },
        { x: -19.0, y: 0, z: -1.0 },
        { x: -12.0, y: 0, z: 2.0 },
      ],
      [
        { x: 0, y: 0, z: -8.5 },
        { x: 11.0, y: 0, z: -9.5 },
        { x: 11.0, y: 0, z: 0.5 },
        { x: 0, y: 0, z: -4.0 },
      ],
    ];

    this.zoneMarkers = [
      { name: '金字塔高台', x: 0, z: -16.5, color: '#fbbf24' },
      { name: '窄道笼子', x: -20.5, z: 6.5, color: '#4ade80' },
      { name: '东瞭望高台', x: 20.0, z: 10.5, color: '#f97316' },
      { name: '开阔广场', x: 1.5, z: 4.5, color: '#e2e8f0' },
    ];
  }

  public override update(_dt: number, elapsed: number): void {
    for (const item of this.pulsingLights) {
      const flicker =
        Math.sin(elapsed * item.speed + item.phase) * 0.8 +
        Math.sin(elapsed * (item.speed * 2.3) + item.phase * 1.7) * 0.45;
      item.light.intensity = Math.max(1.5, item.base + flicker);
    }
  }
}
