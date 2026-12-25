import * as THREE from 'three';
import type { RaycastHit } from '@/types/game';

export interface BoxCollider {
  min: THREE.Vector3;
  max: THREE.Vector3;
  tag?: string;
}

export interface RampCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yStart: number;
  yEnd: number;
  axis: 'x' | 'z';
  direction: 1 | -1; // 1: rises from min->max, -1: rises from max->min
  tag?: string;
}

interface Triangle {
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  normal: THREE.Vector3;
  tag?: string;
}

export interface SweepMoveResult {
  position: THREE.Vector3;
  grounded: boolean;
  hitCeiling: boolean;
  collidedHorizontal: boolean;
}

const EPS = 1e-4;

/**
 * 严密 3D 物理碰撞世界：
 * - 支持静态 AABB（墙壁、集装箱、甲板、地道顶棚、笼子栏杆墙）
 * - 支持平滑斜坡 RampCollider（精准高度插值 + 下坡防弹跳 + 侧面/高背阻挡）
 * - 支持台阶自动跨步（step-up）与下蹲头顶净空检测（防止地道/笼子内站起穿模）
 * - 支持高精度射线检测（供武器命中判定、穿墙阻挡、辅助瞄准与自动开火视野验证）
 */
export class CollisionWorld {
  private boxes: BoxCollider[] = [];
  private ramps: RampCollider[] = [];
  private rampTriangles: Triangle[] = [];

  public clear(): void {
    this.boxes = [];
    this.ramps = [];
    this.rampTriangles = [];
  }

