// WebGL1 renderer (works on every mobile browser that has WebGL at all).
//
// Scene pass:  sky -> filled polygons (depth) -> thick anti-aliased lines
//              -> additive glow geometry.
// In wireframe mode the polygons are drawn nearly black, so they still fill
// the depth buffer and hide the lines behind them (hidden-line wireframe).
// Post pass:   bloom + the "hit" wave/blur/chromatic distortion.

import { Mat4, Vec3, cross, lookAt, mul, norm, perspective, sub } from "./math.js";
import { Sky } from "./sky.js";
import { LIN_STRIDE, Mesh, TRI_STRIDE } from "./mesh.js";

const LV = 11; // line vertex: pos3 other3 side1 rgb3 flag1
const AV = 7; // additive vertex: pos3 rgba4

const TRI_VS = `
attribute vec3 aPos; attribute vec3 aNormal; attribute vec4 aColor;
uniform mat4 uVP; uniform float uWire; uniform vec3 uFog; uniform float uFogK;
uniform vec3 uSunDir; uniform vec3 uLight; uniform vec3 uAmb; uniform float uMir;
varying vec3 vCol;
void main(){
  vec4 p = uVP*vec4(aPos.x,uMir > 0.0 ? -aPos.y : aPos.y,aPos.z,1.0);
  gl_Position = p;
  vec3 base = aColor.rgb; float e = aColor.a; vec3 col;
  if (uWire > 0.5) { col = base*(0.03 + e*0.2); }
  else {
    float d = max(dot(aNormal,uSunDir),0.0);
    float sky = aNormal.y*0.5+0.5;
    vec3 lit = uAmb + uLight*d + uAmb*sky*0.8;
    col = base*lit + base*e*1.25;
  }
  float f = 1.0-exp(-p.w*uFogK);
  vCol = mix(col,uFog,f);
  if (uMir > 0.0) vCol *= uMir*exp(-max(aPos.y,0.0)*0.16);
}`;
const TRI_FS = `precision mediump float; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol,1.0); }`;

const LINE_VS = `
attribute vec3 aPos; attribute vec3 aOther; attribute float aSide; attribute vec4 aColor;
uniform mat4 uVP; uniform vec2 uRes; uniform float uWidth; uniform float uWire; uniform float uFogK; uniform float uGain; uniform float uMir;
varying vec3 vCol; varying float vSide;
void main(){
  if (uWire < 0.5 && aColor.a < 0.5) { gl_Position = vec4(2.0,2.0,2.0,1.0); vCol = vec3(0.0); vSide = 0.0; return; }
  float my = uMir > 0.0 ? -1.0 : 1.0;
  vec4 a = uVP*vec4(aPos.x,aPos.y*my,aPos.z,1.0); vec4 b = uVP*vec4(aOther.x,aOther.y*my,aOther.z,1.0);
  float near = 0.2;
  if (a.w < near && b.w < near) { gl_Position = vec4(2.0,2.0,2.0,1.0); vCol = vec3(0.0); vSide = 0.0; return; }
  if (a.w < near) a = mix(b,a,(b.w-near)/(b.w-a.w));
  if (b.w < near) b = mix(a,b,(a.w-near)/(a.w-b.w));
  vec2 sa = a.xy/a.w*uRes; vec2 sb = b.xy/b.w*uRes;
  vec2 d = sb-sa; float l = length(d); d = l > 1e-4 ? d/l : vec2(1.0,0.0);
  vec2 n = vec2(-d.y,d.x);
  float o = sign(aSide);
  float w = uWidth*clamp(60.0/a.w,0.55,1.25);
  a.xy += n*o*w/uRes*a.w*2.0;
  a.z -= 0.0006*a.w;
  gl_Position = a;
  vSide = abs(aSide) > 1.5 ? -o : o;
  float f = exp(-a.w*uFogK);
  vCol = aColor.rgb*uGain*f;
  if (uMir > 0.0) vCol *= uMir*exp(-max(aPos.y,0.0)*0.16);
}`;
const LINE_FS = `precision mediump float; varying vec3 vCol; varying float vSide;
void main(){ float a = 1.0-smoothstep(0.45,1.0,abs(vSide)); gl_FragColor = vec4(vCol,a); }`;

