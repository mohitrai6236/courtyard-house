// Courtyard house: walk through it with arrows, W A S D, the on-screen controller, touch or a gamepad.
// Plan coordinates used everywhere: x = east, y = north, in metres. The front door faces south. In three.js that is (x, height, -y).
import * as THREE from 'three';

const $ = (s) => document.querySelector(s);
const ROOMS = {
  1: { name: 'Living room', box: [0, 0, 6, 6], spot: [5.1, 4.55], look: [1.2, 2.2], tint: '#a9b39a' },
  2: { name: 'Entrance hall', box: [6, 0, 10, 4.5], spot: [8, 0.95], look: [8, 6], tint: '#d9a58c' },
  3: { name: 'Kitchen and dining', box: [10, 0, 16, 6], spot: [10.65, 5.45], look: [14.6, 1.9], tint: '#7f9685' },
  4: { name: 'Courtyard', box: [6, 4.5, 10, 8], spot: [9.05, 5.2], look: [6.9, 7.2], tint: '#c4795a' },
  5: { name: 'Bedroom 1', box: [0, 6, 6, 12], spot: [4.75, 7.1], look: [1.9, 11], tint: '#8fa6b2' },
  6: { name: 'Bedroom 2', box: [10, 6, 16, 12], spot: [11.3, 7.2], look: [14.3, 11], tint: '#d9ac62' },
  7: { name: 'Passage', box: [6, 8, 10, 9.2], spot: [8.9, 8.6], look: [6.6, 7.2], tint: '#c9c2b4' },
  8: { name: 'Bathroom', box: [6, 9.2, 10, 12], spot: [7.2, 10.3], look: [9.4, 11.15], tint: '#7fb3ad' },
  9: { name: 'Pool deck', box: [16.1, 0.6, 20.9, 10.6], spot: [17.2, 4.9], look: [20, 8.6], tint: '#8fcfd2' },
  0: { name: 'Front garden', box: [-2.4, -5.4, 21.2, 0], spot: [8, -4.7], look: [8, 3], tint: '#a9bf7c' },
};
const TOUR = [2, 1, 5, 7, 8, 4, 3, 6, 3, 9, 0];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = matchMedia('(pointer: coarse)').matches;

// ------------------------------------------------------------------ loading
async function stream(tick) {                                 // house.bin arrives bit by bit; read(n) waits for the next n bytes
  let body; if (window.HOUSE_FILES) { const s = atob(document.getElementById('house.bin').textContent.trim()), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); body = new Blob([a]).stream(); }   // single-file version: the data sits in the page
  else { const r = await fetch(document.querySelector('link[as=fetch]')?.href || 'house.bin'); if (!r.ok) throw new Error('house.bin ' + r.status); body = r.body; }
  const rd = body.pipeThrough(new TransformStream({ transform(c, k) { tick(c.length); k.enqueue(c); } })).pipeThrough(new DecompressionStream('gzip')).getReader(); let have = [], n = 0;
  return async (want) => {
    while (n < want) { const { done, value } = await rd.read(); if (done) throw new Error('house.bin ended early'); have.push(value); n += value.length; }
    const a = new Uint8Array(want); let o = 0; while (o < want) { const h = have[0], k = Math.min(h.length, want - o); a.set(k === h.length ? h : h.subarray(0, k), o); o += k; if (k === h.length) have.shift(); else have[0] = h.subarray(k); } n -= want; return a;
  };
}

