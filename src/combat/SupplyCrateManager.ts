import * as THREE from 'three';

export interface SupplyCrateMarker {
  x: number;
  z: number;
  name: string;
}

interface SupplyCrateInstance {
  id: number;
  active: boolean;
  spotIndex: number;
  position: THREE.Vector3;
  group: THREE.Group;
  boxMesh: THREE.Mesh;
  beaconMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
}

const BIO_SUPPLY_SPOTS: Array<{ name: string; pos: [number, number, number] }> = [
  { name: '广场中央补给', pos: [1.5, 0.25, 4.5] },
  { name: '金字塔高台补给', pos: [0, 3.6, -18.2] },
  { name: '笼子口补给', pos: [-6.0, 0.0, 6.5] },
  { name: '东高台补给', pos: [20.5, 3.0, 11.2] },
  { name: '南广场补给', pos: [-2.0, 0.0, 17.0] },
];

const MAX_ACTIVE_CRATES = 3;

/**
 * 生化模式定时弹药补给箱管理器：
 * - 爆发后定时空投蓝金发光补给箱（带光柱信标 + 旋转浮动动画 + 雷达标记）
 * - 人类玩家靠近（<= 2.2m）自动拾取：补满全武器弹夹与备弹 + 恢复防化护甲与血量
 */
export class SupplyCrateManager {
  private readonly root = new THREE.Group();
  private readonly scene: THREE.Scene;
  private readonly pool: SupplyCrateInstance[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private enabled = false;
  private spawnTimer = 18;
  private elapsed = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.root);

    const crateGeo = new THREE.BoxGeometry(0.82, 0.62, 0.82);
    const stripeGeo = new THREE.BoxGeometry(0.86, 0.14, 0.86);
    const beaconGeo = new THREE.CylinderGeometry(0.14, 0.36, 9.5, 10, 1, true);
    const ringGeo = new THREE.RingGeometry(0.55, 0.78, 20);
    ringGeo.rotateX(-Math.PI / 2);
    this.geometries.push(crateGeo, stripeGeo, beaconGeo, ringGeo);

    const crateMat = new THREE.MeshStandardMaterial({
      color: 0x0c4a6e,
      roughness: 0.35,
      metalness: 0.65,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.9,
      roughness: 0.25,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.materials.push(crateMat, stripeMat, beaconMat, ringMat);

    for (let i = 0; i < MAX_ACTIVE_CRATES; i++) {
      const group = new THREE.Group();
      const boxMesh = new THREE.Mesh(crateGeo, crateMat);
      boxMesh.position.y = 0.52;
      boxMesh.castShadow = true;

      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      boxMesh.add(stripe);

      const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
      beaconMesh.position.y = 4.9;

      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.06;

      group.add(boxMesh, beaconMesh, ringMesh);
      group.visible = false;
      this.root.add(group);

      this.pool.push({
        id: i,
        active: false,
        spotIndex: -1,
        position: new THREE.Vector3(),
        group,
        boxMesh,
        beaconMesh,
        ringMesh,
      });
    }
  }

  public configure(enabled: boolean): void {
    this.enabled = enabled;
    this.clear();
    this.spawnTimer = 16; // First supply drops right after scatter/early outbreak
  }

  public clear(): void {
    for (const item of this.pool) {
      item.active = false;
      item.spotIndex = -1;
      item.group.visible = false;
    }
  }

  public getActiveMarkers(): SupplyCrateMarker[] {
    const markers: SupplyCrateMarker[] = [];
    for (const item of this.pool) {
      if (!item.active) continue;
      markers.push({
        x: item.position.x,
        z: item.position.z,
        name: BIO_SUPPLY_SPOTS[item.spotIndex]?.name ?? '补给箱',
      });
    }
    return markers;
  }

  public update(params: {
    dt: number;
    allowSpawn: boolean;
    playerPos: THREE.Vector3;
    canPlayerPickup: boolean;
    onSpawned: (spotName: string) => void;
    onPickedUp: (spotName: string) => void;
  }): void {
    if (!this.enabled) return;
    this.elapsed += params.dt;

    // Periodic drop timer
    if (params.allowSpawn) {
      this.spawnTimer -= params.dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = 22;
        const spotName = this.spawnOneCrate();
        if (spotName) {
          params.onSpawned(spotName);
        }
      }
    }

    // Animate & check player pickup
    for (const item of this.pool) {
      if (!item.active) continue;
      item.boxMesh.rotation.y += params.dt * 1.4;
      item.boxMesh.position.y = 0.52 + Math.sin(this.elapsed * 3.0 + item.id) * 0.1;
      const ringScale = 0.92 + Math.sin(this.elapsed * 4.2 + item.id) * 0.12;
      item.ringMesh.scale.set(ringScale, ringScale, 1);

      if (params.canPlayerPickup) {
        const dx = params.playerPos.x - item.position.x;
        const dz = params.playerPos.z - item.position.z;
        const dy = Math.abs(params.playerPos.y - item.position.y);
        if (Math.hypot(dx, dz) <= 2.15 && dy <= 1.8) {
          const spotName = BIO_SUPPLY_SPOTS[item.spotIndex]?.name ?? '弹药补给箱';
          item.active = false;
          item.spotIndex = -1;
          item.group.visible = false;
          params.onPickedUp(spotName);
        }
      }
    }
  }

  public spawnOneCrate(): string | null {
    const slot = this.pool.find((c) => !c.active);
    if (!slot) return null;

    const occupied = new Set(this.pool.filter((c) => c.active).map((c) => c.spotIndex));
    const freeIndices = BIO_SUPPLY_SPOTS.map((_, idx) => idx).filter((idx) => !occupied.has(idx));
    if (freeIndices.length === 0) return null;

    const chosenIdx = freeIndices[Math.floor(Math.random() * freeIndices.length)];
    const spot = BIO_SUPPLY_SPOTS[chosenIdx];

    slot.active = true;
    slot.spotIndex = chosenIdx;
    slot.position.set(spot.pos[0], spot.pos[1], spot.pos[2]);
    slot.group.position.copy(slot.position);
    slot.group.visible = true;
    return spot.name;
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.root);
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