const ADD_VS = `
attribute vec3 aPos; attribute vec4 aColor; uniform mat4 uVP; uniform float uFogK; uniform float uMir; varying vec3 vCol;
void main(){ vec4 p = uVP*vec4(aPos.x,uMir > 0.0 ? -aPos.y : aPos.y,aPos.z,1.0); gl_Position = p; vCol = aColor.rgb*aColor.a*exp(-p.w*uFogK*0.6);
  if (uMir > 0.0) vCol *= uMir*exp(-max(aPos.y,0.0)*0.16)*step(0.1,aPos.y); }`;
const ADD_FS = `precision mediump float; varying vec3 vCol; void main(){ gl_FragColor = vec4(vCol,1.0); }`;

const QUAD_VS = `attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const SKY_FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv; uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uFwd; uniform vec2 uTan; uniform float uWire; uniform float uTime;
uniform vec3 uHz; uniform vec3 uMg; uniform vec3 uInd; uniform vec3 uTop; uniform vec3 uSunA; uniform vec3 uSunB; uniform vec3 uGlow;
uniform float uSunEl; uniform float uMoonEl; uniform float uStars; uniform float uDay; uniform float uBand;
float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
float hash2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float ridge(float az){
  float x = (az/6.2831853+0.5)*88.0; float i = floor(x); float f = fract(x);
  float h = mix(hash(mod(i,88.0)),hash(mod(i+1.0,88.0)),f)*0.06;
  x = (az/6.2831853+0.5)*30.0; i = floor(x); f = fract(x);
  h += mix(hash(mod(i,30.0)+200.0),hash(mod(i+1.0,30.0)+200.0),f)*0.075;
  return h + 0.004;
}
void main(){
  vec2 s = vUv*2.0-1.0;
  vec3 d = normalize(uFwd + uRight*s.x*uTan.x + uUp*s.y*uTan.y);
  float az = atan(d.x,d.z); float el = asin(clamp(d.y,-1.0,1.0));
  float sunR = 0.235;
  // offsets from the sun and moon in their own tangent planes, so they stay round high up
  float cs = cos(uSunEl); float sn = sin(uSunEl);
  vec2 sp = vec2(d.x, d.y*cs-d.z*sn); float r = d.y*sn+d.z*cs > 0.0 ? length(sp) : 2.0;
  float cm = cos(uMoonEl); float sm = sin(uMoonEl);
  float mz = d.z*0.97-d.x*0.243;
  vec2 mp = vec2(d.x*0.97+d.z*0.243, d.y*cm-mz*sm); float mr = d.y*sm+mz*cm > 0.0 ? length(mp) : 2.0;
  float moon = (1.0-smoothstep(0.096,0.1,mr))*smoothstep(0.086,0.092,length(mp-vec2(0.045,0.03)));
  float rd = ridge(az);
  float band = fract(sp.y*34.0);
  float cut = (1.0-smoothstep(-0.2,0.11,sp.y))*0.85*(1.0-min(1.0,uDay*1.2));
  float inSun = step(r,sunR)*step(cut,band);
  vec3 col;
  if (uBand > 0.0) {
    float k = clamp(1.0-el/uBand,0.0,1.0);
    col = el < 0.0 ? uHz*exp(el*40.0)*0.25 : uHz*k*sqrt(k);
  } else if (el < 0.0) {
    col = uHz*exp(-abs(az)*2.6)*exp(el*16.0)*0.28;
  } else {
    col = mix(uHz,uMg,smoothstep(0.0,0.28,el));
    col = mix(col,uInd,smoothstep(0.2,0.7,el));
    col = mix(col,uTop,smoothstep(0.6,1.4,el));
    col *= mix(0.55 + 0.45*exp(-abs(az)*0.9), 0.85, uDay);
    if (el > 0.2) { vec2 g = floor(vec2(az*240.0,el*240.0)); col += vec3(0.8,0.85,1.0)*step(1.0-0.006*uStars,hash2(g))*min(uStars,1.0)*smoothstep(0.2,0.6,el)*(0.6+0.4*sin(uTime*2.0+g.x)); }
    col += uGlow*exp(-max(r,sunR)*4.0)*(r < sunR ? mix(0.3,1.0,uWire) : 1.0); // flat inside the disc: no hot spot
    vec3 sunc = mix(uSunA,uSunB,clamp(sp.y/sunR*0.5+0.55,0.0,1.0));
    float disc = 1.0-uWire; // wireframe has the same air, but no sun or moon in it
    col = mix(col,sunc*0.95,inSun*disc);
    col += vec3(0.12,0.17,0.3)*exp(-mr*5.0)*step(0.0,uMoonEl)*disc;
    col = mix(col,vec3(0.86,0.93,1.0),moon*disc);
    if (el < rd) col = mix(uInd*0.25,uMg*0.27,el/rd*mix(exp(-abs(az)*1.2),0.8,uDay));
  }
  gl_FragColor = vec4(col,0.0); // alpha 0 marks sky for the bloom pass
}`;