// ------------------------------------------------------------------ shaders
const COMMON = /* glsl */`
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for(int i=0;i<4;i++){ s += a*vnoise(p); p = p*2.07+3.1; a *= .5; } return s; }
vec3 unlight(vec3 t){ return t*t*RNG; }`;
const MIRROR = 'uniform samplerCube env; vec3 mirror(vec3 r, float l){ vec3 c = textureLod(env, r, l).rgb; return c*c*8.; }\n';
const VERT = /* glsl */`
#ifdef LM
attribute vec2 uv1; varying vec2 vL2;
#else
attribute vec3 light; varying vec3 vL;
#ifdef DOOR
attribute vec3 lightShut; uniform float open;
#endif
#endif
#ifdef SWAY
uniform float time;
#endif
varying vec2 vU; varying vec3 vN, vW;
void main(){
  vU = uv; vec4 p = vec4(position, 1.); vec3 n = normal;
  #ifdef USE_INSTANCING
  p = instanceMatrix*p; n = mat3(instanceMatrix)*n;
  #endif
  p = modelMatrix*p;
  #ifdef SWAY
  float w = sin(time*1.1+p.x*.7+p.z*.5)+.5*sin(time*2.7+p.x*2.3+p.y*1.9); p.xz += vec2(w, w*.6)*.0075*max(0., p.y-.25)*SWAY;
  #endif
  vN = mat3(modelMatrix)*n; vW = p.xyz;
  #ifdef LM
  vL2 = uv1;
  #else
  vL = light*light*RNG;
  #ifdef DOOR
  vL = mix(lightShut*lightShut*RNG, vL, open);
  #endif
  #endif
  gl_Position = projectionMatrix*viewMatrix*p;
}`;
const FRAG = /* glsl */`
${COMMON}
varying vec2 vU; varying vec3 vN, vW;
#ifdef LM
uniform sampler2D lm, lmB; varying vec2 vL2;
#else
varying vec3 vL;
#endif
uniform sampler2D map, nor, orm; ${MIRROR} uniform vec3 tint, ePos, eMin, eMax, fogCol; uniform float rough, ns, lift, boxed, time, fogK;
vec3 bent(vec3 n){                                             // surface relief without stored tangents
  vec3 q0 = dFdx(vW), q1 = dFdy(vW); vec2 a = dFdx(vU), b = dFdy(vU); vec3 q1p = cross(q1, n), q0p = cross(n, q0), T = q1p*a.x+q0p*b.x, B = q1p*a.y+q0p*b.y; float d = max(dot(T,T), dot(B,B)); if (d == 0.) return n;
  vec3 m = texture2D(nor, vU).xyz*2.-1.; m.xy *= ns; m.y = -m.y; float s = inversesqrt(d); return normalize(T*(m.x*s)+B*(m.y*s)+n*m.z);
}
void main(){
  #ifdef TWO
  float near = distance(cameraPosition, vW); if (near < .55 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233)))*43758.5453) > (near-.2)*2.86) discard;
  #endif
  vec4 t = texture2D(map, vU);
  #ifdef CUT
  if (t.a < .45) discard;
  #endif
  vec3 col = t.rgb*tint, o = texture2D(orm, vU).rgb; float ro = clamp(o.g*rough, .03, 1.), me = o.b;
  #ifdef GROUND
  float g = fbm(vW.xz*1.3)*.75+fbm(vW.xz*9.)*.35; col = mix(col, tint, clamp(g*1.1-.1, 0., 1.)); 
  #endif
  vec3 n0 = normalize(vN), V = normalize(cameraPosition-vW);
  #ifdef TWO
  if (dot(n0, V) < 0.) n0 = -n0;
  #endif
  vec3 n = n0;
  #ifdef NOR
  n = bent(n0);
  #endif
  #ifdef LM
  vec3 L = texture2D(lm, vL2).rgb;
  #ifdef BASE
  L = L*L*BASE*texture2D(lmB, vL2).rgb;
  #else
  L = unlight(L);
  #endif
  #else
  vec3 L = vL;
  #endif
  L *= lift; L *= clamp(1.+1.1*dot(n-n0, vec3(-.45, .8, .4)), .35, 1.8);
  #ifdef POOL
  if (vW.y < -.2) { vec2 q = vW.xz*2.1+vW.y; float c1 = abs(vnoise(q+time*.35)-.5), c2 = abs(vnoise(q*1.3-time*.3+7.)-.5); L *= 1.25+1.5*pow(1.-2.*min(c1, c2), 9.)*smoothstep(.4, 3., L.g)*1.4+.1; col *= mix(vec3(1.), vec3(.3, .86, 1.), clamp(-vW.y*.5, 0., .75)); }
  #endif
  vec3 F0 = mix(vec3(.04), col, me); float nv = clamp(dot(n, V), 1e-3, 1.);
  vec4 r4 = ro*vec4(-1., -.0275, -.572, .022)+vec4(1., .0425, 1.04, -.04); float a004 = min(r4.x*r4.x, exp2(-9.28*nv))*r4.x+r4.y; vec2 ab = vec2(-1.04, 1.04)*a004+r4.zw;
  vec3 R = reflect(-V, n); R = normalize(mix(R, n, ro*ro));
  if (boxed > .5) { vec3 k = max((eMax-vW)/R, (eMin-vW)/R); R = vW+R*min(min(k.x, k.y), k.z)-ePos; }
  float lum = dot(L, vec3(.3, .6, .1)); vec3 S = mirror(R, sqrt(ro)*5.6)*lift*(F0*ab.x+ab.y)*mix(clamp(lum*3.2, .12, 1.), 1., me*.6)*o.r;
  vec3 c = col*(1.-me)*L+S;
  float f = fogK*(1.-exp(-max(0., length(cameraPosition-vW)-26.)*.013)); c = mix(c, fogCol, f);
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// AgX with a little more contrast and colour, close to the look of the still pictures
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `vec3 CustomToneMapping( vec3 color ) { vec3 c = AgXToneMapping( color ); c = pow( c, vec3( 1.13 ) ) * 1.07; float l = dot( c, vec3( .2126, .7152, .0722 ) ); return saturate( mix( vec3( l ), c, 1.14 ) ); }`);

// ------------------------------------------------------------------ world
const world = { tone: { value: 1 }, doors: [], fans: [], rooms: {}, chunks: [], uni: { time: { value: 0 }, fogK: { value: 1 }, fogCol: { value: new THREE.Color(2.3, 2.6, 2.9) } }, envs: {}, H: null };
const V3 = (x, y, h) => new THREE.Vector3(x, h, -y);
let renderer, scene, camera;

const unocta = (x, y, o, i) => { let z = 1 - Math.abs(x) - Math.abs(y); if (z < 0) { const a = x; x = (1 - Math.abs(y)) * (a >= 0 ? 1 : -1); y = (1 - Math.abs(a)) * (y >= 0 ? 1 : -1); } const l = 1 / Math.hypot(x, y, z); o[i] = x * l; o[i + 1] = y * l; o[i + 2] = z * l; };
const LEAF = { a: { v: [[0, 0, 0], [.5, .27, .06], [1, 0, 0], [.5, -.27, .06]], i: [0, 1, 2, 0, 2, 3] }, b: { v: [[0, 0, 0], [.3, .2, .05], [.66, .19, .02], [1, 0, -.1], [.66, -.19, .02], [.3, -.2, .05], [.45, 0, -.02]], i: [0, 1, 6, 1, 2, 6, 2, 3, 6, 3, 4, 6, 4, 5, 6, 5, 0, 6] } };
function geometry(c, B) {                                      // turns the packed numbers back into a mesh
  let o = 0; const big = (n) => { const a = new Uint16Array(n); let p = 0; for (let i = 0; i < n; i++) { p = (p + (B[o + i] << 8) + B[o + n + i]) & 65535; a[i] = p; } o += 2 * n; return a; }, small = (n) => { const a = new Int8Array(n); let p = 0; for (let i = 0; i < n; i++) { p = (p + B[o + i]) & 255; a[i] = p; } o += n; return a; }, raw = (n) => { const a = new Int8Array(B.buffer, B.byteOffset + o, n); o += n; return a; };
  const v = c.v, la = c.la || 0, lb = c.lb || 0, V = v + la * 4 + lb * 7, m = c.i, N = m + la * 6 + lb * 18, lm = c.c === 'lm', pos = new Float32Array(V * 3), nor = new Int8Array(V * 4), uv = new Float32Array(V * 2), q = [0, 0, 0], g = new THREE.BufferGeometry(), ix = V > 65535 ? new Uint32Array(N) : new Uint16Array(N), light = lm || c.c === 'gl' ? null : new Uint16Array(V * 4);
  const lights = (n, a, at, k, full) => { const y = full ? big(n) : small(n), r = small(n), b = small(n), s = full ? 64.06 : 516, t = full ? 4 : 2; for (let i = 0; i < n; i++) { const j = (at + i * k) * 4; a[j] = Math.max(0, y[i] + r[i] * t) * s; a[j + 1] = y[i] * s; a[j + 2] = Math.max(0, y[i] + b[i] * t) * s; } };
  if (v) {
    const P = [big(v), big(v), big(v)], O = [small(v), small(v)], U = [big(v), big(v)]; for (let i = 0; i < v; i++) { for (let k = 0; k < 3; k++) pos[3 * i + k] = c.lo[k] + P[k][i] * c.st; unocta(O[0][i] / 127, O[1][i] / 127, q, 0); for (let k = 0; k < 3; k++) nor[4 * i + k] = Math.round(q[k] * 127); uv[2 * i] = U[0][i] / c.un[0] * c.us[0]; uv[2 * i + 1] = U[1][i] / c.un[1] * c.us[1]; }
    if (lm) { const X = big(v), Y = big(v), a = new Uint16Array(v * 2); for (let i = 0; i < v; i++) { a[2 * i] = X[i]; a[2 * i + 1] = Y[i]; } g.setAttribute('uv1', new THREE.BufferAttribute(a, 2, true)); } else if (light) lights(v, light, 0, 1, true);
    if (c.d?.startsWith('DOOR')) { const a = new Uint16Array(v * 4); lights(v, a, 0, 1, true); g.setAttribute('lightShut', new THREE.BufferAttribute(a, 4, true)); }
    let p = 0; for (let i = 0; i < m; i++) { const d = (B[o + i] << 16) | (B[o + m + i] << 8) | B[o + 2 * m + i]; p += (d >>> 1) ^ -(d & 1); ix[i] = p; } o += 3 * m;
  }
  let at = v, it = m; const d = [0, 0, 0], f = [0, 0, 0], s = [0, 0, 0], w = [0, 0, 0], cross = (a, b, r) => { r[0] = a[1] * b[2] - a[2] * b[1]; r[1] = a[2] * b[0] - a[0] * b[2]; r[2] = a[0] * b[1] - a[1] * b[0]; };
  for (const [n, L, size] of [[la, LEAF.a, c.sa], [lb, LEAF.b, c.sb]]) {
    if (!n) continue; const P = [big(n), big(n), big(n)], O = [raw(n), raw(n)], T = raw(n), K = raw(n), S = raw(n), k = L.v.length; lights(n, light, at, k, false);
    for (let i = 0; i < n; i++) {
      unocta(O[0][i] / 31, O[1][i] / 31, d, 0); if (Math.abs(d[1]) < .9) cross(d, [0, 1, 0], f); else cross(d, [1, 0, 0], f); const l = 1 / Math.hypot(...f); f[0] *= l; f[1] *= l; f[2] *= l; cross(d, f, w); const t = T[i] / 48 * 6.283185, co = Math.cos(t), si = Math.sin(t); for (let j = 0; j < 3; j++) s[j] = f[j] * co + w[j] * si; cross(s, d, w); const z = K[i] / 31 * size, kind = S[i] >> 3, u = c.cell[0] + (kind + ((S[i] & 7) / 7 - .5) * .8) / 16;
      for (let j = 0; j < k; j++) { const [a, b, e] = L.v[j], x = at + i * k + j; for (let h = 0; h < 3; h++) { pos[3 * x + h] = c.lo[h] + P[h][i] * .002 + (d[h] * a + s[h] * b + w[h] * e) * z; nor[4 * x + h] = (w[h] - s[h] * b * .8) * 105; } uv[2 * x] = u; uv[2 * x + 1] = c.cell[1]; if (j) for (let h = 0; h < 3; h++) light[4 * x + h] = light[4 * (at + i * k) + h]; }
      for (let j = 0; j < L.i.length; j++) ix[it++] = at + i * k + L.i[j];
    } at += n * k;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (light) g.setAttribute('light', new THREE.BufferAttribute(light, 4, true)); g.setIndex(new THREE.BufferAttribute(ix, 1)); g.computeBoundingSphere(); return g;
}
const OPT = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
async function picture(H, i, B) {
  world.srgb ||= new Set(Object.values(H.mats).filter((m) => m.map !== undefined).map((m) => m.map)); const p = H.pics[i], pal = H.mats.pal, im = await createImageBitmap(new Blob([B], { type: 'image/webp' }), OPT), t = new THREE.Texture(im); t.flipY = false; t.needsUpdate = true;
  if (world.srgb.has(i)) t.colorSpace = THREE.SRGBColorSpace;
  if (p.n.startsWith('lm_') || p.n === 'sky') { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; if (p.n === 'sky') t.wrapS = THREE.RepeatWrapping; }
  else if (i === pal.map || i === pal.orm) { t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.NearestFilter; }
  else { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = world.srgb.has(i) ? Math.min(phone ? 2 : 4, renderer.capabilities.getMaxAnisotropy()) : 1; }
  renderer.initTexture(t); return t;
}
async function reflection(r, B) {                              // six faces side by side in one picture
  const all = await createImageBitmap(new Blob([B], { type: 'image/webp' }), OPT), n = all.height, F = await Promise.all([0, 1, 2, 3, 4, 5].map((k) => createImageBitmap(all, k * n, 0, n, n, OPT))), t = new THREE.CubeTexture(F); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; renderer.initTexture(t); envOf(r).env.value = t; if (r === 2) for (const k of [1, 3, 7, 5, 6, 8, 4]) if (envOf(k).env.value === black) envOf(k).env.value = t;
}
function base(H, i, B) { const n = H.bs * H.bs, a = new Uint16Array(n * 4); for (let k = 0; k < 3; k++) { let p = 0; const o = k * n * 2; for (let q = 0; q < n; q++) { p = (p + B[o + q] + (B[o + n + q] << 8)) & 65535; a[4 * q + k] = p; } } const t = new THREE.DataTexture(a, H.bs, H.bs, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }
const inBox = (b, x, y) => x > b[0] && x < b[2] && y > b[1] && y < b[3];
function material(H, T, c, env) {
  const m = H.mats[c.m], lm = c.c === 'lm', d = { RNG: H.rng.toFixed(1) };
  if (lm) { d.LM = 1; if (world.bases[c.lm]) d.BASE = H.rt.toFixed(1); } if (c.d?.startsWith('DOOR')) d.DOOR = 1; if (m.nor !== undefined) d.NOR = 1; if (m.cut) d.CUT = 1; if (m.two) d.TWO = 1; if (m.sway && !calm) d.SWAY = c.r === 4 || c.r > 9 ? '1.' : '.12'; if (c.r === 11 && c.m === 'T:pooltile') d.POOL = 1; if (c.r === 15) d.GROUND = 1;
  const inside = c.r > 0 && c.r < 9 && c.r !== 4, u = { ...env, map: { value: T[m.map] }, nor: { value: T[m.nor] }, orm: { value: T[m.orm] }, lm: { value: lm ? T[c.lm] : null }, lmB: { value: lm ? world.bases[c.lm] : null }, tint: { value: new THREE.Vector3(...(m.tint || [1, 1, 1])) }, rough: { value: m.rough || 1 }, ns: { value: m.ns || 1 }, lift: inside || c.r === 21 ? world.lift : { value: 1 }, time: world.uni.time, fogK: world.uni.fogK, fogCol: world.uni.fogCol };
  if (d.GROUND) { u.map.value = solid(H.ground[0]); u.tint.value.set(...H.ground[1]); }
  return new THREE.ShaderMaterial({ defines: d, uniforms: u, vertexShader: VERT, fragmentShader: FRAG, side: m.two ? THREE.DoubleSide : THREE.FrontSide });
}
function solid(c) { const t = new THREE.DataTexture(new Uint8Array([...c.map((v) => Math.round(Math.min(1, v) * 255)), 255]), 1, 1); t.needsUpdate = true; return t; }
const GLASSF = /* glsl */`
varying vec3 vW, vN; ${MIRROR} uniform float tone;
void main(){ vec3 V = normalize(cameraPosition-vW), n = normalize(vN); if (dot(n, V) < 0.) n = -n; float f = .035+.9*pow(1.-dot(n, V), 5.); vec3 r = mirror(reflect(-V, n), 1.5); gl_FragColor = vec4(r*f*tone, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
gl_FragColor.a = clamp(f*.9+.03, 0., 1.); }`;
const PLAINV = 'varying vec3 vW, vN; void main(){ vec4 p = modelMatrix*vec4(position,1.); vW = p.xyz; vN = mat3(modelMatrix)*normal; gl_Position = projectionMatrix*viewMatrix*p; }';

let black; const envOf = (r) => world.envs[r] ??= (() => { const b = r > 0 && r < 9 && ROOMS[r].box; return { env: { value: black }, boxed: { value: b ? 1 : 0 }, ePos: { value: b ? V3((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 1.45) : V3(0, 0, 0) }, eMin: { value: b ? new THREE.Vector3(b[0], 0, -b[3]) : V3(0, 0, 0) }, eMax: { value: b ? new THREE.Vector3(b[2], r === 4 ? 40 : 2.7, -b[1]) : V3(0, 0, 0) } }; })();
function prepare(H) {                                          // what is needed before the first piece arrives
  world.H = H; world.lift = { value: 1 }; world.bases = {}; world.grass = []; world.parts = []; black = new THREE.CubeTexture(Array.from({ length: 6 }, () => solid([0, 0, 0]))); black.needsUpdate = true; world.roof = new THREE.Group(); scene.add(world.roof);
  let n = 0; for (const c of H.chunks) { c.slot = c.d || c.r === 20 || c.r === 21 ? -1 : n++; if (c.la || c.lb) { const i = c.leaf ??= H.leaf; c.cell = [((i % 16) + .5) / 16, (Math.floor(i / 16) + .5) / 16]; } } world.first = n;
}
function add(H, T, c, B) {                                     // one piece of the house
  const g = geometry(c, B), roof = world.roof; let mt;
  if (c.c === 'gl') mt = new THREE.ShaderMaterial({ vertexShader: PLAINV, fragmentShader: GLASSF, uniforms: { env: envOf(0).env, tone: world.tone }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  else mt = material(H, T, c, envOf(c.r > 9 ? 0 : c.r));
  if (c.r === 20) { forest(g, mt); return; }
  const o = new THREE.Mesh(g, mt); o.matrixAutoUpdate = false; if (c.c === 'gl') o.renderOrder = 5; o.userData = { r: c.r, lm: c.c === 'lm' };
  if (c.d?.startsWith('DOOR')) { const n = c.d.slice(5), D = H.doors[n]; let e = world.doors.find((q) => q.n === n); if (!e) { e = { n, p: D.p, turn: D.turn, open: 0, g: new THREE.Group(), u: { value: 0 } }; e.g.position.copy(V3(D.p[0], D.p[1], 0)); scene.add(e.g); world.doors.push(e); } mt.uniforms.open = e.u; o.position.copy(V3(-D.p[0], -D.p[1], 0)); o.updateMatrix(); e.g.add(o); return; }
  if (c.d?.startsWith('FAN')) { const p = H.fans[+c.d.slice(4)], q = new THREE.Group(); q.position.copy(V3(p[0], p[1], 0)); o.position.copy(V3(-p[0], -p[1], 0)); o.updateMatrix(); q.add(o); roof.add(q); world.fans.push(q); return; }
  if (c.r === 21) { world.caps = o; o.visible = false; scene.add(o); return; }
  if (c.lo[1] > 2.4) roof.add(o); else scene.add(o);          // ceiling and roof come off in the view from above
  world.parts[c.slot] = o; cellAt = -2;
}
function outside(H, T) {
  // land around the plot
  const land = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), new THREE.ShaderMaterial({ defines: { RNG: H.rng.toFixed(1), GROUND: 1 }, uniforms: { ...envOf(0), map: { value: solid(H.ground[0]) }, nor: { value: null }, orm: { value: solid([1, 1, 0]) }, tint: { value: new THREE.Vector3(...H.ground[1]) }, rough: { value: 1 }, ns: { value: 1 }, lift: { value: 1 }, time: world.uni.time, fogK: world.uni.fogK, fogCol: world.uni.fogCol }, vertexShader: VERT, fragmentShader: FRAG }));
  const lt = new Uint8Array(16).fill(178); land.geometry.setAttribute('light', new THREE.BufferAttribute(lt, 4, true)); land.rotation.x = -Math.PI / 2; land.position.set(9.4, -.24, -4.2); scene.add(land); world.land = land;
  // sky dome
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, defines: { RNG: H.rng.toFixed(1), PI: Math.PI }, uniforms: { map: { value: T[H.sky] }, part: { value: H.skyv }, haze: world.uni.fogCol }, vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position = p.xyww; }', fragmentShader: `varying vec3 d; uniform sampler2D map; uniform float part; uniform vec3 haze; void main(){ vec3 n = normalize(d); vec2 u = vec2(.5-atan(-n.z, n.x)/(2.*PI), acos(clamp(n.y,-1.,1.))/PI/part); vec3 c = textureGrad(map, u, vec2(.0005,0.), vec2(0.,.0005)).rgb; c = c*c*RNG; c = mix(haze, c, smoothstep(-.02, .16, n.y)); gl_FragColor = vec4(c, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` })); sky.frustumCulled = false; sky.renderOrder = 2; scene.add(sky); world.sky = sky;
  water(envOf(0)); lawn(H, T); world.grass.forEach((g, i) => { world.parts[world.first + i] = g.o; }); cellAt = -2;
}
function forest(g, mt) {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), L = []; mt.uniforms.lift.value = 1;
  for (let i = 0; i < 64; i++) { const a = i / 64 * 6.283 + rnd() * .1, q = 27 + rnd() * 46; let x = 9.4 + q * Math.cos(a), y = 4 + q * Math.sin(a); if (y > -16 && y < -7.5) y -= 10; const k = .9 + rnd() * .9; Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.3); L.push(new THREE.Matrix4().compose(V3(x, y, -.25), Q, new THREE.Vector3(k, k * (.85 + rnd() * .3), k))); }
  const o = new THREE.InstancedMesh(g, mt, L.length); L.forEach((m, i) => o.setMatrixAt(i, m)); o.frustumCulled = false; scene.add(o); world.forest = [...(world.forest || []), o];
}
function water(E) {
  const m = new THREE.ShaderMaterial({ uniforms: { env: E.env, time: world.uni.time }, vertexShader: PLAINV, fragmentShader: COMMON.replace('*RNG', '') + /* glsl */`
varying vec3 vW, vN; ${MIRROR} uniform float time;
float h(vec2 p){ return vnoise(p*1.5+vec2(time*.20, time*.09))*.62+vnoise(p*3.4-vec2(time*.26, -time*.17))*.28+vnoise(p*7.5+time*.4)*.07; }
float web(vec2 q){ q += .35*vec2(vnoise(q*.9+time*.2), vnoise(q*.9-time*.17+4.)); float a = abs(vnoise(q+time*.3)-.5), b = abs(vnoise(q*1.37-time*.26+7.)-.5); return pow(1.-2.*min(a, b), 11.); }
void main(){
  vec2 p = vW.xz; float e = .035, a = h(p); vec2 g = vec2(h(p+vec2(e, 0.))-a, h(p+vec2(0., e))-a)/e; vec3 V = normalize(cameraPosition-vW);
  vec3 n = normalize(vec3(-g.x*.11, 1., -g.y*.11)), T = refract(-V, n, .75);                      // down through the surface to the tiles
  vec3 lo = vec3(18.2, -1.5, -9.4), hi = vec3(20.7, 0., -1.6), k = max((hi-vW)/T, (lo-vW)/T); float d = min(k.x, min(k.y, k.z)); vec3 q = vW+T*d, m = d == k.y ? vec3(0., 1., 0.) : d == k.x ? vec3(-sign(T.x), 0., 0.) : vec3(0., 0., -sign(T.z));
  vec2 t = (m.y > .5 ? q.xz : m.x != 0. ? q.zy : q.xy)/.1, w = fwidth(t)*1.2+.05, f2 = abs(fract(t-.5)-.5); float gap = (1.-smoothstep(w.x*.5, w.x*1.3, f2.x))+(1.-smoothstep(w.y*.5, w.y*1.3, f2.y)); gap = min(1., gap)*clamp(1.4-max(w.x, w.y)*2., 0., 1.);
  float one = fract(sin(dot(floor(t), vec2(12.99, 78.23)))*43758.5); one = mix(one, .5, clamp(max(w.x, w.y)*1.6-.3, 0., 1.)); vec3 c = mix(mix(vec3(.13, .50, .56), vec3(.24, .68, .70), one), vec3(.62, .82, .80), gap*.55);
  float sun = m.y > .5 ? 1. : .35+.45*max(0., dot(m, vec3(-.45, .5, .4))), deep = -q.y; c *= (.95+1.5*sun*(.45+1.25*web(q.xz*2.3+q.y))); c *= exp(-d*vec3(.62, .10, .07))*exp(-deep*vec3(.35, .06, .03));
  c += vec3(.01, .10, .13)*(1.-exp(-d*.9));
  vec3 n2 = normalize(vec3(-g.x*.05, 1., -g.y*.05)), r = reflect(-V, n2); r.y = abs(r.y)+.06; float f = .025+.975*pow(1.-max(0., dot(n2, V)), 5.); c = mix(c, mirror(r, 2.4), f*.85);
  gl_FragColor = vec4(c, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
  const w = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 7.8), m); w.rotation.x = -Math.PI / 2; w.position.copy(V3(19.45, 5.5, -.15)); scene.add(w); world.water = w;
}
function lawn(H, T) {                                          // real blades on the lawn, lit by the baked ground light
  const g0 = new THREE.BufferGeometry(); g0.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -.72, .55, .22, .72, .55, .22, 0, 1, 1]), 3)); g0.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const m = new THREE.ShaderMaterial({ side: THREE.DoubleSide, defines: { RNG: H.rng.toFixed(1) }, uniforms: { time: world.uni.time, lm: { value: T[H.lawnlm] }, a: { value: new THREE.Vector3(...H.grass[0]) }, b: { value: new THREE.Vector3(...H.grass[1]) } }, vertexShader: /* glsl */`
attribute vec4 inst; attribute vec2 more; uniform float time; varying vec3 vC; uniform sampler2D lm; uniform vec3 a, b;
void main(){ float s = sin(inst.z), c = cos(inst.z), h = inst.w; vec3 p = vec3(position.x*.0042, position.y*h, position.z*h*more.y); p = vec3(c*p.x-s*p.z, p.y, s*p.x+c*p.z); float w = sin(time*1.6+inst.x*1.3+inst.y*.9)*.5+sin(time*3.1+inst.x*3.7)*.25; p.xz += vec2(w, w*.5)*position.y*position.y*h*.3*float(${calm ? 0 : 1}); p += vec3(inst.x, -.13, -inst.y);
vec3 L = texture2D(lm, vec2((inst.x+2.6)/24., 1.-(inst.y+5.6)/19.6)).rgb; L = L*L*RNG; vC = mix(a, b, more.x)*L*mix(.42, 1.12, position.y); gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.); }`, fragmentShader: `varying vec3 vC; void main(){ gl_FragColor = vec4(vC, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, dens = phone ? 170 : 520, S = 3; world.grass = [];
  for (const [x0, y0, x1, y1] of H.lawn) for (let gx = x0; gx < x1; gx += S) for (let gy = y0; gy < y1; gy += S) {
    const w = Math.min(S, x1 - gx), d = Math.min(S, y1 - gy), n = Math.floor(w * d * dens); if (n < 4) continue; const A = new Float32Array(n * 4), M = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { A.set([gx + rnd() * w, gy + rnd() * d, rnd() * 6.283, .035 + rnd() * .05], 4 * i); M.set([rnd(), .2 + rnd() * .5], 2 * i); }
    const g = new THREE.InstancedBufferGeometry(); g.index = g0.index; g.setAttribute('position', g0.getAttribute('position')); g.setAttribute('inst', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('more', new THREE.InstancedBufferAttribute(M, 2)); g.instanceCount = n; g.boundingSphere = new THREE.Sphere(V3(gx + w / 2, gy + d / 2, 0), Math.hypot(w, d) / 2 + .1); const o = new THREE.Mesh(g, m); scene.add(o); world.grass.push({ o, n, c: [gx + w / 2, gy + d / 2] });
  }
}
// ------------------------------------------------------------------ walking: obstacles, ways, doors
const R = .18, nav = { nx: 0, ny: 0, s: .1, x0: -2.4, y0: -5.4, g: null };
export function push(OB, x, y, r = R) {                        // slide along walls and furniture
  for (let k = 0; k < 3; k++) for (const [cx, cy, w, d, a] of OB) {
    const c = Math.cos(a), s = Math.sin(a), dx = x - cx, dy = y - cy, lx = dx * c + dy * s, ly = -dx * s + dy * c, qx = Math.max(-w, Math.min(w, lx)), qy = Math.max(-d, Math.min(d, ly)); let ex = lx - qx, ey = ly - qy, l = Math.hypot(ex, ey);
    if (l >= r) continue;
    if (l < 1e-6) { const px = w - Math.abs(lx), py = d - Math.abs(ly); if (px < py) { ex = Math.sign(lx) || 1; ey = 0; l = -px; } else { ex = 0; ey = Math.sign(ly) || 1; l = -py; } } else { ex /= l; ey /= l; }
    const m = r - l, ux = ex * m, uy = ey * m; x += ux * c - uy * s; y += ux * s + uy * c;
  }
  return [Math.max(-2.1, Math.min(20.95, x)), Math.max(-5.15, Math.min(13.5, y))];
}
export function grid(OB, soft = []) {
  nav.nx = 238; nav.ny = 192; nav.g = new Uint8Array(nav.nx * nav.ny);
  for (const [cx, cy, w, d, a] of OB) { const c = Math.cos(a), s = Math.sin(a), q = Math.hypot(w, d) + .4; for (let j = Math.max(0, Math.floor((cy - q - nav.y0) / .1)); j <= Math.min(nav.ny - 1, (cy + q - nav.y0) / .1); j++) for (let i = Math.max(0, Math.floor((cx - q - nav.x0) / .1)); i <= Math.min(nav.nx - 1, (cx + q - nav.x0) / .1); i++) { const dx = nav.x0 + i * .1 - cx, dy = nav.y0 + j * .1 - cy, lx = Math.abs(dx * c + dy * s) - w, ly = Math.abs(-dx * s + dy * c) - d, l = Math.hypot(Math.max(0, lx), Math.max(0, ly)), k = j * nav.nx + i; if (l < R + .03) nav.g[k] = 1; else if (l < .36 && !nav.g[k]) nav.g[k] = 2; } }
  for (const [cx, cy, w, d, a] of soft) { const c = Math.cos(a), s = Math.sin(a), q = Math.hypot(w, d) + .3; for (let j = Math.max(0, Math.floor((cy - q - nav.y0) / .1)); j <= Math.min(nav.ny - 1, (cy + q - nav.y0) / .1); j++) for (let i = Math.max(0, Math.floor((cx - q - nav.x0) / .1)); i <= Math.min(nav.nx - 1, (cx + q - nav.x0) / .1); i++) { const dx = nav.x0 + i * .1 - cx, dy = nav.y0 + j * .1 - cy, k = j * nav.nx + i; if (nav.g[k] !== 1 && Math.abs(dx * c + dy * s) < w + .16 && Math.abs(-dx * s + dy * c) < d + .16) nav.g[k] = 3; } }   // chairs and pots: you may walk there, but a tour goes round them
  for (let j = 0; j < nav.ny; j++) for (let i = 0; i < nav.nx; i++) { const x = nav.x0 + i * .1, y = nav.y0 + j * .1; if (x < -2.05 || x > 20.9 || y < -5.1 || y > 13.45) nav.g[j * nav.nx + i] = 1; }
}
export function route(a, b) {                                  // shortest way round everything (A*)
  const id = (p) => { let i = Math.round((p[0] - nav.x0) / .1), j = Math.round((p[1] - nav.y0) / .1), best = -1, bd = 1e9; for (let v = -9; v <= 9; v++) for (let u = -9; u <= 9; u++) { const x = i + u, y = j + v; if (x < 0 || y < 0 || x >= nav.nx || y >= nav.ny || nav.g[y * nav.nx + x] === 1) continue; const d = u * u + v * v; if (d < bd) { bd = d; best = y * nav.nx + x; } } return best; };
  const s = id(a), t = id(b); if (s < 0 || t < 0) return null; const N = nav.nx * nav.ny, G = new Float32Array(N).fill(1e9), F = new Int32Array(N).fill(-1), tx = t % nav.nx, ty = Math.floor(t / nav.nx), heap = [], up = (n, f) => { heap.push([f, n]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } }, pop = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } } return r[1]; };
  G[s] = 0; up(s, 0);
  while (heap.length) { const n = pop(); if (n === t) break; const x = n % nav.nx, y = Math.floor(n / nav.nx); for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { if (!u && !v) continue; const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= nav.nx || Y >= nav.ny) continue; const k = Y * nav.nx + X; if (nav.g[k] === 1 || (u && v && (nav.g[y * nav.nx + X] === 1 || nav.g[Y * nav.nx + x] === 1))) continue; const c = G[n] + Math.hypot(u, v) * [1, 1, 2.2, 7][nav.g[k]]; if (c < G[k] - 1e-4) { G[k] = c; F[k] = n; up(k, c + Math.hypot(X - tx, Y - ty)); } } }
  if (F[t] < 0 && s !== t) return null; const P = []; for (let n = t; n >= 0; n = F[n]) P.push([nav.x0 + (n % nav.nx) * .1, nav.y0 + Math.floor(n / nav.nx) * .1]); P.reverse();
  const free = (p, q) => { const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / .05); for (let i = 0; i <= n; i++) { const x = p[0] + (q[0] - p[0]) * i / n, y = p[1] + (q[1] - p[1]) * i / n; if (nav.g[Math.round((y - nav.y0) / .1) * nav.nx + Math.round((x - nav.x0) / .1)]) return false; } return true; };
  const O = [P[0]]; let i = 0; while (i < P.length - 1) { let j = Math.min(P.length - 1, i + 60); while (j > i + 1 && !free(P[i], P[j])) j--; O.push(P[j]); i = j; } return O;
}
// something in the way, but free space just beside it: find the smallest turn that leads past
let side = 1;
export function past(OB, x, y, dx, dy) {
  for (const deg of [14, 28, 42, 56]) for (const k of [side, -side]) { const a = deg * k * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), ux = dx * c - dy * s, uy = dx * s + dy * c; let ok = true; for (let l = .06; l < .75 && ok; l += .08) { const px = x + ux * l, py = y + uy * l, q = push(OB, px, py, R - .015); ok = Math.hypot(q[0] - px, q[1] - py) < .004; } if (ok) { side = k; return [ux, uy]; } }
  return null;
}
// straight into the middle of a bed, a table or a planter: the shorter way along its side, if there is room behind it
export function round(OB, x, y, dx, dy, walls) {
  const ax = x + dx * .06, ay = y + dy * .06, q = push(OB, ax, ay), l = Math.hypot(q[0] - ax, q[1] - ay); if (l < 1e-4) return null; const tx = -(q[1] - ay) / l, ty = (q[0] - ax) / l; let wall = false; for (let i = 0; i < walls && !wall; i++) { const p = push([OB[i]], ax, ay); wall = Math.hypot(p[0] - ax, p[1] - ay) > .003; }
  const free = (px, py) => { const p = push(OB, px, py, R - .015); return Math.hypot(p[0] - px, p[1] - py) < .004; }, open = { 1: true, [-1]: true };
  for (let m = .08; m < (wall ? .5 : 1.7); m += .08) for (const k of [side, -side]) { if (!open[k]) continue; const px = x + tx * k * m, py = y + ty * k * m; if (!free(px, py)) { open[k] = false; continue; } let ok = true; for (let d = .08; d < .85 && ok; d += .11) ok = free(px + dx * d, py + dy * d); if (ok) { side = k; return [tx * k, ty * k]; } }
  return null;
}
const ground = (x, y) => inBox([-.1, -.1, 16.1, 12.1], x, y) ? 0 : inBox([6.3, -1.9, 9.7, 0], x, y) ? -.01 : inBox([16.1, .6, 17.9, 10.6], x, y) ? -.02 : inBox([17.9, 1.3, 21, 9.7], x, y) ? 0 : -.1;
const roomAt = (x, y) => { for (const k of [1, 2, 3, 4, 5, 6, 7, 8, 9]) if (inBox(ROOMS[k].box, x, y)) return k; return y < 0 ? 0 : -1; };

// ------------------------------------------------------------------ the walker
const me = { x: 8, y: -4.7, yaw: 0, pitch: -.02, vx: 0, vy: 0, turn: 0, ax: 0, ay: 0, rest: null, tried: 0, eye: 1.52, bob: 0, path: null, face: null, mode: 'above', room: -2, tour: null, expo: .6 };
const keys = new Set(), pad = { x: 0, y: 0 }; let last = 0, fly = null, orbit = .0, zoom = 1;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), ease = (t) => t * t * (3 - 2 * t);
function goTo(k, keepTour) {
  if (me.mode === 'above') { enter(k); return; }
  const r = ROOMS[k], P = route([me.x, me.y], r.spot); if (!keepTour) me.tour = null; if (!P) return; me.path = P.slice(1); me.face = Math.atan2(r.look[0] - r.spot[0], r.look[1] - r.spot[1]); me.goal = k; mark(k); say(`Walking to ${low(r.name)}`);
}
const low = (s) => (/\d/.test(s) ? '' : 'the ') + s[0].toLowerCase() + s.slice(1);
function stop() { if (me.path || me.tour) { me.path = null; me.tour = null; me.wait = 0; mark(-1); tourBtn(); } }
function tour() { if (me.tour) { stop(); return; } if (me.mode === 'above') enter(0); me.tour = TOUR.slice(); me.wait = .2; tourBtn(); }
function pose() { return { p: V3(me.x, me.y, me.eye + ground(me.x, me.y)), yaw: me.yaw, pitch: me.pitch }; }
function above(t) { const a = orbit, wide = camera.aspect > 1, D = (wide ? Math.max(29, 46 / camera.aspect) : 27.5 / Math.max(.46, camera.aspect)) * zoom, c = V3(9.4, 3.9, 0), el = .9, p = new THREE.Vector3(c.x + Math.sin(a) * Math.cos(el) * D, Math.sin(el) * D, c.z + Math.cos(a) * Math.cos(el) * D); return { p, yaw: a * -1, pitch: -el, c }; }
function enter(k = 0) { const r = ROOMS[k]; me.x = r.spot[0]; me.y = r.spot[1]; me.yaw = Math.atan2(r.look[0] - r.spot[0], r.look[1] - r.spot[1]); me.pitch = -.03; fly = { a: { p: camera.position.clone(), q: camera.quaternion.clone() }, t: 0, d: calm ? .01 : 1.5, to: 'walk' }; me.mode = 'fly'; if (document.body.dataset.live !== '1') { me.mode = 'walk'; ys = pose().p.y; } document.body.dataset.live = '1'; document.body.dataset.mode = 'walk'; $('#start')?.remove(); wake(); }
function leave() { stop(); document.body.dataset.live = '1'; fly = { a: { p: camera.position.clone(), q: camera.quaternion.clone() }, t: 0, d: calm ? .01 : 1.5, to: 'above' }; me.mode = 'fly'; document.body.dataset.mode = 'above'; }
const E3 = new THREE.Euler(0, 0, 0, 'YXZ'), Q3 = new THREE.Quaternion();
const setCam = (s) => { camera.position.copy(s.p); E3.set(s.pitch, -s.yaw, s.roll || 0); camera.quaternion.setFromEuler(E3); };
function gamepad() { for (const g of navigator.getGamepads?.() || []) if (g?.connected) { const z = (v) => Math.abs(v) > .14 ? v : 0, b = (i) => g.buttons[i]?.pressed ? 1 : 0; const o = { x: z(g.axes[0]) , y: -z(g.axes[1]) + b(12) - b(13), lx: z(g.axes[2] || 0) + b(15) - b(14), ly: -z(g.axes[3] || 0), run: b(7) || b(6) || b(10), a: b(0), v: b(3) }; if (o.a && !gamepad.a && me.mode === 'above') enter(0); if (o.v && !gamepad.v) me.mode === 'above' ? enter(0) : leave(); gamepad.a = o.a; gamepad.v = o.v; return o; } return null; }
// from every square metre of the plot only some parts can be seen; the list was measured once (test/see.mjs)
let cellAt = -2;
function cull(all) {
  const S = world.H.see; if (!S) return; const i = Math.floor(me.x) - S.x, j = Math.floor(me.y) - S.y, k = all || i < 0 || j < 0 || i >= S.w || j >= S.h ? -1 : j * S.w + i; if (k === cellAt) return; cellAt = k;
  const bits = k < 0 ? null : S.sets[S.cells[k]]; world.parts.forEach((o, n) => { o.visible = !bits || (parseInt(bits[n >> 2], 16) >> (n & 3) & 1) === 1; });
}
const nearFirst = (a, b) => { const A = a.object.userData, B = b.object.userData; return a.renderOrder - b.renderOrder || (B.r === me.room) - (A.r === me.room) || (B.lm ? 1 : 0) - (A.lm ? 1 : 0) || a.material.id - b.material.id; };
const TURN = 1.4;                                              // about 80 degrees a second
function step(dt) {
  const g = gamepad(), K = (...k) => k.some((q) => keys.has(q)) ? 1 : 0;
  let f = K('KeyW', 'ArrowUp') - K('KeyS', 'ArrowDown') + pad.y, s = K('KeyD') - K('KeyA'), t = K('ArrowRight', 'KeyE') - K('ArrowLeft', 'KeyQ') + pad.x, up = K('PageUp') - K('PageDown'), run = K('ShiftLeft', 'ShiftRight');
  if (g) { f += g.y; s += g.x; t += g.lx; up += g.ly; run ||= g.run; }
  if (me.mode === 'fly' && fly.to === 'walk' && (f || s || t) && fly.t > .25) { me.mode = 'walk'; ys = pose().p.y; }   // no waiting for the camera flight
  if (me.mode !== 'walk') return;
  if (f || s || t || up) { if (me.path || me.tour) stop(); }
  const k = 1 - Math.exp(-dt * 9), sp = run ? 3.4 : 1.75;
  if (me.path) {                                               // walking by itself
    const p = me.path[0], dx = p[0] - me.x, dy = p[1] - me.y, d = Math.hypot(dx, dy), want = Math.atan2(dx, dy), off = wrap(want - me.yaw); me.yaw += off * (1 - Math.exp(-dt * 4.2)); me.pitch += (-.04 - me.pitch) * k * .3; const v = 1.9 * Math.max(.12, Math.cos(Math.min(1.5, Math.abs(off)))) * (me.path.length === 1 ? Math.min(1, d * 1.6 + .25) : 1);
    if (d < .12 || v * dt >= d) { me.path.shift(); if (!me.path.length) { me.path = null; mark(-1); } } else { me.x += dx / d * v * dt; me.y += dy / d * v * dt; me.bob += v * dt; }
  } else {
    if (me.face !== null) { const off = wrap(me.face - me.yaw); if (Math.abs(off) < .02 || t || f || s) { me.face = null; if (me.tour) me.wait = 1.6; } else me.yaw += off * (1 - Math.exp(-dt * 2.8)); }
    else if (me.tour) { me.wait -= dt; if (me.wait <= 0) { const n = me.tour.shift(); if (n === undefined) { me.tour = null; tourBtn(); } else goTo(n, true); } }
    const l = Math.max(1, Math.hypot(f, s)); f /= l; s /= l; const c = Math.cos(me.yaw), n = Math.sin(me.yaw), kv = 1 - Math.exp(-dt * (f || s ? 8 : 14)), kt = 1 - Math.exp(-dt * (t ? 6 : 18)), OB = world.H.obst, ox = me.x, oy = me.y; let wx = n * f + c * s, wy = c * f - n * s; const w = Math.hypot(wx, wy);
    if (w > .05) { const dx = wx / w, dy = wy / w, q = push(OB, ox + dx * .05, oy + dy * .05), a = Math.atan2(dx, dy);
      if ((q[0] - ox) * dx + (q[1] - oy) * dy >= .035) { me.rest = null; me.tried = Math.max(0, me.tried - dt * .5); }
      else if (me.rest === null || Math.abs(wrap(a - me.rest)) > .2) { const g = past(OB, ox, oy, dx, dy) || round(OB, ox, oy, dx, dy, world.H.walls); me.rest = null; if (g) { wx = g[0] * w * .85; wy = g[1] * w * .85; me.tried += dt; if (me.tried > .8 && Math.hypot(me.ax, me.ay) < .15) { me.rest = a; me.tried = 0; } } }
    } else { me.rest = null; me.tried = 0; }   // something in front: glide round it, and stand still in a corner that leads nowhere
    const ka = 1 - Math.exp(-dt * 4); me.ax += (me.vx - me.ax) * ka; me.ay += (me.vy - me.ay) * ka;
    me.vx += (wx * sp - me.vx) * kv; me.vy += (wy * sp - me.vy) * kv; t = Math.max(-1, Math.min(1, t)); me.turn += (t * TURN - me.turn) * kt; me.yaw += me.turn * dt; me.pitch = Math.max(-1.2, Math.min(1.1, me.pitch + up * dt));
    if (Math.hypot(me.vx, me.vy) > .02) { const [x, y] = push(OB, ox + me.vx * dt, oy + me.vy * dt); me.x = x; me.y = y; me.vx = (x - ox) / dt; me.vy = (y - oy) / dt; me.bob += Math.hypot(x - ox, y - oy);
    } else me.vx = me.vy = 0;
  }
}
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.25, (now - last) / 1000 || .016); last = now; if (document.hidden) return;
  for (let left = dt; left > 0; left -= .033) step(Math.min(left, .033));   // same walking speed on slow and fast screens
  if (!calm) world.uni.time.value += dt;
  if (me.mode === 'fly') {
    fly.t += dt / fly.d; const t = ease(Math.min(1, fly.t)), b = fly.to === 'walk' ? pose() : above(); E3.set(b.pitch, -b.yaw, 0); Q3.setFromEuler(E3); if (fly.to === 'above') { camera.position.lerpVectors(fly.a.p, b.p, t); } else { camera.position.lerpVectors(fly.a.p, b.p, t); } camera.quaternion.slerpQuaternions(fly.a.q, Q3, t); if (fly.t >= 1) me.mode = fly.to;
  } else if (me.mode === 'above') { if (!calm && !drag.on) orbit += dt * .02 * spin; setCam(above()); }
  else { const s = pose(), b = calm ? 0 : Math.sin(me.bob * 4.2) * .011; s.p.y += b; ys += (s.p.y - ys) * (1 - Math.exp(-dt * 12)); s.p.y = ys; setCam(s); steps(); }
  const top = me.mode === 'above' || (me.mode === 'fly' && camera.position.y > 4.2), indoor = !top && camera.position.y < 2.7 && inBox([0, 0, 16, 12], me.x, me.y) && !inBox(ROOMS[4].box, me.x, me.y); world.roof.visible = !top; if (world.caps) world.caps.visible = top; if (me.mode !== 'fly') ys = me.mode === 'walk' ? ys : pose().p.y;
  const w = top ? .47 : indoor ? { 1: 2.1, 2: 2., 3: 1.6, 5: 2.7, 6: 2.7, 7: 2., 8: 2.5 }[me.room] || 2 : inBox(ROOMS[4].box, me.x, me.y) ? .72 : .5; world.tone.value += ((indoor ? .12 : 1) - world.tone.value) * (1 - Math.exp(-dt * 4)); world.uni.fogK.value = top ? .12 : 1; framing(top, dt); me.expo += (w - me.expo) * (1 - Math.exp(-dt * 2.6)); renderer.toneMappingExposure = me.expo; world.lift.value += ((top ? 4.6 : 1) - world.lift.value) * (1 - Math.exp(-dt * 5));
  for (const d of world.doors) { const wide = d.n === 'door' ? .6 : .4, cl = d.open, a = 0; const [px, py] = d.mid ||= middle(d); const near = top || Math.hypot(me.x - px, me.y - py) < (d.n === 'door' ? 2.1 : 1.3); d.u.value = d.open; d.open += ((near && !(top && d.n === '')) ? 1 - d.open : -d.open) * (1 - Math.exp(-dt * 4)); d.g.rotation.y = d.turn * (1 - d.open); }
  for (const f of world.fans) f.rotation.y -= calm ? 0 : dt * 2.6;
  for (const g of world.grass) { const d = Math.hypot(camera.position.x - g.c[0], camera.position.z + g.c[1], camera.position.y); g.o.geometry.instanceCount = Math.ceil(g.n * (d < 7 ? 1 : Math.max(.3, 1 - (d - 7) * .05))); }
  pace(dt); cull(me.mode !== 'walk'); renderer.render(scene, camera); hud();   // pace first: a new picture size empties the canvas
}
let ys = 1.4, spin = 1, shift = [0, 0, 62];
function framing(top, dt) {                                    // keep the house clear of the start card, and flatter from above
  const w = innerWidth, h = innerHeight, card = $('#start'), wide = w > 760, k = shift.t ? 1 - Math.exp(-dt * 4) : 1; shift.t = 1; const g = [top && card && wide ? -.13 : 0, top && card && !wide ? .2 : 0, top ? 42 : w > h ? 62 : 74]; for (let i = 0; i < 3; i++) shift[i] += (g[i] - shift[i]) * k; camera.fov = shift[2]; if (Math.abs(shift[0]) + Math.abs(shift[1]) > .002) camera.setViewOffset(w, h, shift[0] * w, shift[1] * h, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix();
}
const MID = { door: [8, 0], 'door.001': [5.05, 6], 'door.002': [10.9, 6], 'door.003': [6, 8.6], 'door.004': [10, 8.6], 'door.005': [7.95, 9.2] }, middle = (d) => MID[d.n];
let ratio = 1, sum = 0, count = 0, calmFor = 0, first = 0, locked = false;
function pace(dt) {                                            // a little less sharp when the graphics chip cannot keep up, sharper again when it can
  if (dt > .2 || me.mode === 'fly') return; sum += dt; if (++count < 24) return; const mean = sum / count, max = Math.min(devicePixelRatio, phone ? 1.6 : 1.75), min = Math.min(.72, max); sum = count = 0;
  if (locked) return; if (ratio > min) first ||= mean; else if (mean > .03 && Math.abs(mean - first) < .0012) { locked = true; ratio = max; renderer.setPixelRatio(ratio); return; }   // the browser itself holds 30 a second, so sharpness costs nothing
  if (mean > .0245 && ratio > min) { ratio = Math.max(min, ratio * (mean > .034 ? .84 : .92)); calmFor = 0; renderer.setPixelRatio(ratio); }
  else if (mean < .0175 && ratio < max) { if (++calmFor > 14) { ratio = Math.min(max, ratio * 1.08); calmFor = -30; renderer.setPixelRatio(ratio); } } else calmFor = Math.min(calmFor, 0);
}

// ------------------------------------------------------------------ sound: soft steps and a few birds, made by the browser
let ac = null, master, sound = true, lastStep = 0, nextBird = 0;
function wake() { if (ac || !sound) return; try { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = .5; master.connect(ac.destination); const n = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; wake.n = n; } catch { ac = null; } }
function steps() { if (!ac || !sound) return; if (me.bob - lastStep > .72) { lastStep = me.bob; const out = !inBox([-.1, -.1, 16.1, 12.1], me.x, me.y), wood = [5, 6].includes(me.room) || me.room === 9, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime; s.buffer = wake.n; f.type = 'lowpass'; f.frequency.value = (out && me.room !== 9 ? 900 : wood ? 420 : 620) * (.9 + Math.random() * .2); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(out ? .1 : .13, t + .008); g.gain.exponentialRampToValueAtTime(.001, t + (out ? .16 : .1)); s.connect(f).connect(g).connect(master); s.start(t, Math.random() * .8, .2); }
  if (ac.currentTime > nextBird) { nextBird = ac.currentTime + 2.5 + Math.random() * 6; const out = !inBox([0, 0, 16, 12], me.x, me.y) || me.room === 4, b = 2300 + Math.random() * 1500, n = 2 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * .13; o.frequency.setValueAtTime(b, t); o.frequency.exponentialRampToValueAtTime(b * (1.15 + Math.random() * .3), t + .05); o.frequency.exponentialRampToValueAtTime(b * .9, t + .1); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(out ? .022 : .006, t + .02); g.gain.exponentialRampToValueAtTime(.0002, t + .11); o.connect(g).connect(master); o.start(t); o.stop(t + .13); } } }

// ------------------------------------------------------------------ screen parts
let msgT = 0; const say = (s) => { const m = $('#say'); m.textContent = s; m.classList.add('on'); clearTimeout(msgT); msgT = setTimeout(() => m.classList.remove('on'), 2200); };
const mark = (k) => document.querySelectorAll('#map [data-k]').forEach((e) => e.classList.toggle('goal', +e.dataset.k === k));
const tourBtn = () => { const b = $('#tour'); b.setAttribute('aria-pressed', String(!!me.tour)); b.querySelector('span').textContent = me.tour ? 'Stop tour' : 'Tour'; };
function plan(H) {                                             // the map is drawn from the walls you bump into
  const X = (x) => (x + 2.6) * 10, Y = (y) => (14 - y) * 10, r = (b, a = '') => `<rect x="${X(b[0]).toFixed(1)}" y="${Y(b[3]).toFixed(1)}" width="${((b[2] - b[0]) * 10).toFixed(1)}" height="${((b[3] - b[1]) * 10).toFixed(1)}" ${a}/>`; let s = r([-2.6, -5.6, 21.4, 14], 'class="lawn"') + r([7.1, -5.6, 8.9, -1.9], 'class="way"') + r([6.3, -1.9, 9.7, 0], 'class="way"') + r([16.1, .6, 17.9, 10.6], 'class="deck"') + r([18.2, 1.6, 20.7, 9.4], 'class="pool"');
  for (const k of [0, 9, 1, 2, 3, 4, 5, 6, 7, 8]) { const q = ROOMS[k], b = k === '0' ? q.box : q.box; s += `<g data-k="${k}" role="button" tabindex="0" aria-label="Walk to ${low(q.name)}">${r(b, k && k !== 9 ? `class="room" style="--c:${q.tint}"` : 'class="hit"')}</g>`; }
  s += `<g class="walls">${H.obst.filter((o) => o[4] === 0 && o[0] > -.2 && o[0] < 16.2 && o[1] > -.2 && o[1] < 12.2 && (Math.min(o[2], o[3]) < .125 && Math.min(o[2], o[3]) > .065) && [0, 6, 10, 16].some((v) => Math.abs(o[0] - v) < .01 && o[2] < .13) | [0, 4.5, 6, 8, 9.2, 12].some((v) => Math.abs(o[1] - v) < .01 && o[3] < .13)).map((o) => r([o[0] - o[2], o[1] - o[3], o[0] + o[2], o[1] + o[3]])).join('')}</g>`;
  s += '<g class="tree"><circle cx="106" cy="77.5" r="7"/><circle cx="14" cy="176" r="11"/><circle cx="222" cy="19" r="11"/><circle cx="13" cy="14" r="11"/><circle cx="215" cy="173" r="11"/></g>' + '<g class="names"><text x="56" y="114">Living</text><text x="106" y="117">Hall</text><text x="156" y="114">Kitchen</text><text x="56" y="54">Bed 1</text><text x="156" y="54">Bed 2</text><text x="106" y="38">Bath</text><text x="221" y="89" transform="rotate(90 221 85)">Pool</text></g><g id="you"><path d="M0-15 L-9-1 A10 10 0 0 0 9-1Z" class="cone"/><circle r="5.6"/></g>';
  $('#map svg').innerHTML = s;
  document.querySelectorAll('#map [data-k]').forEach((e) => { const go = () => { wake(); goTo(+e.dataset.k); }; e.addEventListener('click', go); e.addEventListener('keydown', (v) => { if (v.key === 'Enter' || v.key === ' ') { v.preventDefault(); v.stopPropagation(); go(); } }); });
}
function hud() {
  const y = $('#you'); if (y) { y.setAttribute('transform', `translate(${(me.x + 2.6) * 10} ${(14 - me.y) * 10}) rotate(${me.yaw * 57.2958})`); y.style.opacity = me.mode === 'above' ? 0 : 1; }
  const k = me.mode === 'above' ? -3 : roomAt(me.x, me.y); if (k !== me.room) { me.room = k; const r = ROOMS[k], e = $('#where'); e.innerHTML = k === -3 ? '<b>From above</b><i>Drag to turn, tap a room on the plan to go in</i>' : r ? `<b>${r.name}</b><i>${k && k !== 9 ? `${(r.box[2] - r.box[0]).toFixed(1)} × ${(r.box[3] - r.box[1]).toFixed(1)} m, ${k === 4 ? 'open to the sky' : 'ceiling 2.7 m'}` : k === 9 ? 'Pool 2.5 × 7.8 m' : 'The front door is straight ahead'}</i>` : '<b>Garden</b><i>Behind the house</i>'; document.querySelectorAll('#map [data-k]').forEach((q) => q.classList.toggle('here', +q.dataset.k === k)); }
}
const drag = { on: false, x: 0, y: 0, id: -1 };
function controls() {
  const cv = renderer.domElement, used = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown']);
  addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (used.has(e.code) && !(e.code === 'Space' && e.target.closest?.('button'))) e.preventDefault(); if (me.mode === 'above' && /Arrow|Key[WASD]|Enter|Space/.test(e.code) && !e.target.closest?.('button,[data-k]')) { enter(0); } keys.add(e.code); if (e.repeat) return; wake(); if (e.code === 'KeyV' || e.code === 'KeyM') me.mode === 'above' ? enter(0) : leave(); if (e.code === 'KeyT') tour(); if (e.code === 'Escape') stop(); lit(); });
  addEventListener('keyup', (e) => { keys.delete(e.code); lit(); });
  cv.addEventListener('pointerdown', (e) => { if (drag.on && e.pointerId !== drag.id) return; drag.on = true; drag.id = e.pointerId; drag.x = e.clientX; drag.y = e.clientY; cv.setPointerCapture(e.pointerId); wake(); });
  cv.addEventListener('pointermove', (e) => { if (!drag.on || e.pointerId !== drag.id) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; const q = phone ? .0056 : .0038; if (me.mode === 'above') { orbit -= dx * .005; spin = 0; } else { if (me.path) { me.path = null; me.tour = null; mark(-1); tourBtn(); } me.face = null; me.yaw += dx * q; me.pitch = Math.max(-1.2, Math.min(1.1, me.pitch - dy * q)); } });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, (e) => { if (e.pointerId === drag.id) drag.on = false; });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); if (me.mode === 'above') zoom = Math.max(.5, Math.min(1.35, zoom * Math.exp(e.deltaY * .001))); }, { passive: false });
  // the round controller: push it any way, or press one of its arrows. The further you push, the faster it goes; straight stays straight
  const c = $('#pad'), knob = $('#knob'); let id = null; const ramp = (v, dead) => Math.sign(v) * Math.max(0, Math.abs(v) - dead) / (1 - dead);
  const set = (e) => { const b = c.getBoundingClientRect(), h = b.width / 2; let x = (e.clientX - b.left - h) / (h * .7), y = -(e.clientY - b.top - h) / (h * .7); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } knob.style.transform = `translate(${x * h * .44}px, ${-y * h * .44}px)`; const X = ramp(x, .24), Y = ramp(y, .2); pad.x = Math.sign(X) * Math.abs(X) ** 1.5; pad.y = Math.sign(Y) * Math.min(1, Math.abs(Y) * 1.25); lit(); };
  const letGo = (e) => { if (e && e.pointerId !== id) return; id = null; pad.x = pad.y = 0; knob.style.transform = ''; lit(); };
  c.addEventListener('pointerdown', (e) => { e.preventDefault(); if (id !== null) return; id = e.pointerId; try { c.setPointerCapture(id); } catch { /* the finger is already gone */ } wake(); set(e); }); c.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) c.addEventListener(n, letGo); c.addEventListener('contextmenu', (e) => e.preventDefault()); c.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault());   // iPhone: two fingers must not zoom the page
  const calmDown = () => { keys.clear(); drag.on = false; letGo(); }; addEventListener('blur', calmDown); document.addEventListener('visibilitychange', () => document.hidden && calmDown());
  document.querySelectorAll('button').forEach((b) => b.addEventListener('click', (e) => e.detail && b.blur())); $('#go').addEventListener('click', () => { wake(); enter(0); }); $('#tour').addEventListener('click', () => { wake(); tour(); }); $('#view').addEventListener('click', () => me.mode === 'above' ? enter(0) : leave());
  $('#snd').addEventListener('click', () => { sound = !sound; $('#snd').setAttribute('aria-pressed', String(sound)); if (sound) { wake(); ac?.resume(); } else ac?.suspend(); }); addEventListener('resize', size);
}
const lit = () => { const on = { u: pad.y > .05 || keys.has('ArrowUp') || keys.has('KeyW'), d: pad.y < -.05 || keys.has('ArrowDown') || keys.has('KeyS'), l: pad.x < -.05 || keys.has('ArrowLeft'), r: pad.x > .05 || keys.has('ArrowRight') }; for (const k in on) $(`#pad .${k}`).classList.toggle('on', on[k]); };
function size() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }

// ------------------------------------------------------------------ start
export async function main() {
  const body = document.body, bar = $('#bar'), note = $('#note'), rest = $('#rest'), first = +body.dataset.first, all = +body.dataset.bytes; let got = 0; const tick = (n) => { got += n; bar.style.transform = `scaleX(${Math.min(1, got / first)})`; rest.style.transform = `scaleX(${Math.min(1, got / all)})`; };
  try {
    renderer = new THREE.WebGLRenderer({ canvas: $('#view3d'), antialias: true, powerPreference: 'high-performance' }); ratio = Math.min(devicePixelRatio, phone ? 1.4 : 1.5); renderer.setPixelRatio(ratio); renderer.toneMapping = THREE.CustomToneMapping; renderer.setOpaqueSort(nearFirst); scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(62, 1, .08, 400); size();
    const read = await stream(tick), n = new DataView((await read(4)).buffer).getUint32(0, true), H = JSON.parse(new TextDecoder().decode(await read(n))), T = [], wait = []; prepare(H); let t0 = performance.now(), k = 0;
    const need = (c) => { const m = H.mats[c.m]; return [m.map, m.orm, m.nor, c.lm].filter((i) => i !== undefined).map((i) => T[i]); };
    for (const [kind, i, len] of H.rec) {
      const B = await read(len);
      if (kind === 'p') { const w = picture(H, i, B); T[i] = w; wait.push(w.then((t) => { T[i] = t; })); }
      else if (kind === 'b') world.bases[H.bases[i]] = base(H, i, B);
      else if (kind === 'e') wait.push(reflection(i, B));
      else { const c = H.chunks[i], w = need(c); if (w.some((x) => x instanceof Promise)) wait.push(Promise.all(w).then(() => new Promise((q) => setTimeout(q))).then(() => add(H, T, c, B))); else add(H, T, c, B); }
      if (++k === H.ready) { await Promise.all(wait.splice(0)); outside(H, T); open(H); await renderer.compileAsync(scene, camera); body.dataset.ready = '1'; $('#go').disabled = false; requestAnimationFrame(frame); }
      if (performance.now() - t0 > 9) { await new Promise((q) => setTimeout(q)); t0 = performance.now(); }       // let the screen breathe between pieces
    }
    await Promise.all(wait); cellAt = -2; body.dataset.full = '1'; if (me.mode === 'above') setTimeout(() => { body.dataset.live = '1'; }, 250);
  } catch (e) { console.error(e); note.textContent = /WebGL|context/i.test(e.message) ? 'This browser cannot show 3D. Try a current Chrome, Edge, Firefox or Safari.' : 'The house did not load. Check the connection and reload the page.'; if (body.dataset.ready !== '1') body.dataset.ready = 'error'; else say('Some rooms did not load. Reload the page to try again.'); }
}
function open(H) {
  grid(H.obst, H.soft); plan(H); orbit = -.28; world.lift.value = 4.6; me.expo = .47; controls(); window.house = { cull, step, me, world, goTo, enter, leave, route, push, past, tour, camera, renderer, scene, ROOMS, pad, setOrbit: (v) => { orbit = v; spin = 0; } };
}
if (typeof document !== 'undefined') main();
