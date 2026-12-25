import * as THREE from 'three';
import type { CombatTarget } from '@/types/game';
import type { CollisionWorld } from '@/physics/CollisionWorld';

export interface AimAssistOutput {
  /** 建议对当前帧水平/垂直滑动视角做的减速倍率（瞄准粘滞） */
  lookSlowdown: number;
  /** 轻微磁吸辅助的偏航/俯仰增量（弧度） */
  nudgeYaw: number;
  nudgePitch: number;
  /** 准星是否已套中无遮挡敌方目标 */
  reticleOnTarget: boolean;
  /** 是否触发移动端自动开火 */
  shouldAutoFire: boolean;
  /** 当前锁定目标的名称（用于准星反馈） */
  lockedTargetName: string | null;
}

/**
 * 移动端轻微辅助瞄准（Aim Assist）与自动开火（Auto-Fire）系统：
 * 1. 视野验证：使用 CollisionWorld.raycast 确保绝不隔墙锁敌或隔墙自动开火
 * 2. 瞄准减速（Friction）：准星靠近敌方约 7.5° 锥角内，轻微降低转向灵敏度提升跟枪稳定性
 * 3. 轻微磁吸（Rotational Pull）：准星靠近敌方约 5.8° 锥角内，以平滑有限角速度向敌方躯干微调
 * 4. 自动开火（Auto-Fire）：准星套中敌人判定区且处于武器射程内时自动触发开火
 */
export class AimAssistSystem {
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpHeadPos = new THREE.Vector3();
  private readonly tmpToTarget = new THREE.Vector3();

  public evaluate(params: {
    dt: number;
    eyePos: THREE.Vector3;
    forwardDir: THREE.Vector3;
    playerYaw: number;
    playerPitch: number;
    targets: readonly CombatTarget[];
    isHostile: (target: CombatTarget) => boolean;
    world: CollisionWorld;
    weaponRange: number;
    isMelee: boolean;
    enableAimAssist: boolean;
    enableAutoFire: boolean;
    isPlayerActiveInput: boolean;
  }): AimAssistOutput {
    const result: AimAssistOutput = {
      lookSlowdown: 1.0,
      nudgeYaw: 0,
      nudgePitch: 0,
      reticleOnTarget: false,
      shouldAutoFire: false,
      lockedTargetName: null,
    };

    const maxAssistRange = Math.min(48, Math.max(params.weaponRange, 12));
    const frictionCone = THREE.MathUtils.degToRad(7.8);
    const magnetCone = THREE.MathUtils.degToRad(5.6);

    let bestTarget: CombatTarget | null = null;
    let bestAngle = Infinity;
    let bestAimPoint = new THREE.Vector3();

    for (const target of params.targets) {
      if (!target.alive || !params.isHostile(target)) continue;

      target.getBodyCenter(this.tmpTargetPos);
      target.getHeadCenter(this.tmpHeadPos);

      this.tmpToTarget.subVectors(this.tmpTargetPos, params.eyePos);
      const dist = this.tmpToTarget.length();
      if (dist < 0.5 || dist > maxAssistRange) continue;

      const dirToBody = this.tmpToTarget.clone().divideScalar(dist);
      const angleBody = Math.acos(THREE.MathUtils.clamp(params.forwardDir.dot(dirToBody), -1, 1));

      const dirToHead = new THREE.Vector3().subVectors(this.tmpHeadPos, params.eyePos).normalize();
      const angleHead = Math.acos(THREE.MathUtils.clamp(params.forwardDir.dot(dirToHead), -1, 1));

      const minAngle = Math.min(angleBody, angleHead);
      if (minAngle > frictionCone && dist > 5) continue;

      // Verify line-of-sight against map walls/containers/ramps
      const wallHit = params.world.raycast(params.eyePos, dirToBody, dist - 0.35);
      if (wallHit && wallHit.distance < dist - 0.45) {
        continue;
      }

      // Check reticle hit for Auto-Fire
      const angularHitRadius = Math.atan2(target.radius * 1.12, dist);
      const fireCone = params.isMelee
        ? THREE.MathUtils.degToRad(14)
        : Math.max(angularHitRadius, THREE.MathUtils.degToRad(1.35));

      if (minAngle <= fireCone && dist <= params.weaponRange) {
        result.reticleOnTarget = true;
        result.lockedTargetName = target.name;
        if (params.enableAutoFire) {
          result.shouldAutoFire = true;
        }
      }

      if (minAngle < bestAngle) {
        bestAngle = minAngle;
        bestTarget = target;
        bestAimPoint.copy(angleHead < angleBody * 0.85 ? this.tmpHeadPos : this.tmpTargetPos);
      }
    }

    if (params.enableAimAssist && bestTarget && bestAngle < frictionCone) {
      const proximity = 1 - bestAngle / frictionCone;
      // 1. Subtle slowdown when reticle hovers near enemy
      result.lookSlowdown = THREE.MathUtils.lerp(1.0, 0.62, proximity);

      // 2. Gentle magnetic rotational pull when player is actively moving/looking or target is inside magnet cone
      if (bestAngle < magnetCone && (params.isPlayerActiveInput || result.reticleOnTarget)) {
        const toAim = bestAimPoint.clone().sub(params.eyePos);
        const horiz = Math.hypot(toAim.x, toAim.z);
        const desiredYaw = Math.atan2(-toAim.x, -toAim.z);
        const desiredPitch = Math.atan2(toAim.y, Math.max(0.01, horiz));

        let diffYaw = desiredYaw - params.playerYaw;
        while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
        while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;
        const diffPitch = desiredPitch - params.playerPitch;

        const pullWeight = (1 - bestAngle / magnetCone) * 0.85;
        const maxRate = 1.65 * params.dt; // Subtle, smooth assist rate
        result.nudgeYaw = THREE.MathUtils.clamp(diffYaw * pullWeight * 4.2 * params.dt, -maxRate, maxRate);
        result.nudgePitch = THREE.MathUtils.clamp(
          diffPitch * pullWeight * 3.4 * params.dt,
          -maxRate * 0.7,
          maxRate * 0.7
        );
      }
    }

    return result;
  }
}
