// WebGL2 renderer matching IPA's Metal SlideGameView.swift pipeline 1:1.
// Works on both HTMLCanvasElement (main thread) and OffscreenCanvas (Web Worker).
// Uses a 3-frame VBO ring with single-upload per-frame batching (zero mid-frame
// bufferSubData calls between drawArrays) to prevent ANGLE/Metal pipeline stalls.
import { FloatVertexBuffer } from './SlideGeometry';
import type { LoadedSkinAtlas } from './SlideSkinAtlas';

export type RenderCanvasTarget = HTMLCanvasElement | OffscreenCanvas;
export type BackgroundImageSource = ImageBitmap | HTMLImageElement;

const RING_SIZE = 3;
const INITIAL_VBO_BYTES = 262144; // 256 KB per ring slot
const SOLID_STRIDE_FLOATS = 6;
const SOLID_STRIDE_BYTES = SOLID_STRIDE_FLOATS * 4; // 24 bytes
const TEX_STRIDE_FLOATS = 8;
const TEX_STRIDE_BYTES = TEX_STRIDE_FLOATS * 4; // 32 bytes

interface VboRingSlot {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  capacity: number; // bytes
}

interface QueuedDraw {
  kind: 0 | 1; // 0 = solid, 1 = textured
  proj: Float32Array;
  useBgTex: boolean;
  screenBlend: boolean;
  opaque: boolean;
  firstVertex: number;
  vertexCount: number;
}

const SOLID_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec4 a_color;
uniform mat4 u_proj;
out vec4 v_color;
void main() {
  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);
  v_color = a_color;
}`;

const SOLID_FS = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  outColor = v_color;
}`;