const BRIGHT_FS = `precision mediump float; varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uPx; uniform vec2 uThresh; uniform float uSkyGain;
void main(){
  vec4 t = texture2D(uTex,vUv+uPx*vec2(-1.0,-1.0)) + texture2D(uTex,vUv+uPx*vec2(1.0,-1.0))
         + texture2D(uTex,vUv+uPx*vec2(-1.0,1.0)) + texture2D(uTex,vUv+uPx*vec2(1.0,1.0));
  t *= 0.25; vec3 c = t.rgb; float m = max(c.r,max(c.g,c.b));
  float th = mix(uThresh.x,uThresh.y,t.a); // sky, geometry
  gl_FragColor = vec4(c*smoothstep(th,th+0.5,m)*mix(uSkyGain,1.0,t.a),1.0);
}`;
const BLUR_FS = `precision mediump float; varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir;
void main(){
  vec3 c = texture2D(uTex,vUv).rgb*0.227;
  c += (texture2D(uTex,vUv+uDir*1.385).rgb + texture2D(uTex,vUv-uDir*1.385).rgb)*0.316;
  c += (texture2D(uTex,vUv+uDir*3.231).rgb + texture2D(uTex,vUv-uDir*3.231).rgb)*0.070;
  gl_FragColor = vec4(c,1.0);
}`;
const FINAL_FS = `precision mediump float; varying vec2 vUv; uniform sampler2D uScene; uniform sampler2D uBloom;
uniform float uHit; uniform float uTime; uniform float uBloomK; uniform float uFlash; uniform vec2 uPx; uniform vec3 uTint;
void main(){
  float h = uHit; vec2 uv = vUv;
  uv.x += (sin(uv.y*31.0+uTime*15.0)*0.017 + sin(uv.y*8.0-uTime*7.0)*0.012)*h;
  uv.y += cos(uv.x*24.0+uTime*12.0)*0.014*h;
  vec2 off = (uv-0.5)*0.045*h; vec2 br = uPx*(1.0+11.0*h)*step(0.004,h);
  vec3 c = texture2D(uScene,uv).rgb;
  vec3 b = texture2D(uScene,uv+br*vec2(1.0,0.6)).rgb + texture2D(uScene,uv+br*vec2(-0.6,1.0)).rgb
         + texture2D(uScene,uv+br*vec2(-1.0,-0.6)).rgb + texture2D(uScene,uv+br*vec2(0.6,-1.0)).rgb;
  c = mix(c,(c+b)/5.0,clamp(h*3.0,0.0,1.0));
  c.r = mix(c.r,texture2D(uScene,uv+off).r,0.7*clamp(h*2.0,0.0,1.0));
  c.b = mix(c.b,texture2D(uScene,uv-off).b,0.7*clamp(h*2.0,0.0,1.0));
  vec3 bl = texture2D(uBloom,uv).rgb;
  c += bl*(uBloomK + h*1.2);
  c += uTint*h*0.26*(0.3+length(vUv-0.5));
  c += vec3(uFlash);
  float v = length(vUv-0.5); c *= 1.0 - v*v*0.55;
  gl_FragColor = vec4(c,1.0);
}`;

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

export interface Camera { eye: Vec3; target: Vec3; up: Vec3; fov: number; fogScale: number; near?: number }

const EAST: Vec3 = [1, 0, 0], NORTH: Vec3 = [0, 0, 1];

/** gloss: how strongly the floor mirrors what stands on it (0 = not at all). */
export interface FrameParams { gloss?: number; wire: boolean; hit: number; flash: number; time: number; tint: Vec3; sky: Sky }

