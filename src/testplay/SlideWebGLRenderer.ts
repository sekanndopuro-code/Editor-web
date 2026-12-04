// WebGL2 renderer matching IPA's Metal SlideGameView.swift pipeline 1:1.
// Works on both HTMLCanvasElement (main thread) and OffscreenCanvas (Web Worker).
import { FloatVertexBuffer } from './SlideGeometry';
import type { LoadedSkinAtlas } from './SlideSkinAtlas';

export type RenderCanvasTarget = HTMLCanvasElement | OffscreenCanvas;
export type BackgroundImageSource = ImageBitmap | HTMLImageElement;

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

export class SlideWebGLRenderer {
  readonly gl: WebGL2RenderingContext;
  private solidProg: WebGLProgram;
  private texProg: WebGLProgram;
  private solidProjLoc: WebGLUniformLocation;
  private texProjLoc: WebGLUniformLocation;
  private texScreenLoc: WebGLUniformLocation;

  private solidVao: WebGLVertexArrayObject;
  private solidVbo: WebGLBuffer;
  private solidVboCapacity = 0; // bytes
  private texVao: WebGLVertexArrayObject;
  private texVbo: WebGLBuffer;
  private texVboCapacity = 0; // bytes

  private atlasTex: WebGLTexture | null = null;
  private atlasImageRef: ImageBitmap | HTMLImageElement | null = null;
  private bgTex: WebGLTexture | null = null;
  private bgImageRef: BackgroundImageSource | null = null;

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

    // Solid VAO: (x, y, r, g, b, a) = 24 bytes
    this.solidVao = gl.createVertexArray()!;
    this.solidVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.solidVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.solidVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);

    // Textured VAO: (x, y, u, v, r, g, b, a) = 32 bytes
    this.texVao = gl.createVertexArray()!;
    this.texVbo = gl.createBuffer()!;
    gl.bindVertexArray(this.texVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.texVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);

    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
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
    this.atlasImageRef = atlas.image;
  }

  syncBackground(img: BackgroundImageSource | null): void {
    const gl = this.gl;
    if (!img) {
      if (this.bgTex) {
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
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.bgImageRef = img;
  }

  beginFrame(pixelW: number, pixelH: number): void {
    const gl = this.gl;
    gl.viewport(0, 0, pixelW, pixelH);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private uploadVbo(
    vbo: WebGLBuffer,
    buf: FloatVertexBuffer,
    capacity: number
  ): number {
    const gl = this.gl;
    const byteLen = buf.count * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    if (byteLen > capacity) {
      let nextCap = capacity > 0 ? capacity * 2 : 65536;
      while (nextCap < byteLen) nextCap *= 2;
      gl.bufferData(gl.ARRAY_BUFFER, nextCap, gl.DYNAMIC_DRAW);
      capacity = nextCap;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.data.subarray(0, buf.count));
    return capacity;
  }

  drawSolid(buf: FloatVertexBuffer, proj: Float32Array): void {
    if (buf.count === 0) return;
    const gl = this.gl;
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.solidProg);
    gl.uniformMatrix4fv(this.solidProjLoc, false, proj);
    gl.bindVertexArray(this.solidVao);
    this.solidVboCapacity = this.uploadVbo(this.solidVbo, buf, this.solidVboCapacity);
    gl.drawArrays(gl.TRIANGLES, 0, buf.count / 6);
  }

  drawTextured(
    buf: FloatVertexBuffer,
    proj: Float32Array,
    useBgTex: boolean,
    screenBlend = false
  ): void {
    if (buf.count === 0) return;
    const tex = useBgTex ? this.bgTex : this.atlasTex;
    if (!tex) return;
    const gl = this.gl;
    if (screenBlend) {
      // Exact Screen blend matching Metal texturedScreenPipeline:
      // RGB: src * 1 + dst * (1 - src) = src + dst - src*dst
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    gl.useProgram(this.texProg);
    gl.uniformMatrix4fv(this.texProjLoc, false, proj);
    gl.uniform1i(this.texScreenLoc, screenBlend ? 1 : 0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(this.texVao);
    this.texVboCapacity = this.uploadVbo(this.texVbo, buf, this.texVboCapacity);
    gl.drawArrays(gl.TRIANGLES, 0, buf.count / 8);
  }

  dispose(): void {
    const gl = this.gl;
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);
    if (this.bgTex) gl.deleteTexture(this.bgTex);
    gl.deleteBuffer(this.solidVbo);
    gl.deleteBuffer(this.texVbo);
    gl.deleteVertexArray(this.solidVao);
    gl.deleteVertexArray(this.texVao);
    gl.deleteProgram(this.solidProg);
    gl.deleteProgram(this.texProg);
    this.atlasTex = null;
    this.bgTex = null;
    this.atlasImageRef = null;
    this.bgImageRef = null;
    this.solidVboCapacity = 0;
    this.texVboCapacity = 0;
  }
}