const TEX_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec4 a_tint;
uniform mat4 u_proj;
out vec2 v_uv;
out vec4 v_tint;
void main() {
  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
  v_tint = a_tint;
}`;

const TEX_FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
in vec4 v_tint;
uniform sampler2D u_tex;
uniform int u_screenMode;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv) * v_tint;
  if (u_screenMode == 1) {
    // Premultiply RGB by alpha for GPU Screen blend: dst + src*(1 - dst)
    outColor = vec4(c.rgb * c.a, c.a);
  } else {
    outColor = c;
  }
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('WebGL2 createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('WebGL2 createProgram failed');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown program error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function createSolidSlot(gl: WebGL2RenderingContext): VboRingSlot {
  const vao = gl.createVertexArray()!;
  const vbo = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, INITIAL_VBO_BYTES, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, SOLID_STRIDE_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, SOLID_STRIDE_BYTES, 8);
  return { vao, vbo, capacity: INITIAL_VBO_BYTES };
}

function createTexSlot(gl: WebGL2RenderingContext): VboRingSlot {
  const vao = gl.createVertexArray()!;
  const vbo = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, INITIAL_VBO_BYTES, gl.STREAM_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, TEX_STRIDE_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, TEX_STRIDE_BYTES, 8);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, TEX_STRIDE_BYTES, 16);
  return { vao, vbo, capacity: INITIAL_VBO_BYTES };
}

export class SlideWebGLRenderer {
  readonly gl: WebGL2RenderingContext;
  private solidProg: WebGLProgram;
  private texProg: WebGLProgram;
  private solidProjLoc: WebGLUniformLocation;
  private texProjLoc: WebGLUniformLocation;
  private texScreenLoc: WebGLUniformLocation;

  private solidRing: VboRingSlot[];
  private texRing: VboRingSlot[];
  private ringSlot = 0;

  // Per-frame CPU staging buffers uploaded once in flushFrame() before any drawArrays
  private readonly solidStage = new FloatVertexBuffer(16384);
  private readonly texStage = new FloatVertexBuffer(16384);
  private readonly drawQueue: QueuedDraw[] = [];
  private drawCount = 0;

  private atlasTex: WebGLTexture | null = null;
  private atlasImageRef: ImageBitmap | HTMLImageElement | null = null;
  private bgTex: WebGLTexture | null = null;
  private bgImageRef: BackgroundImageSource | null = null;

  // Cached WebGL pipeline state to avoid redundant driver calls per draw
  private activeProg: WebGLProgram | null = null;
  private activeBlend: -1 | 0 | 1 | 2 = -1; // 0 = disabled (opaque), 1 = alpha, 2 = screen
  private activeVao: WebGLVertexArrayObject | null = null;
  private activeTex: WebGLTexture | null = null;
  private activeScreenMode = -1;
  private lastSolidProj: Float32Array | null = null;
  private lastTexProj: Float32Array | null = null;

  constructor(canvas: RenderCanvasTarget) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      throw new Error('WebGL2 context unavailable');
    }
    this.gl = gl;

    this.solidProg = linkProgram(gl, SOLID_VS, SOLID_FS);
    this.texProg = linkProgram(gl, TEX_VS, TEX_FS);
    this.solidProjLoc = gl.getUniformLocation(this.solidProg, 'u_proj')!;
    this.texProjLoc = gl.getUniformLocation(this.texProg, 'u_proj')!;
    const texSamplerLoc = gl.getUniformLocation(this.texProg, 'u_tex')!;
    this.texScreenLoc = gl.getUniformLocation(this.texProg, 'u_screenMode')!;

    // Bind texture unit 0 once
    gl.useProgram(this.texProg);
    gl.uniform1i(texSamplerLoc, 0);
    gl.activeTexture(gl.TEXTURE0);

    this.solidRing = [];
    this.texRing = [];
    for (let i = 0; i < RING_SIZE; i++) {
      this.solidRing.push(createSolidSlot(gl));
      this.texRing.push(createTexSlot(gl));
    }

    this.activeProg = this.texProg;
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
  }

  syncAtlas(atlas: LoadedSkinAtlas | null): void {
    if (!atlas || atlas.image === this.atlasImageRef) return;
    const gl = this.gl;
    if (!this.atlasTex) this.atlasTex = gl.createTexture();
    if (!this.atlasTex) return;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.image);
    this.activeTex = this.atlasTex;
    this.atlasImageRef = atlas.image;
  }

  syncBackground(img: BackgroundImageSource | null): void {
    const gl = this.gl;
    if (!img) {
      if (this.bgTex) {
        if (this.activeTex === this.bgTex) this.activeTex = null;
        gl.deleteTexture(this.bgTex);
        this.bgTex = null;
      }
      this.bgImageRef = null;
      return;
    }
    if (img === this.bgImageRef) return;
    if (!this.bgTex) this.bgTex = gl.createTexture();
    if (!this.bgTex) return;
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    // WebGL2 supports NPOT mipmaps natively; avoids texture-cache thrashing when downscaling large BGs
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.activeTex = this.bgTex;
    this.bgImageRef = img;
  }

  get solidVertexCount(): number {
    return this.solidStage.count / SOLID_STRIDE_FLOATS;
  }

  get texVertexCount(): number {
    return this.texStage.count / TEX_STRIDE_FLOATS;
  }

  beginFrame(pixelW: number, pixelH: number): void {
    const gl = this.gl;
    this.ringSlot = (this.ringSlot + 1) % RING_SIZE;
    this.solidStage.clear();
    this.texStage.clear();
    this.drawCount = 0;
    this.lastSolidProj = null;
    this.lastTexProj = null;
    gl.viewport(0, 0, pixelW, pixelH);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private pushDraw(
    kind: 0 | 1,
    proj: Float32Array,
    useBgTex: boolean,
    screenBlend: boolean,
    opaque: boolean,
    firstVertex: number,
    vertexCount: number
  ): void {
    const idx = this.drawCount++;
    if (idx < this.drawQueue.length) {
      const cmd = this.drawQueue[idx];
      cmd.kind = kind;
      cmd.proj = proj;
      cmd.useBgTex = useBgTex;
      cmd.screenBlend = screenBlend;
      cmd.opaque = opaque;
      cmd.firstVertex = firstVertex;
      cmd.vertexCount = vertexCount;
    } else {
      this.drawQueue.push({
        kind,
        proj,
        useBgTex,
        screenBlend,
        opaque,
        firstVertex,
        vertexCount,
      });
    }
  }

  drawSolid(buf: FloatVertexBuffer, proj: Float32Array, opaque = false): void {
    if (buf.count === 0) return;
    const firstVertex = this.solidStage.count / SOLID_STRIDE_FLOATS;
    const vertexCount = buf.count / SOLID_STRIDE_FLOATS;
    this.solidStage.append(buf);
    this.pushDraw(0, proj, false, false, opaque, firstVertex, vertexCount);
  }

  drawTextured(
    buf: FloatVertexBuffer,
    proj: Float32Array,
    useBgTex: boolean,
    screenBlend = false,
    opaque = false
  ): void {
    if (buf.count === 0) return;
    const tex = useBgTex ? this.bgTex : this.atlasTex;
    if (!tex) return;
    const firstVertex = this.texStage.count / TEX_STRIDE_FLOATS;
    const vertexCount = buf.count / TEX_STRIDE_FLOATS;
    this.texStage.append(buf);
    this.pushDraw(1, proj, useBgTex, screenBlend, opaque, firstVertex, vertexCount);
  }

  private uploadWhole(slot: VboRingSlot, stage: FloatVertexBuffer): void {
    if (stage.count === 0) return;
    const gl = this.gl;
    const byteLen = stage.count * 4;
    const view = stage.data.subarray(0, stage.count);
    gl.bindBuffer(gl.ARRAY_BUFFER, slot.vbo);
    if (byteLen <= slot.capacity) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      return;
    }
    let nextCap = Math.max(slot.capacity * 2, INITIAL_VBO_BYTES);
    while (nextCap < byteLen) nextCap *= 2;
    gl.bufferData(gl.ARRAY_BUFFER, nextCap, gl.STREAM_DRAW);
    slot.capacity = nextCap;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
  }

  private setBlendMode(mode: 0 | 1 | 2): void {
    if (this.activeBlend === mode) return;
    const gl = this.gl;
    if (mode === 0) {
      gl.disable(gl.BLEND);
    } else {
      if (this.activeBlend <= 0) {
        gl.enable(gl.BLEND);
      }
      if (mode === 2) {
        // Exact Screen blend matching Metal texturedScreenPipeline:
        // RGB: src * 1 + dst * (1 - src) = src + dst - src*dst
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    }
    this.activeBlend = mode;
  }

  /**
   * Upload all staged solid + textured vertices in at most two VBO transfers,
   * then issue all queued drawArrays calls without any mid-pass bufferSubData.
   */
  flushFrame(): void {
    if (this.drawCount === 0) return;
    const gl = this.gl;
    const solidSlot = this.solidRing[this.ringSlot];
    const texSlot = this.texRing[this.ringSlot];

    // Upload both buffers once before issuing any draw calls in this frame
    if (this.solidStage.count > 0) {
      this.uploadWhole(solidSlot, this.solidStage);
    }
    if (this.texStage.count > 0) {
      this.uploadWhole(texSlot, this.texStage);
    }

    for (let i = 0; i < this.drawCount; i++) {
      const cmd = this.drawQueue[i];
      if (cmd.kind === 0) {
        this.setBlendMode(cmd.opaque ? 0 : 1);
        if (this.activeProg !== this.solidProg) {
          gl.useProgram(this.solidProg);
          this.activeProg = this.solidProg;
        }
        if (this.lastSolidProj !== cmd.proj) {
          gl.uniformMatrix4fv(this.solidProjLoc, false, cmd.proj);
          this.lastSolidProj = cmd.proj;
        }
        if (this.activeVao !== solidSlot.vao) {
          gl.bindVertexArray(solidSlot.vao);
          this.activeVao = solidSlot.vao;
        }
        gl.drawArrays(gl.TRIANGLES, cmd.firstVertex, cmd.vertexCount);
      } else {
        const tex = cmd.useBgTex ? this.bgTex : this.atlasTex;
        if (!tex) continue;
        this.setBlendMode(cmd.opaque ? 0 : cmd.screenBlend ? 2 : 1);
        if (this.activeProg !== this.texProg) {
          gl.useProgram(this.texProg);
          this.activeProg = this.texProg;
        }
        if (this.lastTexProj !== cmd.proj) {
          gl.uniformMatrix4fv(this.texProjLoc, false, cmd.proj);
          this.lastTexProj = cmd.proj;
        }
        const wantScreen = cmd.screenBlend ? 1 : 0;
        if (this.activeScreenMode !== wantScreen) {
          gl.uniform1i(this.texScreenLoc, wantScreen);
          this.activeScreenMode = wantScreen;
        }
        if (this.activeTex !== tex) {
          gl.bindTexture(gl.TEXTURE_2D, tex);
          this.activeTex = tex;
        }
        if (this.activeVao !== texSlot.vao) {
          gl.bindVertexArray(texSlot.vao);
          this.activeVao = texSlot.vao;
        }
        gl.drawArrays(gl.TRIANGLES, cmd.firstVertex, cmd.vertexCount);
      }
    }
  }

  dispose(): void {
    const gl = this.gl;
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);
    if (this.bgTex) gl.deleteTexture(this.bgTex);
    for (const slot of this.solidRing) {
      gl.deleteBuffer(slot.vbo);
      gl.deleteVertexArray(slot.vao);
    }
    for (const slot of this.texRing) {
      gl.deleteBuffer(slot.vbo);
      gl.deleteVertexArray(slot.vao);
    }
    gl.deleteProgram(this.solidProg);
    gl.deleteProgram(this.texProg);
    this.solidRing = [];
    this.texRing = [];
    this.drawQueue.length = 0;
    this.drawCount = 0;
    this.atlasTex = null;
    this.bgTex = null;
    this.atlasImageRef = null;
    this.bgImageRef = null;
  }
}
