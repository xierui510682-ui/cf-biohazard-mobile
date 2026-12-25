import * as THREE from 'three';
import type { CollisionWorld } from './CollisionWorld';
import type { InputSnapshot, SpawnPoint } from '@/types/game';
import type { AudioManager } from '@/core/AudioManager';

export interface PlayerMoveModifiers {
  speedMultiplier: number;
  jumpMultiplier: number;
}

const STAND_HEIGHT = 1.75;
const CROUCH_HEIGHT = 1.15;
const STAND_EYE_HEIGHT = 1.58;
const CROUCH_EYE_HEIGHT = 0.98;
const PLAYER_RADIUS = 0.4;

const BASE_RUN_SPEED = 6.6;
const WALK_SPEED = 3.25;
const CROUCH_SPEED = 2.85;
const JUMP_VELOCITY = 6.95;
const GRAVITY = 19.6;
const MAX_PITCH = Math.PI * 0.475;

/**
 * 第一人称物理角色控制器：
 * - WASD / 虚拟摇杆全向移动，支持 Shift 静步、Ctrl 下蹲（含顶棚防卡头起身检测）、Space 跳跃
 * - 视角平滑阻尼、移动视角摇晃、脚步声触发、后坐力视觉叠加
 */
export class PlayerController {
  public readonly feetPosition = new THREE.Vector3(0, 0, 0);
  public readonly velocity = new THREE.Vector3(0, 0, 0);
  public yaw = 0;
  public pitch = 0;

  public grounded = false;
  public isCrouching = false;
  public isWalking = false;
  public isMoving = false;
  public horizontalSpeed = 0;

  private currentHeight = STAND_HEIGHT;
  private currentEyeHeight = STAND_EYE_HEIGHT;
  private bobTimer = 0;
  private footstepAccum = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;

  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly wishDir = new THREE.Vector3();

  public spawn(point: SpawnPoint): void {
    this.feetPosition.copy(point.position);
    this.velocity.set(0, 0, 0);
    this.yaw = point.yaw;
    this.pitch = 0;
    this.grounded = false;
    this.isCrouching = false;
    this.isWalking = false;
    this.currentHeight = STAND_HEIGHT;
    this.currentEyeHeight = STAND_EYE_HEIGHT;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.bobTimer = 0;
    this.footstepAccum = 0;
  }