  public addBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    tag?: string
  ): BoxCollider {
    const collider: BoxCollider = {
      min: new THREE.Vector3(Math.min(minX, maxX), Math.min(minY, maxY), Math.min(minZ, maxZ)),
      max: new THREE.Vector3(Math.max(minX, maxX), Math.max(minY, maxY), Math.max(minZ, maxZ)),
      tag,
    };
    this.boxes.push(collider);
    return collider;
  }

  public addBoxFromCenter(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    tag?: string
  ): BoxCollider {
    return this.addBox(
      cx - sx * 0.5,
      cy - sy * 0.5,
      cz - sz * 0.5,
      cx + sx * 0.5,
      cy + sy * 0.5,
      cz + sz * 0.5,
      tag
    );
  }

  public addRamp(ramp: RampCollider): RampCollider {
    const normalized: RampCollider = {
      ...ramp,
      minX: Math.min(ramp.minX, ramp.maxX),
      maxX: Math.max(ramp.minX, ramp.maxX),
      minZ: Math.min(ramp.minZ, ramp.maxZ),
      maxZ: Math.max(ramp.minZ, ramp.maxZ),
    };
    this.ramps.push(normalized);
    this.buildRampTriangles(normalized);
    return normalized;
  }

  public getBoxes(): readonly BoxCollider[] {
    return this.boxes;
  }

  public getRamps(): readonly RampCollider[] {
    return this.ramps;
  }

  private buildRampTriangles(r: RampCollider): void {
    const yBase = Math.min(r.yStart, r.yEnd);
    const y00 = this.getRampSurfaceY(r, r.minX, r.minZ);
    const y10 = this.getRampSurfaceY(r, r.maxX, r.minZ);
    const y11 = this.getRampSurfaceY(r, r.maxX, r.maxZ);
    const y01 = this.getRampSurfaceY(r, r.minX, r.maxZ);

    const t00 = new THREE.Vector3(r.minX, y00, r.minZ);
    const t10 = new THREE.Vector3(r.maxX, y10, r.minZ);
    const t11 = new THREE.Vector3(r.maxX, y11, r.maxZ);
    const t01 = new THREE.Vector3(r.minX, y01, r.maxZ);

    const b00 = new THREE.Vector3(r.minX, yBase, r.minZ);
    const b10 = new THREE.Vector3(r.maxX, yBase, r.minZ);
    const b11 = new THREE.Vector3(r.maxX, yBase, r.maxZ);
    const b01 = new THREE.Vector3(r.minX, yBase, r.maxZ);

    // Top sloped surface (2 triangles)
    this.pushTri(t00, t01, t11, r.tag);
    this.pushTri(t00, t11, t10, r.tag);
    // Sides & back
    this.pushTri(b00, b10, t10, r.tag);
    this.pushTri(b00, t10, t00, r.tag);
    this.pushTri(b10, b11, t11, r.tag);
    this.pushTri(b10, t11, t10, r.tag);
    this.pushTri(b11, b01, t01, r.tag);
    this.pushTri(b11, t01, t11, r.tag);
    this.pushTri(b01, b00, t00, r.tag);
    this.pushTri(b01, t00, t01, r.tag);
  }

  private pushTri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tag?: string): void {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const normal = new THREE.Vector3().crossVectors(ab, ac);
    if (normal.lengthSq() < 1e-8) return;
    normal.normalize();
    this.rampTriangles.push({ a, b, c, normal, tag });
  }

  public getRampSurfaceY(ramp: RampCollider, x: number, z: number): number {
    let t: number;
    if (ramp.axis === 'z') {
      const span = Math.max(EPS, ramp.maxZ - ramp.minZ);
      t = (z - ramp.minZ) / span;
    } else {
      const span = Math.max(EPS, ramp.maxX - ramp.minX);
      t = (x - ramp.minX) / span;
    }
    t = Math.max(0, Math.min(1, t));
    if (ramp.direction === -1) t = 1 - t;
    return ramp.yStart + (ramp.yEnd - ramp.yStart) * t;
  }

  /**
   * 检测角色在给定位置是否有足够净空（用于下蹲起身防卡头）
   */
  public hasHeadroom(feetPos: THREE.Vector3, radius: number, targetHeight: number): boolean {
    const minX = feetPos.x - radius + 0.02;
    const maxX = feetPos.x + radius - 0.02;
    const minZ = feetPos.z - radius + 0.02;
    const maxZ = feetPos.z + radius - 0.02;
    const minY = feetPos.y + 0.05;
    const maxY = feetPos.y + targetHeight;

    for (const b of this.boxes) {
      if (
        maxX > b.min.x &&
        minX < b.max.x &&
        maxZ > b.min.z &&
        minZ < b.max.z &&
        maxY > b.min.y &&
        minY < b.max.y
      ) {
        return false;
      }
    }
    return true;
  }

  /**
   * 角色移动碰撞解算：子步进防止高速穿墙 + 水平贴墙滑行 + 斜坡平滑升降 + 顶棚防穿透
   */
  public movePlayer(
    currentFeet: THREE.Vector3,
    deltaX: number,
    deltaY: number,
    deltaZ: number,
    radius: number,
    height: number,
    wasGrounded: boolean,
    jumping: boolean
  ): SweepMoveResult {
    const pos = currentFeet.clone();
    const stepUpMax = 0.45;
    const rampStepTolerance = 0.56;
    const downhillSnapMax = 0.48;

    let collidedHorizontal = false;
    let hitCeiling = false;
    let grounded = false;

    // 1. Substep horizontal motion for airtight tunnel/cage collision
    const horizDist = Math.hypot(deltaX, deltaZ);
    const steps = Math.max(1, Math.ceil(horizDist / 0.14));
    const sx = deltaX / steps;
    const sz = deltaZ / steps;

    for (let i = 0; i < steps; i++) {
      // Move X
      pos.x += sx;
      if (this.resolveHorizontalAxis(pos, radius, height, 'x', stepUpMax, rampStepTolerance)) {
        collidedHorizontal = true;
      }
      // Move Z
      pos.z += sz;
      if (this.resolveHorizontalAxis(pos, radius, height, 'z', stepUpMax, rampStepTolerance)) {
        collidedHorizontal = true;
      }

      // Climb ramp smoothly during horizontal substeps if currently supported
      const rampY = this.sampleWalkableRampY(pos.x, pos.z, pos.y, radius, rampStepTolerance);
      if (rampY !== null && rampY > pos.y && rampY - pos.y <= rampStepTolerance) {
        if (this.hasHeadroom(new THREE.Vector3(pos.x, rampY, pos.z), radius, height)) {
          pos.y = rampY;
          grounded = true;
        }
      }
    }

    // 2. Vertical motion
    const prevY = pos.y;
    pos.y += deltaY;

    // Resolve boxes vertically
    const minX = pos.x - radius + 0.015;
    const maxX = pos.x + radius - 0.015;
    const minZ = pos.z - radius + 0.015;
    const maxZ = pos.z + radius - 0.015;

    for (const b of this.boxes) {
      if (maxX <= b.min.x || minX >= b.max.x || maxZ <= b.min.z || minZ >= b.max.z) {
        continue;
      }
      if (deltaY <= 0) {
        // Falling or walking on flat ground
        if (prevY >= b.max.y - 0.08 && pos.y <= b.max.y) {
          pos.y = b.max.y;
          grounded = true;
        } else if (pos.y < b.max.y && pos.y + height > b.min.y && prevY + height <= b.min.y + 0.05) {
          // Safety if ceiling pressed
          pos.y = b.min.y - height;
          hitCeiling = true;
        }
      } else {
        // Jumping upward -> check ceiling
        if (prevY + height <= b.min.y + 0.08 && pos.y + height >= b.min.y) {
          pos.y = b.min.y - height;
          hitCeiling = true;
        }
      }
    }

    // Resolve ramp vertical support (both climbing & landing & smooth downhill glue)
    const supportRampY = this.sampleWalkableRampY(pos.x, pos.z, prevY, radius, rampStepTolerance);
    if (supportRampY !== null && deltaY <= 0.05) {
      if (pos.y <= supportRampY + 0.02 && prevY >= supportRampY - rampStepTolerance) {
        if (this.hasHeadroom(new THREE.Vector3(pos.x, supportRampY, pos.z), radius, height)) {
          pos.y = supportRampY;
          grounded = true;
        }
      } else if (wasGrounded && !jumping && pos.y > supportRampY && pos.y - supportRampY <= downhillSnapMax) {
        pos.y = supportRampY;
        grounded = true;
      }
    }

    // Also snap to flat step down if walking off small ledge while grounded
    if (!grounded && wasGrounded && !jumping && deltaY <= 0) {
      let bestFloor = -Infinity;
      for (const b of this.boxes) {
        if (maxX <= b.min.x || minX >= b.max.x || maxZ <= b.min.z || minZ >= b.max.z) continue;
        if (b.max.y <= prevY + 0.05 && prevY - b.max.y <= 0.24) {
          bestFloor = Math.max(bestFloor, b.max.y);
        }
      }
      if (bestFloor > -Infinity && pos.y >= bestFloor) {
        pos.y = bestFloor;
        grounded = true;
      }
    }

    // Final safety depenetration against boxes (prevents corner snagging)
    for (const b of this.boxes) {
      if (
        pos.x + radius > b.min.x &&
        pos.x - radius < b.max.x &&
        pos.z + radius > b.min.z &&
        pos.z - radius < b.max.z &&
        pos.y + height > b.min.y + 0.02 &&
        pos.y < b.max.y - 0.02
      ) {
        const penLeft = pos.x + radius - b.min.x;
        const penRight = b.max.x - (pos.x - radius);
        const penFront = pos.z + radius - b.min.z;
        const penBack = b.max.z - (pos.z - radius);
        const minPen = Math.min(penLeft, penRight, penFront, penBack);
        if (minPen < 0.35) {
          if (minPen === penLeft) pos.x -= penLeft + EPS;
          else if (minPen === penRight) pos.x += penRight + EPS;
          else if (minPen === penFront) pos.z -= penFront + EPS;
          else pos.z += penBack + EPS;
          collidedHorizontal = true;
        }
      }
    }

    return { position: pos, grounded, hitCeiling, collidedHorizontal };
  }

  private resolveHorizontalAxis(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    axis: 'x' | 'z',
    stepUpMax: number,
    rampStepTolerance: number
  ): boolean {
    let hit = false;

    // 1. Static boxes
    for (const b of this.boxes) {
      if (pos.y + height <= b.min.y + 0.03 || pos.y >= b.max.y - 0.03) continue;
      if (
        pos.x + radius > b.min.x &&
        pos.x - radius < b.max.x &&
        pos.z + radius > b.min.z &&
        pos.z - radius < b.max.z
      ) {
        // Attempt smooth step-up for low ledges/stairs
        const stepDiff = b.max.y - pos.y;
        if (stepDiff > 0 && stepDiff <= stepUpMax) {
          const raisedPos = new THREE.Vector3(pos.x, b.max.y + 0.002, pos.z);
          if (this.hasHeadroom(raisedPos, radius, height)) {
            pos.y = b.max.y + 0.002;
            continue;
          }
        }

        hit = true;
        if (axis === 'x') {
          const overlapLeft = pos.x + radius - b.min.x;
          const overlapRight = b.max.x - (pos.x - radius);
          if (overlapLeft < overlapRight) pos.x = b.min.x - radius - EPS;
          else pos.x = b.max.x + radius + EPS;
        } else {
          const overlapFront = pos.z + radius - b.min.z;
          const overlapBack = b.max.z - (pos.z - radius);
          if (overlapFront < overlapBack) pos.z = b.min.z - radius - EPS;
          else pos.z = b.max.z + radius + EPS;
        }
      }
    }

    // 2. Ramp non-walkable sides / high back wall
    for (const r of this.ramps) {
      const yBase = Math.min(r.yStart, r.yEnd);
      const yTop = Math.max(r.yStart, r.yEnd);
      if (pos.y + height <= yBase + 0.02 || pos.y >= yTop - 0.02) continue;
      if (
        pos.x + radius > r.minX &&
        pos.x - radius < r.maxX &&
        pos.z + radius > r.minZ &&
        pos.z - radius < r.maxZ
      ) {
        const cx = Math.max(r.minX, Math.min(r.maxX, pos.x));
        const cz = Math.max(r.minZ, Math.min(r.maxZ, pos.z));
        const surfY = this.getRampSurfaceY(r, cx, cz);

        // If player feet are far below the ramp surface at this contact point, block horizontally!
        if (pos.y + rampStepTolerance < surfY) {
          hit = true;
          if (axis === 'x') {
            const overlapLeft = pos.x + radius - r.minX;
            const overlapRight = r.maxX - (pos.x - radius);
            if (overlapLeft < overlapRight) pos.x = r.minX - radius - EPS;
            else pos.x = r.maxX + radius + EPS;
          } else {
            const overlapFront = pos.z + radius - r.minZ;
            const overlapBack = r.maxZ - (pos.z - radius);
            if (overlapFront < overlapBack) pos.z = r.minZ - radius - EPS;
            else pos.z = r.maxZ + radius + EPS;
          }
        }
      }
    }

    return hit;
  }

  private sampleWalkableRampY(
    px: number,
    pz: number,
    feetY: number,
    radius: number,
    tolerance: number
  ): number | null {
    let bestY: number | null = null;
    for (const r of this.ramps) {
      if (
        px + radius * 0.7 < r.minX ||
        px - radius * 0.7 > r.maxX ||
        pz + radius * 0.7 < r.minZ ||
        pz - radius * 0.7 > r.maxZ
      ) {
        continue;
      }
      const cx = Math.max(r.minX, Math.min(r.maxX, px));
      const cz = Math.max(r.minZ, Math.min(r.maxZ, pz));
      const surfY = this.getRampSurfaceY(r, cx, cz);
      if (feetY + tolerance >= surfY) {
        if (bestY === null || surfY > bestY) {
          bestY = surfY;
        }
      }
    }
    return bestY;
  }

  /**
   * 精确射线检测（同时检测所有 AABB 墙体与斜坡三角面）
   */
  public raycast(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance = 200): RaycastHit | null {
    const dir = direction.clone().normalize();
    let bestDist = maxDistance;
    let bestNormal: THREE.Vector3 | null = null;
    let bestTag: string | undefined;

    for (const box of this.boxes) {
      const hit = this.intersectRayBox(origin, dir, box, bestDist);
      if (hit && hit.distance < bestDist) {
        bestDist = hit.distance;
        bestNormal = hit.normal;
        bestTag = box.tag;
      }
    }

    for (const tri of this.rampTriangles) {
      const dist = this.intersectRayTriangle(origin, dir, tri, bestDist);
      if (dist !== null && dist < bestDist) {
        bestDist = dist;
        bestNormal = tri.normal.clone();
        bestTag = tri.tag;
      }
    }

    if (!bestNormal) return null;
    return {
      distance: bestDist,
      point: origin.clone().addScaledVector(dir, bestDist),
      normal: bestNormal,
      tag: bestTag,
    };
  }

  private intersectRayBox(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    box: BoxCollider,
    maxDist: number
  ): { distance: number; normal: THREE.Vector3 } | null {
    let tMin = 0.001;
    let tMax = maxDist;
    let hitNormalX = 0;
    let hitNormalY = 0;
    let hitNormalZ = 0;

    // X slab
    if (Math.abs(dir.x) < 1e-8) {
      if (origin.x < box.min.x || origin.x > box.max.x) return null;
    } else {
      const inv = 1 / dir.x;
      let t1 = (box.min.x - origin.x) * inv;
      let t2 = (box.max.x - origin.x) * inv;
      let n = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        n = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitNormalX = n;
        hitNormalY = 0;
        hitNormalZ = 0;
      }
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }

    // Y slab
    if (Math.abs(dir.y) < 1e-8) {
      if (origin.y < box.min.y || origin.y > box.max.y) return null;
    } else {
      const inv = 1 / dir.y;
      let t1 = (box.min.y - origin.y) * inv;
      let t2 = (box.max.y - origin.y) * inv;
      let n = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        n = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitNormalX = 0;
        hitNormalY = n;
        hitNormalZ = 0;
      }
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }

    // Z slab
    if (Math.abs(dir.z) < 1e-8) {
      if (origin.z < box.min.z || origin.z > box.max.z) return null;
    } else {
      const inv = 1 / dir.z;
      let t1 = (box.min.z - origin.z) * inv;
      let t2 = (box.max.z - origin.z) * inv;
      let n = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        n = 1;
      }
      if (t1 > tMin) {
        tMin = t1;
        hitNormalX = 0;
        hitNormalY = 0;
        hitNormalZ = n;
      }
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }

    if (tMin < 0.001 || tMin > maxDist) return null;
    return {
      distance: tMin,
      normal: new THREE.Vector3(hitNormalX, hitNormalY, hitNormalZ),
    };
  }

  private intersectRayTriangle(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    tri: Triangle,
    maxDist: number
  ): number | null {
    const e1 = new THREE.Vector3().subVectors(tri.b, tri.a);
    const e2 = new THREE.Vector3().subVectors(tri.c, tri.a);
    const h = new THREE.Vector3().crossVectors(dir, e2);
    const a = e1.dot(h);
    if (Math.abs(a) < 1e-7) return null;
    const f = 1 / a;
    const s = new THREE.Vector3().subVectors(origin, tri.a);
    const u = f * s.dot(h);
    if (u < 0 || u > 1) return null;
    const q = new THREE.Vector3().crossVectors(s, e1);
    const v = f * dir.dot(q);
    if (v < 0 || u + v > 1) return null;
    const t = f * e2.dot(q);
    if (t > 0.001 && t < maxDist) return t;
    return null;
  }
}
