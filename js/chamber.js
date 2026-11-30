// chamber.js — a data-shaped, animated point-cloud landscape.
// Attention controls density and glow; meditation controls size and spread;
// arousal controls color and drift. Invalid samples remain faint.

import * as THREE from 'three';
import { sampleAt } from './data.js';
import { buildMeander, pointAt, rightNormal } from './spiral.js';
import { buildPointField } from './shell.js';

export const MAPPING = Object.freeze({ ds: 0.45, path: { rowLen: 44, gap: 16 }, fieldPoints: 72000 });


const FOG_COLD = new THREE.Color('#0a1022');
const FOG_WARM = new THREE.Color('#2a0b25');

function softSprite(size = 64) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}



export class DataChamber {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'nave';
    this.series = null;
    this.spiral = null;
    this._disposables = [];
    this._textures = [];
    this.beacon = null;
    this.particles = null;
    this._time = 0;
  }

  /** Turns the recording into an open, animated point-cloud landscape. */
  setSeries(series) {
    this.clear();
    this.series = series;
    const n = series.n;
    const sp = (this.spiral = buildMeander(n, { rowLen: MAPPING.path.rowLen, gap: MAPPING.path.gap, ds: MAPPING.ds }));
    const root = this.root;
    const track = (o) => { this._disposables.push(o); return o; };

    // Tens of thousands of individually data-shaped motes fill the space around the trail.
    const field = buildPointField(series, sp, MAPPING.fieldPoints);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(field.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(field.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(field.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(field.alpha, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(field.phase, 1));
    geo.setAttribute('aDrift', new THREE.BufferAttribute(field.drift, 1));
    const material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        uniform float uTime;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aPhase;
        attribute float aDrift;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vDepth;
        void main() {
          vec3 p = position;
          float flow = uTime * aDrift;
          p.x += sin(flow * 0.23 + aPhase) * 0.22;
          p.y += sin(flow * 0.41 + aPhase * 1.7) * (0.18 + aDrift * 0.18);
          p.z += cos(flow * 0.19 + aPhase) * 0.22;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * (620.0 / max(1.0, -mvPosition.z)), 1.0, 28.0);
          vColor = color;
          vAlpha = aAlpha * (0.78 + 0.22 * sin(flow * 0.7 + aPhase));
          vDepth = -mvPosition.z;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        varying float vDepth;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float radius = length(uv) * 2.0;
          float halo = exp(-5.2 * radius * radius);
          float core = exp(-24.0 * radius * radius);
          float distanceFade = 1.0 - smoothstep(85.0, 175.0, vDepth);
          float alpha = (halo * 0.55 + core * 0.78) * vAlpha * distanceFade;
          if (alpha < 0.012) discard;
          gl_FragColor = vec4(vColor * (0.68 + core * 1.9), alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    });
    const points = track(new THREE.Points(geo, material));
    points.frustumCulled = false;
    points.name = 'data-nebula';
    root.add(points);
    this.particles = { points, field };

    // One floating light marks the live playback position, without a beam or structure.
    const orbTex = softSprite(128);
    this._textures.push(orbTex);
    const orb = track(new THREE.Sprite(new THREE.SpriteMaterial({
      map: orbTex, color: 0xffedf9, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })));
    orb.scale.set(1.8, 1.8, 1);
    this.beacon = new THREE.Group();
    orb.position.y = 1.3;
    this.beacon.add(orb);
    root.add(this.beacon);
    this.setBeacon(0);
    return this;
  }

  setBeacon(idx) {
    if (!this.beacon || !this.spiral) return;
    const p = pointAt(this.spiral, idx);
    this.beacon.position.set(p.x, 0, p.z);
  }

  /** The vertex shader animates the field without per-frame CPU work. */
  update(dt) {
    if (!this.particles) return;
    this._time += Math.min(dt, 0.1);
    this.particles.points.material.uniforms.uTime.value = this._time;
  }

  /** Başlangıç duruşu: yolun başı, yürüme yönüne bakar. { x, z, yawDeg } (gerçek metre). */
  startPose() {
    const p = pointAt(this.spiral, 0);
    return { x: p.x, z: p.z, yawDeg: (p.yaw * 180) / Math.PI };
  }

  pointAt(idx) {
    return pointAt(this.spiral, idx);
  }

  clear() {
    for (const o of this._disposables) {
      if (o.parent) o.parent.remove(o);
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
    this._disposables = [];
    for (const t of this._textures) t.dispose();
    this._textures = [];
    if (this.beacon && this.beacon.parent) this.beacon.parent.remove(this.beacon);
    this.beacon = null;
    this.particles = null;
  }

  dispose() {
    this.clear();
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}

/* ------------------------------------------------------------------ */
/* Atmosfer: ziyaretçinin (veya replay'in) saniyesindeki veriyle sis    */
/* ------------------------------------------------------------------ */

export class Atmosphere {
  constructor(scene, hemi, sun) {
    this.scene = scene;
    this.cur = { att: 0.5, med: 0.5, aro: 0.5 };
    this.color = new THREE.Color().copy(FOG_COLD);
    scene.background = new THREE.Color().copy(FOG_COLD);
    scene.fog = new THREE.Fog(this.color.getHex(), 1.5, 60);
    // Eller (MeshStandard) karanlık ortamda görünsün diye sabit, yumuşak aydınlatma.
    hemi.intensity = 1.2;
    hemi.color.set(0xcdbdff);
    hemi.groundColor.set(0x2a1840);
    sun.intensity = 0.6;
    sun.color.set(0xffd8ee);
  }

  /** @param {object} series  @param {number} idx fraksiyonel indeks  @param {number} dt saniye  @param {boolean} snap anında geç */
  update(series, idx, dt, snap = false) {
    const k = snap ? 1 : 1 - Math.exp(-Math.max(0, dt) / 0.7);
    const t = {
      att: sampleAt(series, 'attention', idx),
      med: sampleAt(series, 'meditation', idx),
      aro: sampleAt(series, 'arousal', idx),
    };
    for (const key of ['att', 'med', 'aro']) this.cur[key] += (t[key] - this.cur[key]) * k;

    this.color.copy(FOG_COLD).lerp(FOG_WARM, tone(this.cur.aro));
    this.scene.background.copy(this.color);
    this.scene.fog.color.copy(this.color);
    this.scene.fog.near = 1.5;
    this.scene.fog.far = 14 + 56 * this.cur.att; // dikkat yüksek → uzağı net görürsün
    return this.cur;
  }
}