  public addRecoil(pitchImpulse: number, yawImpulse: number): void {
    this.recoilPitch = Math.min(0.18, this.recoilPitch + pitchImpulse);
    this.recoilYaw = THREE.MathUtils.clamp(this.recoilYaw + yawImpulse, -0.08, 0.08);
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchImpulse * 0.55, -MAX_PITCH, MAX_PITCH);
    this.yaw += yawImpulse * 0.5;
  }

  public applyAimAssistNudge(deltaYaw: number, deltaPitch: number): void {
    this.yaw += deltaYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaPitch, -MAX_PITCH, MAX_PITCH);
  }

  public getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.feetPosition.x, this.feetPosition.y + this.currentEyeHeight, this.feetPosition.z);
  }

  public getForwardDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    return out.set(0, 0, -1).applyEuler(euler).normalize();
  }

  public update(
    dt: number,
    input: InputSnapshot,
    world: CollisionWorld,
    camera: THREE.PerspectiveCamera,
    modifiers: PlayerMoveModifiers,
    audio: AudioManager
  ): void {
    // 1. Update look rotation
    this.yaw -= input.lookDeltaX;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.lookDeltaY, -MAX_PITCH, MAX_PITCH);

    // Recover visual recoil smoothly
    const recoilDecay = Math.exp(-14 * dt);
    this.recoilPitch *= recoilDecay;
    this.recoilYaw *= recoilDecay;

    // 2. Handle crouch with overhead clearance safety
    if (input.crouch) {
      this.isCrouching = true;
    } else if (this.isCrouching) {
      if (world.hasHeadroom(this.feetPosition, PLAYER_RADIUS, STAND_HEIGHT)) {
        this.isCrouching = false;
      }
    }

    const targetHeight = this.isCrouching ? CROUCH_HEIGHT : STAND_HEIGHT;
    const targetEye = this.isCrouching ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
    this.currentHeight = THREE.MathUtils.lerp(this.currentHeight, targetHeight, Math.min(1, dt * 15));
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, targetEye, Math.min(1, dt * 15));

    // 3. Compute horizontal movement
    this.isWalking = input.walk && !this.isCrouching;
    let targetSpeed = BASE_RUN_SPEED * modifiers.speedMultiplier;
    if (this.isCrouching) {
      targetSpeed = CROUCH_SPEED * modifiers.speedMultiplier;
    } else if (this.isWalking) {
      targetSpeed = WALK_SPEED * modifiers.speedMultiplier;
    }

    // Forward along -Z rotated by yaw
    this.forwardVec.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.rightVec.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    this.wishDir.set(0, 0, 0);
    this.wishDir.addScaledVector(this.forwardVec, input.moveZ);
    this.wishDir.addScaledVector(this.rightVec, input.moveX);

    const inputMag = Math.min(1, this.wishDir.length());
    if (inputMag > 0.01) {
      this.wishDir.normalize();
    }

    const desiredVx = this.wishDir.x * targetSpeed * inputMag;
    const desiredVz = this.wishDir.z * targetSpeed * inputMag;

    // Responsive ground accel & controlled air steering (classic CF strafe feel)
    const accel = this.grounded ? 18 : 5.5;
    const blend = Math.min(1, accel * dt);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, desiredVx, blend);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, desiredVz, blend);

    // 4. Jump & gravity
    let jumpedThisFrame = false;
    if (input.jump && this.grounded) {
      this.velocity.y = JUMP_VELOCITY * modifiers.jumpMultiplier;
      this.grounded = false;
      jumpedThisFrame = true;
    }

    this.velocity.y -= GRAVITY * dt;
    if (this.velocity.y < -28) this.velocity.y = -28;

    // 5. Move and collide
    const wasGrounded = this.grounded;
    const result = world.movePlayer(
      this.feetPosition,
      this.velocity.x * dt,
      this.velocity.y * dt,
      this.velocity.z * dt,
      PLAYER_RADIUS,
      this.currentHeight,
      wasGrounded,
      jumpedThisFrame
    );

    this.feetPosition.copy(result.position);
    this.grounded = result.grounded;

    if (this.grounded && this.velocity.y < 0) {
      this.velocity.y = 0;
    }
    if (result.hitCeiling && this.velocity.y > 0) {
      this.velocity.y = -0.5;
    }

    // Safety floor recovery in case of unexpected out-of-bounds
    if (this.feetPosition.y < -14) {
      this.feetPosition.set(0, 1.5, 0);
      this.velocity.set(0, 0, 0);
    }

    this.horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.isMoving = this.horizontalSpeed > 0.35;

    // 6. Footsteps & subtle head bob
    let bobOffsetY = 0;
    let bobRoll = 0;
    if (this.grounded && this.isMoving) {
      const freq = this.isCrouching ? 6.5 : this.isWalking ? 7.5 : 10.8;
      const amp = this.isCrouching ? 0.022 : this.isWalking ? 0.018 : 0.042;
      this.bobTimer += dt * freq;
      bobOffsetY = Math.sin(this.bobTimer) * amp;
      bobRoll = Math.cos(this.bobTimer * 0.5) * (this.isWalking ? 0.002 : 0.005);

      this.footstepAccum += this.horizontalSpeed * dt;
      const stepStride = this.isCrouching ? 1.85 : this.isWalking ? 2.1 : 2.35;
      if (this.footstepAccum >= stepStride) {
        this.footstepAccum = 0;
        audio.playFootstep(this.isWalking || this.isCrouching);
      }
    } else {
      this.bobTimer = 0;
      this.footstepAccum = 0;
    }

    // 7. Sync camera transform
    camera.position.set(
      this.feetPosition.x,
      this.feetPosition.y + this.currentEyeHeight + bobOffsetY,
      this.feetPosition.z
    );
    camera.rotation.set(
      THREE.MathUtils.clamp(this.pitch + this.recoilPitch * 0.45, -MAX_PITCH, MAX_PITCH),
      this.yaw + this.recoilYaw * 0.3,
      bobRoll - input.moveX * 0.012,
      'YXZ'
    );
  }
}
