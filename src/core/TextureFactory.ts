import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

/**
 * 程序化高清 PBR 纹理工厂：
 * 实时通过高度图 Sobel 卷积生成切线空间法线贴图（normalMap），
 * 并同步生成粗糙度贴图（roughnessMap）、金属度贴图（metalnessMap）与自发光贴图，
 * 赋予集装箱波纹钢板、海港甲板防滑纹、木箱与金字塔古砂岩真实的物理光影质感。
 */
export class TextureFactory {
  private createdTextures: THREE.Texture[] = [];

  public getTrackedTextures(): THREE.Texture[] {
    return this.createdTextures;
  }

  public disposeAll(): void {
    for (const tex of this.createdTextures) {
      tex.dispose();
    }
    this.createdTextures = [];
  }

  private register(
    canvas: HTMLCanvasElement,
    repeatX = 1,
    repeatY = 1,
    isColor = true
  ): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.createdTextures.push(tex);
    return tex;
  }

  private makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    return [canvas, ctx];
  }

  /**
   * 通过环绕式 Sobel 算子将灰度高度图转换为无缝切线空间 Normal Map
   */
  private heightCanvasToNormal(
    heightCanvas: HTMLCanvasElement,
    strength: number,
    repeatX: number,
    repeatY: number
  ): THREE.CanvasTexture {
    const w = heightCanvas.width;
    const h = heightCanvas.height;
    const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true })!;
    const src = srcCtx.getImageData(0, 0, w, h).data;

    const [normalCanvas, dstCtx] = this.makeCanvas(w);
    const dstImg = dstCtx.createImageData(w, h);
    const dst = dstImg.data;

    const sample = (x: number, y: number): number => {
      const wx = ((x % w) + w) % w;
      const wy = ((y % h) + h) % h;
      return src[(wy * w + wx) * 4] / 255;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tl = sample(x - 1, y - 1);
        const t = sample(x, y - 1);
        const tr = sample(x + 1, y - 1);
        const l = sample(x - 1, y);
        const r = sample(x + 1, y);
        const bl = sample(x - 1, y + 1);
        const b = sample(x, y + 1);
        const br = sample(x + 1, y + 1);

        const dX = tr + 2 * r + br - (tl + 2 * l + bl);
        const dY = bl + 2 * b + br - (tl + 2 * t + tr);

        let nx = -dX * strength;
        let ny = dY * strength;
        let nz = 1.0;
        const invLen = 1 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const idx = (y * w + x) * 4;
        dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        dst[idx + 3] = 255;
      }
    }

    dstCtx.putImageData(dstImg, 0, 0);
    return this.register(normalCanvas, repeatX, repeatY, false);
  }

  /**
   * 集装箱完整 PBR 套装（波纹钢板法线 + 漆面/划痕粗糙度 + 金属边缘金属度）
   */
  public createContainerPBR(baseHex: string, darkHex: string, label: string): PBRTextureSet {
    const size = 256;
    const [albedoCanvas, aCtx] = this.makeCanvas(size);
    const [heightCanvas, hCtx] = this.makeCanvas(size);
    const [roughCanvas, rCtx] = this.makeCanvas(size);
    const [metalCanvas, mCtx] = this.makeCanvas(size);

    // Base coats
    aCtx.fillStyle = baseHex;
    aCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#707070';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#999999'; // ~0.60 painted roughness
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#787878'; // ~0.47 painted steel metalness
    mCtx.fillRect(0, 0, size, size);

    // Corrugated trapezoidal vertical steel ribs
    const ribW = 16;
    for (let x = 0; x < size; x += ribW) {
      // Height profile (smooth bevel up -> flat ridge -> bevel down -> valley)
      const hGrad = hCtx.createLinearGradient(x, 0, x + ribW, 0);
      hGrad.addColorStop(0.0, '#2a2a2a');
      hGrad.addColorStop(0.22, '#e8e8e8');
      hGrad.addColorStop(0.62, '#e8e8e8');
      hGrad.addColorStop(0.84, '#2a2a2a');
      hGrad.addColorStop(1.0, '#2a2a2a');
      hCtx.fillStyle = hGrad;
      hCtx.fillRect(x, 18, ribW, size - 36);

      // Subtle AO shading on albedo
      const aGrad = aCtx.createLinearGradient(x, 0, x + ribW, 0);
      aGrad.addColorStop(0, 'rgba(0,0,0,0.28)');
      aGrad.addColorStop(0.25, 'rgba(255,255,255,0.12)');
      aGrad.addColorStop(0.62, 'rgba(255,255,255,0.03)');
      aGrad.addColorStop(0.85, 'rgba(0,0,0,0.25)');
      aGrad.addColorStop(1, 'rgba(0,0,0,0.32)');
      aCtx.fillStyle = aGrad;
      aCtx.fillRect(x, 18, ribW, size - 36);

      // Grooves collect dust (higher roughness), ridges slightly sleeker
      rCtx.fillStyle = '#b4b4b4';
      rCtx.fillRect(x, 18, 3, size - 36);
      rCtx.fillStyle = '#808080';
      rCtx.fillRect(x + 4, 18, 7, size - 36);
    }

    // Heavy structural top/bottom/side frame beams
    aCtx.fillStyle = darkHex;
    aCtx.fillRect(0, 0, size, 18);
    aCtx.fillRect(0, size - 18, size, 18);
    aCtx.fillRect(0, 0, 12, size);
    aCtx.fillRect(size - 12, 0, 12, size);

    hCtx.fillStyle = '#ffffff';
    hCtx.fillRect(0, 0, size, 18);
    hCtx.fillRect(0, size - 18, size, 18);
    hCtx.fillRect(0, 0, 12, size);
    hCtx.fillRect(size - 12, 0, 12, size);

    // Metallic scratched edges along beams
    mCtx.fillStyle = '#d8d8d8';
    mCtx.fillRect(0, 16, size, 3);
    mCtx.fillRect(0, size - 19, size, 3);
    rCtx.fillStyle = '#4a4a4a';
    rCtx.fillRect(0, 16, size, 3);
    rCtx.fillRect(0, size - 19, size, 3);

    // Weathering scratches & salt-air rust specks
    for (let i = 0; i < 42; i++) {
      const rx = (i * 61 + 17) % (size - 28) + 14;
      const ry = (i * 43 + 23) % (size - 44) + 22;
      const rw = 6 + (i % 14);
      if (i % 3 === 0) {
        // Bare metal scratch (low roughness, high metalness)
        aCtx.fillStyle = 'rgba(203, 213, 225, 0.35)';
        aCtx.fillRect(rx, ry, rw, 1.5);
        rCtx.fillStyle = '#383838';
        rCtx.fillRect(rx, ry, rw, 2);
        mCtx.fillStyle = '#f0f0f0';
        mCtx.fillRect(rx, ry, rw, 2);
      } else {
        // Matte rust patch (high roughness, low metalness)
        aCtx.fillStyle = 'rgba(124, 45, 18, 0.28)';
        aCtx.fillRect(rx, ry, rw, 4);
        rCtx.fillStyle = '#e6e6e6';
        rCtx.fillRect(rx, ry, rw, 4);
        mCtx.fillStyle = '#262626';
        mCtx.fillRect(rx, ry, rw, 4);
      }
    }

    // Stenciled cargo ID
    aCtx.fillStyle = 'rgba(248, 250, 252, 0.88)';
    aCtx.font = 'bold 24px monospace';
    aCtx.fillText(label, 24, 62);
    aCtx.fillStyle = 'rgba(248, 250, 252, 0.52)';
    aCtx.font = 'bold 10px monospace';
    aCtx.fillText('CF-CARGO // HARBOR-04', 24, 79);
    aCtx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
    aCtx.lineWidth = 2;
    aCtx.strokeRect(18, 24, size - 36, size - 48);

    return {
      map: this.register(albedoCanvas, 1, 1, true),
      normalMap: this.heightCanvasToNormal(heightCanvas, 2.8, 1, 1),
      roughnessMap: this.register(roughCanvas, 1, 1, false),
      metalnessMap: this.register(metalCanvas, 1, 1, false),
    };
  }

  /**
   * 运输船海港钢铁甲板 PBR 套装（钢板拼缝 + 凸起铆钉 + 防滑菱形花纹法线 + 海水磨损光泽差异）
   */
  public createShipDeckPBR(repeatX = 10, repeatY = 18): PBRTextureSet {
    const size = 256;
    const [albedoCanvas, aCtx] = this.makeCanvas(size);
    const [heightCanvas, hCtx] = this.makeCanvas(size);
    const [roughCanvas, rCtx] = this.makeCanvas(size);
    const [metalCanvas, mCtx] = this.makeCanvas(size);

    aCtx.fillStyle = '#4e5d70';
    aCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#8c8c8c'; // ~0.55 base deck roughness
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#a0a0a0'; // ~0.63 steel deck metalness
    mCtx.fillRect(0, 0, size, size);

    // Subtle sea-salt wear patches (creates realistic specular variation under sunlight!)
    for (let i = 0; i < 28; i++) {
      const px = (i * 89) % size;
      const py = (i * 53) % size;
      const rad = 18 + (i % 24);
      const isGlossy = i % 2 === 0;
      const rGrad = rCtx.createRadialGradient(px, py, 2, px, py, rad);
      rGrad.addColorStop(0, isGlossy ? 'rgba(65,65,65,0.55)' : 'rgba(215,215,215,0.45)');
      rGrad.addColorStop(1, 'rgba(140,140,140,0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(px - rad, py - rad, rad * 2, rad * 2);

      aCtx.fillStyle = isGlossy ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.12)';
      aCtx.beginPath();
      aCtx.arc(px, py, rad * 0.85, 0, Math.PI * 2);
      aCtx.fill();
    }

    // Recessed steel plate seams
    aCtx.strokeStyle = '#2c3747';
    aCtx.lineWidth = 3;
    hCtx.strokeStyle = '#181818';
    hCtx.lineWidth = 4;
    rCtx.strokeStyle = '#d8d8d8';
    rCtx.lineWidth = 4;
    mCtx.strokeStyle = '#303030';
    mCtx.lineWidth = 4;

    for (let i = 0; i <= size; i += 128) {
      for (const ctx of [aCtx, hCtx, rCtx, mCtx]) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(size, i);
        ctx.stroke();
      }
    }

    // Raised non-slip diamond tread studs (produces crisp specular glints!)
    for (let y = 12; y < size; y += 16) {
      for (let x = 12; x < size; x += 16) {
        const horiz = ((x + y) / 16) % 2 === 0;
        const w = horiz ? 6 : 2;
        const h = horiz ? 2 : 6;
        aCtx.fillStyle = 'rgba(226, 232, 240, 0.14)';
        aCtx.fillRect(x - w / 2, y - h / 2, w, h);

        hCtx.fillStyle = '#e0e0e0';
        hCtx.fillRect(x - w / 2, y - h / 2, w, h);

        rCtx.fillStyle = '#585858';
        rCtx.fillRect(x - w / 2, y - h / 2, w, h);

        mCtx.fillStyle = '#d2d2d2';
        mCtx.fillRect(x - w / 2, y - h / 2, w, h);
      }
    }

    // Raised steel rivets near plate seams
    for (let i = 16; i < size; i += 24) {
      for (const offset of [6, 134]) {
        hCtx.fillStyle = '#ffffff';
        hCtx.beginPath();
        hCtx.arc(i, offset, 2.2, 0, Math.PI * 2);
        hCtx.fill();
        aCtx.fillStyle = 'rgba(15,23,42,0.45)';
        aCtx.beginPath();
        aCtx.arc(i, offset, 2.2, 0, Math.PI * 2);
        aCtx.fill();
      }
    }

    return {
      map: this.register(albedoCanvas, repeatX, repeatY, true),
      normalMap: this.heightCanvasToNormal(heightCanvas, 2.4, repeatX, repeatY),
      roughnessMap: this.register(roughCanvas, repeatX, repeatY, false),
      metalnessMap: this.register(metalCanvas, repeatX, repeatY, false),
    };
  }

  /**
   * 生化金字塔古砂岩 PBR 套装（凿刻石砖凹凸法线 + 沙尘缝隙高粗糙度 + 磨光踏面）
   */
  public createSandstonePBR(
    repeatX = 4,
    repeatY = 4,
    warmTint = '#b88b55',
    normalStrength = 3.1
  ): PBRTextureSet {
    const size = 256;
    const [albedoCanvas, aCtx] = this.makeCanvas(size);
    const [heightCanvas, hCtx] = this.makeCanvas(size);
    const [roughCanvas, rCtx] = this.makeCanvas(size);

    aCtx.fillStyle = warmTint;
    aCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#b8b8b8';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#c8c8c8'; // ~0.78 weathered stone
    rCtx.fillRect(0, 0, size, size);

    const rows = 4;
    const rowH = size / rows;

    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r % 2) * 64;
      for (let x = -64; x < size + 64; x += 128) {
        const bx = x + offset;
        const tone = ((r * 13 + x) % 7) - 3;

        // Per-stone variation
        aCtx.fillStyle =
          tone > 0 ? `rgba(255,236,204,${tone * 0.035})` : `rgba(36,22,10,${-tone * 0.045})`;
        aCtx.fillRect(bx + 3, y + 3, 122, rowH - 6);

        // Beveled stone block height
        const bh = 165 + tone * 10;
        hCtx.fillStyle = `rgb(${bh},${bh},${bh})`;
        hCtx.fillRect(bx + 4, y + 4, 120, rowH - 8);

        // Deep mortar joint recess
        aCtx.strokeStyle = 'rgba(42, 24, 12, 0.65)';
        aCtx.lineWidth = 4;
        aCtx.strokeRect(bx, y, 128, rowH);

        hCtx.strokeStyle = '#141414';
        hCtx.lineWidth = 5;
        hCtx.strokeRect(bx, y, 128, rowH);

        // Dusty sandy mortar is very rough; worn stone center slightly smoother
        rCtx.fillStyle = '#b4b4b4';
        rCtx.fillRect(bx + 8, y + 8, 112, rowH - 16);
        rCtx.strokeStyle = '#f2f2f2';
        rCtx.lineWidth = 6;
        rCtx.strokeRect(bx, y, 128, rowH);
      }
    }

    // Eroded stone pores & mineral grain
    for (let i = 0; i < 340; i++) {
      const gx = (i * 73 + 11) % size;
      const gy = (i * 137 + 5) % size;
      const pit = i % 3 === 0;
      aCtx.fillStyle = pit ? 'rgba(30, 18, 8, 0.16)' : 'rgba(255, 244, 214, 0.09)';
      aCtx.fillRect(gx, gy, 3, 2);
      hCtx.fillStyle = pit ? 'rgba(40,40,40,0.45)' : 'rgba(235,235,235,0.28)';
      hCtx.fillRect(gx, gy, 3, 2);
    }

    return {
      map: this.register(albedoCanvas, repeatX, repeatY, true),
      normalMap: this.heightCanvasToNormal(heightCanvas, normalStrength, repeatX, repeatY),
      roughnessMap: this.register(roughCanvas, repeatX, repeatY, false),
    };
  }

  /**
   * 军用木箱 PBR 套装（木板槽缝法线 + 金属包角金属度）
   */
  public createWoodCratePBR(): PBRTextureSet {
    const size = 256;
    const [albedoCanvas, aCtx] = this.makeCanvas(size);
    const [heightCanvas, hCtx] = this.makeCanvas(size);
    const [roughCanvas, rCtx] = this.makeCanvas(size);
    const [metalCanvas, mCtx] = this.makeCanvas(size);

    aCtx.fillStyle = '#a47544';
    aCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#909090';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#d4d4d4'; // ~0.83 matte wood
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#0a0a0a'; // non-metallic wood
    mCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 32) {
      aCtx.fillStyle = y % 64 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
      aCtx.fillRect(0, y, size, 29);
      aCtx.fillStyle = '#5c3c1e';
      aCtx.fillRect(0, y + 29, size, 3);
      hCtx.fillStyle = '#242424';
      hCtx.fillRect(0, y + 29, size, 3);
    }

    // Raised outer wooden frame & diagonal brace
    aCtx.strokeStyle = '#744c26';
    aCtx.lineWidth = 22;
    aCtx.strokeRect(11, 11, size - 22, size - 22);
    hCtx.strokeStyle = '#e4e4e4';
    hCtx.lineWidth = 22;
    hCtx.strokeRect(11, 11, size - 22, size - 22);

    aCtx.beginPath();
    aCtx.moveTo(22, 22);
    aCtx.lineTo(size - 22, size - 22);
    aCtx.strokeStyle = '#80552c';
    aCtx.lineWidth = 18;
    aCtx.stroke();

    hCtx.beginPath();
    hCtx.moveTo(22, 22);
    hCtx.lineTo(size - 22, size - 22);
    hCtx.strokeStyle = '#d0d0d0';
    hCtx.lineWidth = 18;
    hCtx.stroke();

    // Heavy iron corner brackets
    const c = 30;
    const corners: Array<[number, number]> = [
      [0, 0],
      [size - c, 0],
      [0, size - c],
      [size - c, size - c],
    ];
    for (const [cx, cy] of corners) {
      aCtx.fillStyle = '#334155';
      aCtx.fillRect(cx, cy, c, c);
      hCtx.fillStyle = '#ffffff';
      hCtx.fillRect(cx, cy, c, c);
      rCtx.fillStyle = '#555555';
      rCtx.fillRect(cx, cy, c, c);
      mCtx.fillStyle = '#e5e5e5';
      mCtx.fillRect(cx, cy, c, c);
    }

    return {
      map: this.register(albedoCanvas, 1, 1, true),
      normalMap: this.heightCanvasToNormal(heightCanvas, 2.5, 1, 1),
      roughnessMap: this.register(roughCanvas, 1, 1, false),
      metalnessMap: this.register(metalCanvas, 1, 1, false),
    };
  }

  /**
   * 生化密封箱 PBR 套装（含绿色生化标志自发光贴图 + 装甲钢板法线）
   */
  public createBioCratePBR(): PBRTextureSet {
    const size = 256;
    const [albedoCanvas, aCtx] = this.makeCanvas(size);
    const [heightCanvas, hCtx] = this.makeCanvas(size);
    const [roughCanvas, rCtx] = this.makeCanvas(size);
    const [metalCanvas, mCtx] = this.makeCanvas(size);
    const [emissiveCanvas, eCtx] = this.makeCanvas(size);

    aCtx.fillStyle = '#1b2432';
    aCtx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#727272';
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#c0c0c0';
    mCtx.fillRect(0, 0, size, size);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    // Armored bevel frame
    aCtx.strokeStyle = '#10b981';
    aCtx.lineWidth = 10;
    aCtx.strokeRect(10, 10, size - 20, size - 20);
    hCtx.strokeStyle = '#f0f0f0';
    hCtx.lineWidth = 14;
    hCtx.strokeRect(10, 10, size - 20, size - 20);
    eCtx.strokeStyle = '#15803d';
    eCtx.lineWidth = 5;
    eCtx.strokeRect(10, 10, size - 20, size - 20);

    // Biohazard glowing emblem
    for (const ctx of [aCtx, eCtx]) {
      ctx.fillStyle = ctx === eCtx ? '#22c55e' : '#22c55e';
      ctx.beginPath();
      ctx.arc(128, 124, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ctx === eCtx ? '#000000' : '#0f172a';
      ctx.beginPath();
      ctx.arc(128, 124, 20, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 6;
      for (let a = 0; a < 3; a++) {
        const ang = (a * Math.PI * 2) / 3 - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(128 + Math.cos(ang) * 30, 124 + Math.sin(ang) * 30, 20, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    aCtx.fillStyle = '#86efac';
    aCtx.font = 'bold 20px monospace';
    aCtx.fillText('BIO-HAZARD', 64, 226);

    return {
      map: this.register(albedoCanvas, 1, 1, true),
      normalMap: this.heightCanvasToNormal(heightCanvas, 2.2, 1, 1),
      roughnessMap: this.register(roughCanvas, 1, 1, false),
      metalnessMap: this.register(metalCanvas, 1, 1, false),
      emissiveMap: this.register(emissiveCanvas, 1, 1, true),
    };
  }

  public createHazardStripeTexture(repeatX = 4, repeatY = 1): THREE.CanvasTexture {
    const [canvas, ctx] = this.makeCanvas(256);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#18181b';
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 32, 0);
      ctx.lineTo(i + 288, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
    return this.register(canvas, repeatX, repeatY, true);
  }

  public createCageBarsTexture(repeatX = 3, repeatY = 2): THREE.CanvasTexture {
    const [canvas, ctx] = this.makeCanvas(256);
    ctx.clearRect(0, 0, 256, 256);

    for (let x = 12; x < 256; x += 42) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(x, 0, 12, 256);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(x + 2, 0, 3, 256);
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 18);
    ctx.fillRect(0, 118, 256, 16);
    ctx.fillRect(0, 238, 256, 18);

    ctx.strokeStyle = 'rgba(34, 197, 94, 0.28)';
    ctx.lineWidth = 2;
    for (let i = -256; i < 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 256, 256);
      ctx.stroke();
    }

    return this.register(canvas, repeatX, repeatY, true);
  }

  public createTunnelConcreteTexture(repeatX = 4, repeatY = 2): THREE.CanvasTexture {
    const [canvas, ctx] = this.makeCanvas(256);
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 210, 256, 46);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 198, 256, 10);
    ctx.strokeStyle = 'rgba(15,23,42,0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 252);
    return this.register(canvas, repeatX, repeatY, true);
  }

  /**
   * 持久弹孔贴花程序化纹理（深焦弹心 + 放射裂纹 + 柔和焦灼边缘）
   */
  public createBulletDecalTexture(style: 'metal' | 'stone' | 'wood'): THREE.CanvasTexture {
    const [canvas, ctx] = this.makeCanvas(128);
    ctx.clearRect(0, 0, 128, 128);

    const cx = 64;
    const cy = 64;

    // Outer scorch halo
    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 56);
    if (style === 'metal') {
      halo.addColorStop(0, 'rgba(12, 14, 18, 0.96)');
      halo.addColorStop(0.32, 'rgba(35, 38, 45, 0.84)');
      halo.addColorStop(0.55, 'rgba(148, 163, 184, 0.42)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    } else if (style === 'stone') {
      halo.addColorStop(0, 'rgba(20, 14, 10, 0.95)');
      halo.addColorStop(0.35, 'rgba(72, 54, 38, 0.85)');
      halo.addColorStop(0.65, 'rgba(168, 134, 96, 0.35)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    } else {
      halo.addColorStop(0, 'rgba(24, 14, 6, 0.95)');
      halo.addColorStop(0.4, 'rgba(84, 52, 24, 0.78)');
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    }
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();

    // Jagged impact cracks
    ctx.strokeStyle = style === 'metal' ? 'rgba(226,232,240,0.65)' : 'rgba(18,12,8,0.8)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 9; i++) {
      const ang = (i * Math.PI * 2) / 9 + (i % 2) * 0.22;
      const len = 24 + (i % 3) * 11;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * 9, cy + Math.sin(ang) * 9);
      ctx.lineTo(cx + Math.cos(ang + 0.08) * (len * 0.6), cy + Math.sin(ang + 0.08) * (len * 0.6));
      ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
      ctx.stroke();
    }

    // Deep pitch-black bullet core
    ctx.fillStyle = '#05070a';
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();

    const tex = this.register(canvas, 1, 1, true);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  /**
   * 枪口动态星芒火光纹理
   */
  public createMuzzleFlashTexture(): THREE.CanvasTexture {
    const [canvas, ctx] = this.makeCanvas(128);
    ctx.clearRect(0, 0, 128, 128);
    const cx = 64;
    const cy = 64;

    // Radiant star spikes
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const len = i % 2 === 0 ? 58 : 38;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, 'rgba(255, 255, 235, 1)');
      g.addColorStop(0.35, 'rgba(255, 210, 90, 0.92)');
      g.addColorStop(0.75, 'rgba(249, 115, 22, 0.45)');
      g.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
    core.addColorStop(0, 'rgba(255, 255, 255, 1)');
    core.addColorStop(0.5, 'rgba(254, 240, 138, 0.88)');
    core.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, 28, 0, Math.PI * 2);
    ctx.fill();

    const tex = this.register(canvas, 1, 1, true);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }
}