class Prog {
  p: WebGLProgram;
  private u = new Map<string, WebGLUniformLocation | null>();
  private a = new Map<string, number>();
  constructor(private gl: WebGLRenderingContext, vs: string, fs: string) {
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(s));
      return s;
    };
    this.p = gl.createProgram()!;
    gl.attachShader(this.p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(this.p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(this.p);
    if (!gl.getProgramParameter(this.p, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(this.p));
  }
  loc(n: string) {
    if (!this.u.has(n)) this.u.set(n, this.gl.getUniformLocation(this.p, n));
    return this.u.get(n)!;
  }
  attr(n: string) {
    if (!this.a.has(n)) this.a.set(n, this.gl.getAttribLocation(this.p, n));
    return this.a.get(n)!;
  }
}

/** Growable float buffer for per-frame geometry. */
class Dyn {
  data = new Float32Array(1 << 16);
  n = 0;
  need(k: number) {
    if (this.n + k > this.data.length) {
      const d = new Float32Array(Math.max(this.data.length * 2, this.n + k));
      d.set(this.data.subarray(0, this.n));
      this.data = d;
    }
  }
}

function expandLines(src: ArrayLike<number>, dst: Float32Array, o: number, m?: Mat4, gain = 1): number {
  for (let i = 0; i < src.length; i += LIN_STRIDE) {
    let ax = src[i], ay = src[i + 1], az = src[i + 2], bx = src[i + 3], by = src[i + 4], bz = src[i + 5];
    if (m) {
      const tx = m[0] * ax + m[4] * ay + m[8] * az + m[12], ty = m[1] * ax + m[5] * ay + m[9] * az + m[13], tz = m[2] * ax + m[6] * ay + m[10] * az + m[14];
      const ux = m[0] * bx + m[4] * by + m[8] * bz + m[12], uy = m[1] * bx + m[5] * by + m[9] * bz + m[13], uz = m[2] * bx + m[6] * by + m[10] * bz + m[14];
      ax = tx; ay = ty; az = tz; bx = ux; by = uy; bz = uz;
    }
    const r = src[i + 6] * gain, g = src[i + 7] * gain, b = src[i + 8] * gain, f = src[i + 9];
    // two triangles: A+, A-, B+ / B+, A-, B-   (B vertices carry |side| = 2)
    const put = (atA: boolean, s: number) => {
      if (atA) { dst[o] = ax; dst[o + 1] = ay; dst[o + 2] = az; dst[o + 3] = bx; dst[o + 4] = by; dst[o + 5] = bz; dst[o + 6] = s; }
      else { dst[o] = bx; dst[o + 1] = by; dst[o + 2] = bz; dst[o + 3] = ax; dst[o + 4] = ay; dst[o + 5] = az; dst[o + 6] = -2 * s; }
      dst[o + 7] = r; dst[o + 8] = g; dst[o + 9] = b; dst[o + 10] = f;
      o += LV;
    };
    put(true, 1); put(true, -1); put(false, 1);
    put(false, 1); put(true, -1); put(false, -1);
  }
  return o;
}

export class Renderer {
  gl: WebGLRenderingContext;
  private pTri!: Prog; private pLine!: Prog; private pAdd!: Prog; private pSky!: Prog; private pBright!: Prog; private pBlur!: Prog; private pFinal!: Prog;
  private quad!: WebGLBuffer;
  private sTri!: WebGLBuffer; private sTriN = 0;
  private sLin!: WebGLBuffer; private sLinN = 0;
  private dTriBuf!: WebGLBuffer; private dLinBuf!: WebGLBuffer; private dAddBuf!: WebGLBuffer;
  private dTri = new Dyn(); private dLin = new Dyn(); private dAdd = new Dyn();
  private scene!: Target; private depth: WebGLRenderbuffer | null = null;
  private bA!: Target; private bB!: Target;
  width = 1; height = 1;
  scale = 1.5;
  vp: Mat4 = new Float32Array(16);
  camRight: Vec3 = [1, 0, 0]; camUp: Vec3 = [0, 1, 0]; camFwd: Vec3 = [0, 0, 1];
  private slow = 0;

  constructor(public canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" }) as WebGLRenderingContext | null;
    if (!gl) throw new Error("WebGL is not available in this browser");
    this.gl = gl;
    this.scale = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    this.init();
    // phones drop the GL context when the browser is in the background for long
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.scene = this.bA = this.bB = undefined as unknown as Target;
      this.depth = null;
      this.width = 0;
      this.init();
      if (this.stat) this.setStatic(this.stat);
    });
  }

  private lost = false;
  private stat: Mesh | null = null;

  /** Create every GL object; runs again after a lost context comes back. */
  private init() {
    const gl = this.gl;
    this.pTri = new Prog(gl, TRI_VS, TRI_FS);
    this.pLine = new Prog(gl, LINE_VS, LINE_FS);
    this.pAdd = new Prog(gl, ADD_VS, ADD_FS);
    this.pSky = new Prog(gl, QUAD_VS, SKY_FS);
    this.pBright = new Prog(gl, QUAD_VS, BRIGHT_FS);
    this.pBlur = new Prog(gl, QUAD_VS, BLUR_FS);
    this.pFinal = new Prog(gl, QUAD_VS, FINAL_FS);
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    this.sTri = gl.createBuffer()!; this.sLin = gl.createBuffer()!;
    this.dTriBuf = gl.createBuffer()!; this.dLinBuf = gl.createBuffer()!; this.dAddBuf = gl.createBuffer()!;
    this.resize();
  }

  /**
   * Called with every frame time: drops the internal resolution when frames keep
   * being slow, and puts it back if that did not help (a phone in low-power mode
   * is capped at 30 fps however little there is to draw).
   */
  perf(dt: number) {
    if (this.pinned) return;
    this.avg += (dt - this.avg) * 0.05;
    if (this.trial > 0) {
      if (--this.trial === 0 && this.before < 0.037 && this.avg > this.before * 0.9) {
        this.pinned = true;
        this.setScale(this.scale + 0.5);
      }
      return;
    }
    this.slow = dt > 0.03 ? this.slow + 1 : Math.max(0, this.slow - 0.25);
    if (this.slow > 45 && this.scale > 1) {
      this.slow = 0;
      this.before = this.avg;
      this.trial = 90;
      this.setScale(Math.max(1, this.scale - 0.5));
    }
  }
  private avg = 0.016; private before = 0; private trial = 0; private pinned = false;
  private setScale(s: number) { this.scale = s; this.width = 0; this.resize(); }

  resize() {
    if (this.lost) return;
    const gl = this.gl, c = this.canvas;
    const w = Math.max(2, Math.floor(c.clientWidth * this.scale)), h = Math.max(2, Math.floor(c.clientHeight * this.scale));
    if (w === this.width && h === this.height) return;
    this.width = c.width = w; this.height = c.height = h;
    const mk = (tw: number, th: number, old?: Target): Target => {
      if (old) { gl.deleteFramebuffer(old.fb); gl.deleteTexture(old.tex); }
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { fb, tex, w: tw, h: th };
    };
    this.scene = mk(w, h, this.scene);
    if (this.depth) gl.deleteRenderbuffer(this.depth);
    this.depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    const bw = Math.max(2, Math.floor(c.clientWidth / 2.5)), bh = Math.max(2, Math.floor(c.clientHeight / 2.5));
    this.bA = mk(bw, bh, this.bA);
    this.bB = mk(bw, bh, this.bB);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Upload geometry that stays put for the whole level. */
  setStatic(m: Mesh) {
    this.stat = m;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sTri);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.tri), gl.STATIC_DRAW);
    this.sTriN = m.tri.length / TRI_STRIDE;
    const segs = m.lin.length / LIN_STRIDE;
    const l = new Float32Array(segs * 6 * LV);
    expandLines(m.lin, l, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sLin);
    gl.bufferData(gl.ARRAY_BUFFER, l, gl.STATIC_DRAW);
    this.sLinN = segs * 6;
  }

  begin() { this.dTri.n = 0; this.dLin.n = 0; this.dAdd.n = 0; }

  /** Queue a mesh for this frame, transformed by m. */
  mesh(mesh: Mesh, m: Mat4, lineGain = 1, emisAdd = 0) {
    const t = mesh.tri, d = this.dTri;
    d.need(t.length);
    const o = d.data;
    let n = d.n;
    for (let i = 0; i < t.length; i += TRI_STRIDE) {
      const x = t[i], y = t[i + 1], z = t[i + 2], nx = t[i + 3], ny = t[i + 4], nz = t[i + 5];
      o[n] = m[0] * x + m[4] * y + m[8] * z + m[12];
      o[n + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      o[n + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      let wx = m[0] * nx + m[4] * ny + m[8] * nz, wy = m[1] * nx + m[5] * ny + m[9] * nz, wz = m[2] * nx + m[6] * ny + m[10] * nz;
      const l = Math.hypot(wx, wy, wz) || 1;
      o[n + 3] = wx / l; o[n + 4] = wy / l; o[n + 5] = wz / l;
      o[n + 6] = t[i + 6]; o[n + 7] = t[i + 7]; o[n + 8] = t[i + 8]; o[n + 9] = t[i + 9] + emisAdd;
      n += TRI_STRIDE;
    }
    d.n = n;
    const dl = this.dLin;
    dl.need((mesh.lin.length / LIN_STRIDE) * 6 * LV);
    dl.n = expandLines(mesh.lin, dl.data, dl.n, m, lineGain);
  }

  /** One lit triangle in world space. */
  tri(a: Vec3, b: Vec3, c: Vec3, col: Vec3, emis: number) {
    const d = this.dTri;
    d.need(30);
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
    for (const p of [a, b, c]) {
      d.data.set([p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], emis], d.n);
      d.n += TRI_STRIDE;
    }
  }

  private one = new Float32Array(LIN_STRIDE);
  line(a: Vec3, b: Vec3, col: Vec3, gain = 1, always = true) {
    const s = this.one;
    s[0] = a[0]; s[1] = a[1]; s[2] = a[2]; s[3] = b[0]; s[4] = b[1]; s[5] = b[2];
    s[6] = col[0]; s[7] = col[1]; s[8] = col[2]; s[9] = always ? 1 : 0;
    const dl = this.dLin;
    dl.need(6 * LV);
    dl.n = expandLines(s, dl.data, dl.n, undefined, gain);
  }

  /** Additive (glow) triangle. */
  addTri(a: Vec3, b: Vec3, c: Vec3, col: Vec3, alpha: number) {
    const d = this.dAdd;
    d.need(3 * AV);
    for (const p of [a, b, c]) {
      const o = d.data, n = d.n;
      o[n] = p[0]; o[n + 1] = p[1]; o[n + 2] = p[2]; o[n + 3] = col[0]; o[n + 4] = col[1]; o[n + 5] = col[2]; o[n + 6] = alpha;
      d.n += AV;
    }
  }
  addQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, col: Vec3, alpha: number) {
    this.addTri(a, b, c, col, alpha);
    this.addTri(a, c, d, col, alpha);
  }
  /** Camera-facing round glow, brightest in the middle and fading to nothing at the rim. */
  glow(x: number, y: number, z: number, size: number, col: Vec3, alpha: number, r = this.camRight, u = this.camUp) {
    const N = 16, d = this.dAdd;
    d.need(N * 9 * AV);
    const o = d.data;
    const put = (a: number, k: number, al: number) => {
      const c = Math.cos(a) * size * k, s = Math.sin(a) * size * k, n = d.n;
      o[n] = x + r[0] * c + u[0] * s; o[n + 1] = y + r[1] * c + u[1] * s; o[n + 2] = z + r[2] * c + u[2] * s;
      o[n + 3] = col[0]; o[n + 4] = col[1]; o[n + 5] = col[2]; o[n + 6] = al;
      d.n += AV;
    };
    const mid = alpha * 0.3; // two rings, so it falls off softly rather than as a cone
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, b = ((i + 1) / N) * Math.PI * 2;
      put(0, 0, alpha); put(a, 0.5, mid); put(b, 0.5, mid);
      put(a, 0.5, mid); put(a, 1, 0); put(b, 1, 0);
      put(a, 0.5, mid); put(b, 1, 0); put(b, 0.5, mid);
    }
  }
  /** The same glow lying on the ground: light spilt from something above it. */
  pool(x: number, z: number, size: number, col: Vec3, alpha: number) { this.glow(x, 0.05, z, size, col, alpha, EAST, NORTH); }
  /** Camera-facing glow square: the sparks. */
  sprite(x: number, y: number, z: number, size: number, col: Vec3, alpha: number) {
    const r = this.camRight, u = this.camUp;
    const rx = r[0] * size, ry = r[1] * size, rz = r[2] * size, ux = u[0] * size, uy = u[1] * size, uz = u[2] * size;
    this.addQuad(
      [x - rx - ux, y - ry - uy, z - rz - uz], [x + rx - ux, y + ry - uy, z + rz - uz],
      [x + rx + ux, y + ry + uy, z + rz + uz], [x - rx + ux, y - ry + uy, z - rz + uz], col, alpha,
    );
  }

  /** Set the camera; must be called before queueing sprites. */
  setCamera(cam: Camera) {
    const aspect = this.width / this.height;
    const fwd = norm(sub(cam.target, cam.eye));
    const right = norm(cross(fwd, cam.up));
    this.camFwd = fwd; this.camRight = right; this.camUp = cross(right, fwd);
    this.fov = cam.fov; this.fogScale = cam.fogScale;
    mul(perspective(cam.fov, aspect, cam.near ?? 0.4, 2400), lookAt(cam.eye, cam.target, cam.up), this.vp);
  }
  private fov = 1; private fogScale = 1;

  private bind(p: Prog, buf: WebGLBuffer, layout: [string, number][], stride: number) {
    const gl = this.gl;
    gl.useProgram(p.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    let off = 0;
    for (const [name, size] of layout) {
      const loc = p.attr(name);
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); }
      off += size;
    }
  }
  private fsq(p: Prog) {
    const gl = this.gl;
    this.bind(p, this.quad, [["aPos", 2]], 2);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  render(fp: FrameParams) {
    if (this.lost) return;
    const gl = this.gl;
    const wire = fp.wire ? 1 : 0;
    const fogK = 0.0024 * this.fogScale;
    const fog = fp.sky.fog;
    const sky = fp.sky;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fb);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // sky
    gl.depthMask(false);
    gl.useProgram(this.pSky.p);
    const th = Math.tan(this.fov / 2);
    gl.uniform3fv(this.pSky.loc("uRight"), this.camRight);
    gl.uniform3fv(this.pSky.loc("uUp"), this.camUp);
    gl.uniform3fv(this.pSky.loc("uFwd"), this.camFwd);
    gl.uniform2f(this.pSky.loc("uTan"), (th * this.width) / this.height, th);
    gl.uniform1f(this.pSky.loc("uWire"), wire);
    gl.uniform1f(this.pSky.loc("uTime"), fp.time % (Math.PI * 2));
    const v3 = (n: string, v: Vec3) => gl.uniform3fv(this.pSky.loc(n), v), f1 = (n: string, v: number) => gl.uniform1f(this.pSky.loc(n), v);
    v3("uHz", sky.hz); v3("uMg", sky.mg); v3("uInd", sky.ind); v3("uTop", sky.top);
    v3("uSunA", sky.sunA); v3("uSunB", sky.sunB); v3("uGlow", sky.glow);
    f1("uSunEl", sky.sunEl); f1("uMoonEl", sky.moonEl); f1("uStars", sky.stars); f1("uDay", sky.day); f1("uBand", sky.band);
    this.fsq(this.pSky);

    // everything once upside down under a black floor, then again for real on top
    const geometry = (mirror: number) => {
    // filled polygons
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    const triLayout: [string, number][] = [["aPos", 3], ["aNormal", 3], ["aColor", 4]];
    gl.useProgram(this.pTri.p);
    gl.uniformMatrix4fv(this.pTri.loc("uVP"), false, this.vp);
    gl.uniform1f(this.pTri.loc("uWire"), wire);
    gl.uniform1f(this.pTri.loc("uMir"), mirror);
    gl.uniform3fv(this.pTri.loc("uFog"), fog);
    gl.uniform3fv(this.pTri.loc("uSunDir"), norm([0.12, 0.3 + Math.max(0, sky.sunEl) * 0.9, 0.92]));
    gl.uniform3fv(this.pTri.loc("uLight"), sky.light);
    gl.uniform3fv(this.pTri.loc("uAmb"), sky.amb);
    gl.uniform1f(this.pTri.loc("uFogK"), fogK);
    if (this.sTriN) { this.bind(this.pTri, this.sTri, triLayout, TRI_STRIDE); gl.drawArrays(gl.TRIANGLES, 0, this.sTriN); }
    if (this.dTri.n) {
      this.bind(this.pTri, this.dTriBuf, triLayout, TRI_STRIDE);
      gl.bufferData(gl.ARRAY_BUFFER, this.dTri.data.subarray(0, this.dTri.n), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, this.dTri.n / TRI_STRIDE);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    // lines
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const linLayout: [string, number][] = [["aPos", 3], ["aOther", 3], ["aSide", 1], ["aColor", 4]];
    gl.useProgram(this.pLine.p);
    gl.uniformMatrix4fv(this.pLine.loc("uVP"), false, this.vp);
    gl.uniform2f(this.pLine.loc("uRes"), this.width, this.height);
    gl.uniform1f(this.pLine.loc("uWidth"), (fp.wire ? 1.5 : 1.25) * this.scale);
    gl.uniform1f(this.pLine.loc("uWire"), wire);
    gl.uniform1f(this.pLine.loc("uMir"), mirror);
    gl.uniform1f(this.pLine.loc("uFogK"), fogK);
    gl.uniform1f(this.pLine.loc("uGain"), fp.wire ? 1.25 : 1.0);
    if (this.sLinN) { this.bind(this.pLine, this.sLin, linLayout, LV); gl.drawArrays(gl.TRIANGLES, 0, this.sLinN); }
    if (this.dLin.n) {
      this.bind(this.pLine, this.dLinBuf, linLayout, LV);
      gl.bufferData(gl.ARRAY_BUFFER, this.dLin.data.subarray(0, this.dLin.n), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, this.dLin.n / LV);
    }

    // additive glow
    if (this.dAdd.n) {
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.pAdd.p);
      gl.uniformMatrix4fv(this.pAdd.loc("uVP"), false, this.vp);
      gl.uniform1f(this.pAdd.loc("uFogK"), fogK);
      gl.uniform1f(this.pAdd.loc("uMir"), mirror);
      this.bind(this.pAdd, this.dAddBuf, [["aPos", 3], ["aColor", 4]], AV);
      gl.bufferData(gl.ARRAY_BUFFER, this.dAdd.data.subarray(0, this.dAdd.n), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, this.dAdd.n / AV);
    }
    gl.disable(gl.BLEND);
    };
    if (fp.gloss && this.scale > 1) { // a device that had to drop its resolution goes without
      geometry(fp.gloss);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    geometry(0);
    gl.disable(gl.DEPTH_TEST);

    // bloom
    const pass = (p: Prog, src: WebGLTexture, dst: Target | null, set: () => void) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
      gl.viewport(0, 0, dst ? dst.w : this.width, dst ? dst.h : this.height);
      gl.useProgram(p.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src);
      set();
      this.fsq(p);
    };
    pass(this.pBright, this.scene.tex, this.bA, () => {
      gl.uniform1i(this.pBright.loc("uTex"), 0);
      gl.uniform2f(this.pBright.loc("uPx"), 1 / this.width, 1 / this.height);
      const th = 0.66 + sky.day * 0.2;
      gl.uniform2f(this.pBright.loc("uThresh"), th, fp.wire ? 0.18 : th);
      gl.uniform1f(this.pBright.loc("uSkyGain"), fp.wire ? 0.7 / 1.5 : 1); // undo the stronger wireframe bloom
    });
    for (const k of [1, 2.2]) {
      pass(this.pBlur, this.bA.tex, this.bB, () => { gl.uniform1i(this.pBlur.loc("uTex"), 0); gl.uniform2f(this.pBlur.loc("uDir"), k / this.bA.w, 0); });
      pass(this.pBlur, this.bB.tex, this.bA, () => { gl.uniform1i(this.pBlur.loc("uTex"), 0); gl.uniform2f(this.pBlur.loc("uDir"), 0, k / this.bA.h); });
    }
    pass(this.pFinal, this.scene.tex, null, () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bA.tex);
      gl.activeTexture(gl.TEXTURE0);
      const f = this.pFinal;
      gl.uniform1i(f.loc("uScene"), 0);
      gl.uniform1i(f.loc("uBloom"), 1);
      gl.uniform1f(f.loc("uHit"), fp.hit);
      gl.uniform1f(f.loc("uTime"), fp.time % (Math.PI * 2));
      gl.uniform1f(f.loc("uBloomK"), fp.wire ? 1.5 : 0.7);
      gl.uniform1f(f.loc("uFlash"), fp.flash);
      gl.uniform2f(f.loc("uPx"), 1 / this.width, 1 / this.height);
      gl.uniform3fv(f.loc("uTint"), fp.tint);
    });
  }
}
