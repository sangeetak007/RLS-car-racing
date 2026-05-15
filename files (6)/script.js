/**
 * APEX DRIVE — 3D Racing Game
 * Complete game engine using Three.js r128
 * ─────────────────────────────────────────
 * Architecture:
 *   GameState      — state machine (MENU / GARAGE / RACE / PAUSE / RESULT)
 *   SceneManager   — Three.js scene, renderer, post-processing
 *   TrackBuilder   — procedural racing track with scenery
 *   CarFactory     — 3D car models built from geometry
 *   PhysicsEngine  — car physics (speed, friction, drift, collision)
 *   AIController   — opponent path-following AI
 *   RaceManager    — laps, checkpoints, timer, leaderboard
 *   AudioEngine    — Web Audio API procedural sound
 *   UIController   — all DOM interactions
 *   SaveSystem     — localStorage persistence
 */

'use strict';

/* ═══════════════════════════════════════════════════
   SAVE SYSTEM  (localStorage)
════════════════════════════════════════════════════ */
const SaveSystem = {
  KEY: 'apexdrive_save',
  defaults: {
    coins: 0,
    unlockedCars: ['viper'],
    selectedCar: 'viper',
    bestLap: null,
    settings: {
      shadows: true, bloom: true, weather: false, night: false,
      engine: true, music: true, volume: 70, ai: true, difficulty: 2, touch: false
    }
  },
  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      if (!raw) return JSON.parse(JSON.stringify(this.defaults));
      return { ...JSON.parse(JSON.stringify(this.defaults)), ...JSON.parse(raw) };
    } catch { return JSON.parse(JSON.stringify(this.defaults)); }
  },
  save(data) {
    try { localStorage.setItem(this.KEY, JSON.stringify(data)); } catch {}
  }
};

/* ═══════════════════════════════════════════════════
   CAR DEFINITIONS
════════════════════════════════════════════════════ */
const CAR_DATA = [
  { id: 'viper',   name: 'VIPER GT',     emoji: '🏎️', color: 0xff2200, price: 0,    locked: false, speed: 75, accel: 70, handling: 72, nitro: 65, maxSpeed: 180, acceleration: 0.22, turnSpeed: 0.048, driftFactor: 0.88 },
  { id: 'phantom', name: 'PHANTOM X',    emoji: '🚗', color: 0x1a1aff, price: 800,  locked: true,  speed: 85, accel: 80, handling: 78, nitro: 80, maxSpeed: 210, acceleration: 0.26, turnSpeed: 0.044, driftFactor: 0.85 },
  { id: 'shadow',  name: 'SHADOW RS',    emoji: '🏎️', color: 0x111111, price: 1500, locked: true,  speed: 92, accel: 88, handling: 90, nitro: 85, maxSpeed: 230, acceleration: 0.30, turnSpeed: 0.050, driftFactor: 0.80 },
  { id: 'nova',    name: 'NOVA BOOST',   emoji: '🚗', color: 0x00eecc, price: 2500, locked: true,  speed: 88, accel: 95, handling: 82, nitro: 98, maxSpeed: 220, acceleration: 0.28, turnSpeed: 0.046, driftFactor: 0.82 },
  { id: 'titan',   name: 'TITAN ULTRA',  emoji: '🏎️', color: 0xffaa00, price: 4000, locked: true,  speed: 98, accel: 90, handling: 75, nitro: 90, maxSpeed: 250, acceleration: 0.32, turnSpeed: 0.040, driftFactor: 0.78 },
  { id: 'wraith',  name: 'WRAITH ZX',    emoji: '🚗', color: 0x9900ff, price: 6000, locked: true,  speed: 95, accel: 85, handling: 95, nitro: 88, maxSpeed: 240, acceleration: 0.29, turnSpeed: 0.054, driftFactor: 0.83 },
];

/* ═══════════════════════════════════════════════════
   TRACK WAYPOINTS  (circular oval + chicanes)
════════════════════════════════════════════════════ */
function buildTrackPoints() {
  // Returns array of {x,z} waypoints forming a smooth racing circuit
  const pts = [];
  const R = 180, r = 80;
  const segments = 64;
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    // Figure-8 style track with chicane
    const x = R * Math.sin(t) + 60 * Math.sin(2 * t);
    const z = r * Math.cos(t) + 30 * Math.cos(3 * t);
    pts.push({ x, z });
  }
  return pts;
}

/* ═══════════════════════════════════════════════════
   AUDIO ENGINE  (Web Audio API — procedural)
════════════════════════════════════════════════════ */
const AudioEngine = {
  ctx: null,
  engineGain: null,
  engineOsc: null,
  engineOsc2: null,
  enabled: true,
  volume: 0.7,
  initialized: false,

  init() {
    if (this.initialized) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;
      this.masterGain.connect(this.ctx.destination);

      // Engine oscillators
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 80;

      this.engineOsc2 = this.ctx.createOscillator();
      this.engineOsc2.type = 'square';
      this.engineOsc2.frequency.value = 160;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      // Distortion for engine growl
      const distortion = this.ctx.createWaveShaper();
      distortion.curve = this._makeDistortionCurve(200);
      distortion.oversample = '4x';

      // Filter to shape engine tone
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 400;
      filter.Q.value = 1.5;

      this.engineOsc.connect(distortion);
      this.engineOsc2.connect(distortion);
      distortion.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);

      this.engineOsc.start();
      this.engineOsc2.start();
      this.initialized = true;
    } catch (e) { console.warn('AudioEngine init failed:', e); }
  },

  _makeDistortionCurve(amount) {
    const n = 256, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  },

  setEngineRPM(speed, maxSpeed) {
    if (!this.initialized || !this.enabled) return;
    const ratio = Math.min(speed / maxSpeed, 1);
    const freq = 60 + ratio * 280;
    const vol = 0.05 + ratio * 0.35;
    this.engineOsc.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(freq * 2.1, this.ctx.currentTime, 0.05);
    this.engineGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.05);
  },

  playOneShot(type) {
    if (!this.initialized || !this.enabled) return;
    try {
      const osc = this.ctx.createOscillator();
      const gainNode = this.ctx.createGain();
      osc.connect(gainNode);
      gainNode.connect(this.masterGain);

      if (type === 'nitro') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(200, this.ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(800, this.ctx.currentTime + 0.3);
        gainNode.gain.setValueAtTime(0.3, this.ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.4);
        osc.start(); osc.stop(this.ctx.currentTime + 0.4);
      } else if (type === 'skid') {
        osc.type = 'square';
        const noise = this.ctx.createOscillator();
        noise.type = 'sawtooth';
        noise.frequency.value = 120;
        noise.connect(gainNode);
        gainNode.gain.setValueAtTime(0.15, this.ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.5);
        osc.frequency.value = 60;
        osc.start(); osc.stop(this.ctx.currentTime + 0.5);
        noise.start(); noise.stop(this.ctx.currentTime + 0.5);
      } else if (type === 'collision') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(100, this.ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(20, this.ctx.currentTime + 0.2);
        gainNode.gain.setValueAtTime(0.5, this.ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.3);
        osc.start(); osc.stop(this.ctx.currentTime + 0.3);
      } else if (type === 'lapComplete') {
        // Ascending tones
        [440,550,660,880].forEach((freq, i) => {
          const o = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          o.connect(g); g.connect(this.masterGain);
          o.type = 'sine';
          o.frequency.value = freq;
          const t = this.ctx.currentTime + i * 0.1;
          g.gain.setValueAtTime(0, t);
          g.gain.linearRampToValueAtTime(0.2, t + 0.05);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
          o.start(t); o.stop(t + 0.35);
        });
        return;
      }
    } catch {}
  },

  setEnabled(v) { this.enabled = v; if (this.engineGain) this.engineGain.gain.setTargetAtTime(v ? undefined : 0, this.ctx?.currentTime || 0, 0.1); },
  setVolume(v) { this.volume = v / 100; if (this.masterGain) this.masterGain.gain.value = this.volume; }
};

/* ═══════════════════════════════════════════════════
   CAR FACTORY  (Three.js procedural geometry)
════════════════════════════════════════════════════ */
const CarFactory = {
  // Builds a stylized sports-car group from basic Three.js geometry
  build(carDef, isPlayer = true) {
    const group = new THREE.Group();
    const bodyColor = carDef.color;
    const matBody = new THREE.MeshPhongMaterial({ color: bodyColor, shininess: 120, specular: 0x444444 });
    const matDark  = new THREE.MeshPhongMaterial({ color: 0x111111, shininess: 30 });
    const matGlass = new THREE.MeshPhongMaterial({ color: 0x88bbff, transparent: true, opacity: 0.5, shininess: 200 });
    const matWheel = new THREE.MeshPhongMaterial({ color: 0x222222, shininess: 20 });
    const matRim   = new THREE.MeshPhongMaterial({ color: 0xcccccc, shininess: 200, specular: 0xffffff });
    const matLight = new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0xffffaa, shininess: 200 });
    const matTailLight = new THREE.MeshPhongMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 0.4, shininess: 200 });

    // ── Body (main hull) ──────────────────────────────
    const bodyGeo = new THREE.BoxGeometry(1.8, 0.4, 4.2);
    const body = new THREE.Mesh(bodyGeo, matBody);
    body.position.y = 0.3;
    body.castShadow = true;
    group.add(body);

    // ── Cab / Roof ────────────────────────────────────
    const cabGeo = new THREE.BoxGeometry(1.5, 0.45, 2.0);
    const cab = new THREE.Mesh(cabGeo, matBody);
    cab.position.set(0, 0.72, 0.1);
    cab.castShadow = true;
    group.add(cab);

    // Windshield front
    const wfGeo = new THREE.PlaneGeometry(1.45, 0.55);
    const wf = new THREE.Mesh(wfGeo, matGlass);
    wf.position.set(0, 0.72, 1.1);
    wf.rotation.x = Math.PI * 0.1;
    group.add(wf);

    // Windshield rear
    const wrGeo = new THREE.PlaneGeometry(1.45, 0.55);
    const wr = new THREE.Mesh(wrGeo, matGlass);
    wr.position.set(0, 0.72, -0.9);
    wr.rotation.x = -Math.PI * 0.1;
    group.add(wr);

    // ── Front bumper ──────────────────────────────────
    const bumperFGeo = new THREE.BoxGeometry(1.7, 0.25, 0.3);
    const bumperF = new THREE.Mesh(bumperFGeo, matDark);
    bumperF.position.set(0, 0.15, 2.25);
    group.add(bumperF);

    // ── Rear spoiler ──────────────────────────────────
    const spoilerBaseGeo = new THREE.BoxGeometry(1.6, 0.08, 0.25);
    const spoilerBase = new THREE.Mesh(spoilerBaseGeo, matBody);
    spoilerBase.position.set(0, 0.68, -2.05);
    group.add(spoilerBase);

    const spoilerWingGeo = new THREE.BoxGeometry(1.6, 0.2, 0.06);
    const spoilerWing = new THREE.Mesh(spoilerWingGeo, matBody);
    spoilerWing.position.set(0, 0.82, -2.05);
    group.add(spoilerWing);

    // ── Headlights ────────────────────────────────────
    [[-0.65, 0.32, 2.15], [0.65, 0.32, 2.15]].forEach(([x, y, z]) => {
      const hlGeo = new THREE.BoxGeometry(0.35, 0.14, 0.08);
      const hl = new THREE.Mesh(hlGeo, matLight);
      hl.position.set(x, y, z);
      group.add(hl);
    });

    // ── Tail Lights ───────────────────────────────────
    [[-0.7, 0.32, -2.1], [0.7, 0.32, -2.1]].forEach(([x, y, z]) => {
      const tlGeo = new THREE.BoxGeometry(0.3, 0.12, 0.08);
      const tl = new THREE.Mesh(tlGeo, matTailLight);
      tl.position.set(x, y, z);
      group.add(tl);
    });

    // ── Wheels (4x) ───────────────────────────────────
    const wheelPositions = [
      { x: -0.95, z:  1.4, name: 'FL' },
      { x:  0.95, z:  1.4, name: 'FR' },
      { x: -0.95, z: -1.4, name: 'RL' },
      { x:  0.95, z: -1.4, name: 'RR' },
    ];
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.28, 16);
    const rimGeo   = new THREE.CylinderGeometry(0.20, 0.20, 0.30, 8);

    group.wheelMeshes = [];
    wheelPositions.forEach(pos => {
      const wGroup = new THREE.Group();
      const wheel = new THREE.Mesh(wheelGeo, matWheel);
      wheel.rotation.z = Math.PI / 2;
      wGroup.add(wheel);
      const rim = new THREE.Mesh(rimGeo, matRim);
      rim.rotation.z = Math.PI / 2;
      wGroup.add(rim);
      wGroup.position.set(pos.x, 0.32, pos.z);
      wGroup.name = pos.name;
      group.add(wGroup);
      group.wheelMeshes.push(wGroup);
    });

    // ── Exhaust pipes ─────────────────────────────────
    [[-0.4,-0.1], [0.4,-0.1]].forEach(([x]) => {
      const exGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.25, 8);
      const ex = new THREE.Mesh(exGeo, matDark);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(x, 0.12, -2.22);
      group.add(ex);
    });

    // Exhaust particle emitter reference
    group.exhaustPositionL = new THREE.Vector3(-0.4, 0.12, -2.3);
    group.exhaustPositionR = new THREE.Vector3( 0.4, 0.12, -2.3);

    group.castShadow = true;
    group.carDef = carDef;

    return group;
  }
};

/* ═══════════════════════════════════════════════════
   PARTICLE SYSTEM
════════════════════════════════════════════════════ */
class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.maxParticles = 400;
    this._initPool();
  }

  _initPool() {
    const geo = new THREE.SphereGeometry(0.06, 4, 4);
    this.pool = [];
    for (let i = 0; i < this.maxParticles; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.8 });
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      this.scene.add(m);
      this.pool.push({ mesh: m, life: 0, maxLife: 0, vel: new THREE.Vector3(), active: false });
    }
  }

  emit(position, type = 'exhaust', count = 3) {
    let emitted = 0;
    for (const p of this.pool) {
      if (emitted >= count) break;
      if (!p.active) {
        p.mesh.position.copy(position);
        p.active = true;
        p.mesh.visible = true;
        p.maxLife = type === 'smoke' ? 1.5 : type === 'exhaust' ? 0.6 : 0.8;
        p.life = p.maxLife;

        if (type === 'exhaust') {
          p.vel.set((Math.random()-0.5)*0.4, Math.random()*0.3, (Math.random()-0.5)*0.4 - 0.5);
          p.mesh.material.color.setHex(0x555555);
          p.mesh.scale.setScalar(0.4 + Math.random() * 0.4);
        } else if (type === 'smoke') {
          p.vel.set((Math.random()-0.5)*0.8, 0.4 + Math.random()*0.5, (Math.random()-0.5)*0.8);
          p.mesh.material.color.setHex(0xaaaaaa);
          p.mesh.scale.setScalar(0.8 + Math.random());
        } else if (type === 'nitro') {
          p.vel.set((Math.random()-0.5)*0.3, Math.random()*0.2, -1.5 - Math.random());
          p.mesh.material.color.setHex(0x00ddff);
          p.mesh.scale.setScalar(0.5 + Math.random() * 0.5);
        }
        emitted++;
      }
    }
  }

  update(dt) {
    for (const p of this.pool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; p.mesh.visible = false; continue; }
      const ratio = p.life / p.maxLife;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.y += 0.6 * dt; // gravity for smoke drift
      p.mesh.material.opacity = ratio * 0.7;
      p.mesh.scale.multiplyScalar(1 + dt * 0.4);
    }
  }
}

/* ═══════════════════════════════════════════════════
   RAIN SYSTEM
════════════════════════════════════════════════════ */
class RainSystem {
  constructor(scene) {
    this.scene = scene;
    this.drops = null;
    this.active = false;
    this._build();
  }
  _build() {
    const count = 2000;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i*3]   = (Math.random() - 0.5) * 400;
      pos[i*3+1] = Math.random() * 80;
      pos[i*3+2] = (Math.random() - 0.5) * 400;
      vel[i] = 20 + Math.random() * 20;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this._vel = vel;
    const mat = new THREE.PointsMaterial({ color: 0x88aaff, size: 0.15, transparent: true, opacity: 0.6 });
    this.drops = new THREE.Points(geo, mat);
    this.drops.visible = false;
    this.scene.add(this.drops);
  }
  setActive(v) { this.active = v; this.drops.visible = v; }
  update(dt) {
    if (!this.active) return;
    const pos = this.drops.geometry.attributes.position.array;
    for (let i = 0; i < this._vel.length; i++) {
      pos[i*3+1] -= this._vel[i] * dt;
      if (pos[i*3+1] < -1) pos[i*3+1] = 60 + Math.random() * 20;
    }
    this.drops.geometry.attributes.position.needsUpdate = true;
  }
}

/* ═══════════════════════════════════════════════════
   TRACK BUILDER
════════════════════════════════════════════════════ */
class TrackBuilder {
  constructor(scene, settings) {
    this.scene = scene;
    this.settings = settings;
    this.waypoints = buildTrackPoints();
    this.checkpoints = [];
    this.trackWidth = 22;
    this.trackMeshes = [];
  }

  build() {
    this._buildGround();
    this._buildTrackSurface();
    this._buildBarriers();
    this._buildScenery();
    this._buildLights();
    this._buildSkybox();
    this._buildMountains();
    this._placeCheckpoints();
  }

  _buildGround() {
    const geo = new THREE.PlaneGeometry(800, 800, 20, 20);
    const mat = new THREE.MeshLambertMaterial({ color: this.settings.night ? 0x0a1a0a : 0x2d5a1b });
    const ground = new THREE.Mesh(geo, mat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  _buildTrackSurface() {
    const pts = this.waypoints;
    const n = pts.length;
    const tw = this.trackWidth;

    // Build track from waypoint segments
    for (let i = 0; i < n; i++) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];

      const dx = next.x - curr.x;
      const dz = next.z - curr.z;
      const len = Math.sqrt(dx*dx + dz*dz);
      const nx = -dz / len, nz = dx / len; // normal

      // Asphalt segment
      const segGeo = new THREE.PlaneGeometry(tw, len + 1);
      const segMat = new THREE.MeshLambertMaterial({
        color: this.settings.night ? 0x1a1a1a : 0x2a2a2a
      });
      const seg = new THREE.Mesh(segGeo, segMat);
      seg.rotation.x = -Math.PI / 2;
      seg.rotation.z = -Math.atan2(dx, dz);
      seg.position.set((curr.x+next.x)/2, 0.01, (curr.z+next.z)/2);
      seg.receiveShadow = true;
      this.scene.add(seg);
      this.trackMeshes.push(seg);

      // Center line (dashed appearance via alternating segments)
      if (i % 2 === 0) {
        const lineGeo = new THREE.PlaneGeometry(0.25, len * 0.45);
        const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffaa });
        const line = new THREE.Mesh(lineGeo, lineMat);
        line.rotation.x = -Math.PI / 2;
        line.rotation.z = -Math.atan2(dx, dz);
        line.position.set((curr.x+next.x)/2, 0.02, (curr.z+next.z)/2);
        this.scene.add(line);
      }

      // White edge lines
      [-1, 1].forEach(side => {
        const edgeGeo = new THREE.PlaneGeometry(0.4, len + 1);
        const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const edge = new THREE.Mesh(edgeGeo, edgeMat);
        edge.rotation.x = -Math.PI / 2;
        edge.rotation.z = -Math.atan2(dx, dz);
        edge.position.set(
          (curr.x+next.x)/2 + nx * (tw/2 - 0.4) * side,
          0.02,
          (curr.z+next.z)/2 + nz * (tw/2 - 0.4) * side
        );
        this.scene.add(edge);
      });
    }
  }

  _buildBarriers() {
    const pts = this.waypoints;
    const n = pts.length;
    const tw = this.trackWidth;

    for (let i = 0; i < n; i++) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const dx = next.x - curr.x;
      const dz = next.z - curr.z;
      const len = Math.sqrt(dx*dx + dz*dz);
      const nx = -dz / len, nz = dx / len;

      [-1, 1].forEach(side => {
        // Armco barrier
        const bGeo = new THREE.BoxGeometry(0.3, 0.8, len + 0.5);
        const bMat = new THREE.MeshPhongMaterial({ color: 0xdddddd, shininess: 80 });
        const barrier = new THREE.Mesh(bGeo, bMat);
        barrier.rotation.y = Math.atan2(dx, dz);
        barrier.position.set(
          (curr.x+next.x)/2 + nx * (tw/2 + 0.15) * side,
          0.4,
          (curr.z+next.z)/2 + nz * (tw/2 + 0.15) * side
        );
        barrier.castShadow = true;
        this.scene.add(barrier);
        barrier.isBarrier = true;
        barrier.barrierNormal = new THREE.Vector3(nx * side, 0, nz * side);
        this.trackMeshes.push(barrier);
      });
    }
  }

  _buildScenery() {
    const treePositions = [];
    const rng = seededRandom(42);

    // Place trees randomly but avoiding the track
    for (let attempt = 0; attempt < 500; attempt++) {
      const x = (rng() - 0.5) * 500;
      const z = (rng() - 0.5) * 500;
      if (this._isOnTrack(x, z, 30)) continue;
      if (Math.abs(x) > 220 || Math.abs(z) > 220) continue;
      treePositions.push([x, z]);
    }

    treePositions.slice(0, 200).forEach(([x, z]) => {
      this._placeTree(x, z, rng);
    });

    // Buildings (in corners, away from track)
    const buildingSpots = [
      [220, 50], [-220, 50], [220, -80], [-220, -80],
      [150, 180], [-150, 180], [150, -180], [-150, -180],
      [0, 230], [0, -230],
    ];
    buildingSpots.forEach(([bx, bz]) => {
      this._placeBuilding(bx, bz, rng);
    });

    // Crowd stands
    this._placeGrandstand(60, -60, 0);
    this._placeGrandstand(-60, 60, Math.PI);
  }

  _placeTree(x, z, rng) {
    const g = new THREE.Group();
    const h = 3 + rng() * 5;
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c3a1e });
    const leafMat  = new THREE.MeshLambertMaterial({ color: 0x1a5c1a + Math.floor(rng() * 0x002200) });

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.22, h * 0.45, 6), trunkMat);
    trunk.position.y = h * 0.22;
    trunk.castShadow = true;
    g.add(trunk);

    const leaves = new THREE.Mesh(new THREE.ConeGeometry(1.2 + rng(), h * 0.7, 7), leafMat);
    leaves.position.y = h * 0.6;
    leaves.castShadow = true;
    g.add(leaves);

    g.position.set(x, 0, z);
    g.rotation.y = rng() * Math.PI * 2;
    this.scene.add(g);
  }

  _placeBuilding(x, z, rng) {
    const w = 15 + rng() * 20;
    const h = 20 + rng() * 60;
    const d = 15 + rng() * 20;
    const colors = [0x445566, 0x334455, 0x556677, 0x667788, 0x223344];
    const mat = new THREE.MeshLambertMaterial({ color: colors[Math.floor(rng() * colors.length)] });
    const building = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    building.position.set(x, h/2, z);
    building.castShadow = true;
    this.scene.add(building);

    // Windows
    const winMat = new THREE.MeshBasicMaterial({ color: this.settings.night ? 0xffee99 : 0x88aacc });
    for (let wx = -w/2 + 2; wx < w/2 - 1; wx += 3.5) {
      for (let wy = 2; wy < h - 2; wy += 4) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 2), winMat);
        win.position.set(x + wx, wy, z + d/2 + 0.05);
        this.scene.add(win);
      }
    }
  }

  _placeGrandstand(x, z, ry) {
    const mat = new THREE.MeshLambertMaterial({ color: 0x888877 });
    const seatMat = new THREE.MeshLambertMaterial({ color: 0xcc2200 });
    // Stepped structure
    for (let step = 0; step < 5; step++) {
      const stand = new THREE.Mesh(new THREE.BoxGeometry(30, 2 + step * 2, 5), mat);
      stand.position.set(x, (2 + step * 2) / 2, z + step * 5);
      stand.rotation.y = ry;
      stand.castShadow = true;
      this.scene.add(stand);
    }
  }

  _buildLights() {
    const pts = this.waypoints;
    const n = pts.length;
    const tw = this.trackWidth;

    // Place lamp posts every 5 waypoints
    for (let i = 0; i < n; i += 5) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const dx = next.x - curr.x;
      const dz = next.z - curr.z;
      const len = Math.sqrt(dx*dx + dz*dz);
      const nx = -dz / len, nz = dx / len;

      [-1, 1].forEach(side => {
        const pole = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.12, 8, 6),
          new THREE.MeshLambertMaterial({ color: 0x888888 })
        );
        pole.position.set(curr.x + nx * (tw/2 + 2) * side, 4, curr.z + nz * (tw/2 + 2) * side);
        pole.castShadow = true;
        this.scene.add(pole);

        const lampGeo = new THREE.BoxGeometry(0.3, 0.2, 0.8);
        const lampMat = new THREE.MeshPhongMaterial({ color: 0xffeeaa, emissive: 0xffeeaa, emissiveIntensity: 0.8 });
        const lamp = new THREE.Mesh(lampGeo, lampMat);
        lamp.position.set(curr.x + nx * (tw/2 + 2) * side, 8.1, curr.z + nz * (tw/2 + 2) * side);
        this.scene.add(lamp);

        if (this.settings.night || this.settings.shadows) {
          const light = new THREE.PointLight(0xffeeaa, 0.8, 30);
          light.position.set(curr.x + nx * (tw/2 + 2) * side, 8, curr.z + nz * (tw/2 + 2) * side);
          if (this.settings.shadows) light.castShadow = false; // too expensive for many lights
          this.scene.add(light);
        }
      });
    }
  }

  _buildSkybox() {
    const isNight = this.settings.night;
    const geo = new THREE.SphereGeometry(500, 32, 32);
    geo.scale(-1, 1, 1);

    // Gradient sky using vertex colors
    const topColor    = isNight ? new THREE.Color(0x020408) : new THREE.Color(0x1a6eb5);
    const bottomColor = isNight ? new THREE.Color(0x080c10) : new THREE.Color(0xe8c87a);

    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    const posArray = geo.attributes.position.array;
    const colors = new Float32Array(posArray.length);
    for (let i = 0; i < posArray.length; i += 3) {
      const y = posArray[i + 1];
      const t = Math.max(0, Math.min(1, (y + 100) / 300));
      const c = bottomColor.clone().lerp(topColor, t);
      colors[i]   = c.r;
      colors[i+1] = c.g;
      colors[i+2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.scene.add(new THREE.Mesh(geo, mat));

    // Stars (night mode)
    if (isNight) {
      const starGeo = new THREE.BufferGeometry();
      const starPos = [];
      for (let i = 0; i < 2000; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi   = Math.random() * Math.PI;
        starPos.push(460 * Math.sin(phi)*Math.cos(theta), 460 * Math.cos(phi), 460 * Math.sin(phi)*Math.sin(theta));
      }
      starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(starPos), 3));
      const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.5 });
      this.scene.add(new THREE.Points(starGeo, starMat));
    }

    // Clouds (day mode)
    if (!isNight) {
      const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
      for (let i = 0; i < 12; i++) {
        const cx = (Math.random()-0.5)*400, cy = 60+Math.random()*80, cz = (Math.random()-0.5)*400;
        for (let j = 0; j < 5; j++) {
          const r = 8 + Math.random()*10;
          const cloudPuff = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 7), cloudMat);
          cloudPuff.position.set(cx + (Math.random()-0.5)*20, cy + (Math.random()-0.5)*5, cz + (Math.random()-0.5)*20);
          this.scene.add(cloudPuff);
        }
      }
    }
  }

  _buildMountains() {
    const rng = seededRandom(99);
    const mountainPositions = [
      [300, -200], [-300, -200], [200, -350], [-200, -350], [0, -380],
      [350, 150], [-350, 150], [300, 300], [-300, 300]
    ];
    mountainPositions.forEach(([mx, mz]) => {
      const h = 60 + rng() * 120;
      const r = 40 + rng() * 60;
      const mat = new THREE.MeshLambertMaterial({
        color: this.settings.night ? 0x1a2030 : new THREE.Color().setHSL(0.6, 0.1, 0.25 + rng()*0.15)
      });
      const mountain = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8 + Math.floor(rng()*4)), mat);
      mountain.position.set(mx, h/2, mz);
      mountain.castShadow = true;
      this.scene.add(mountain);

      // Snow cap
      if (!this.settings.night) {
        const snowCap = new THREE.Mesh(new THREE.ConeGeometry(r*0.2, h*0.18, 8), new THREE.MeshLambertMaterial({ color: 0xeeeeff }));
        snowCap.position.set(mx, h - h*0.06, mz);
        this.scene.add(snowCap);
      }
    });
  }

  _placeCheckpoints() {
    const pts = this.waypoints;
    const n = pts.length;
    const numCheckpoints = 8;
    const step = Math.floor(n / numCheckpoints);

    for (let i = 0; i < numCheckpoints; i++) {
      const idx = i * step;
      const cp = { x: pts[idx].x, z: pts[idx].z, index: i, triggered: false };
      this.checkpoints.push(cp);

      // Visible checkpoint gate
      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0x00ff44 : 0xffaa00,
        transparent: true, opacity: 0.35, side: THREE.DoubleSide
      });
      const gate = new THREE.Mesh(new THREE.PlaneGeometry(this.trackWidth, 6), mat);
      const next = pts[(idx + 1) % n];
      gate.rotation.y = Math.atan2(next.x - pts[idx].x, next.z - pts[idx].z);
      gate.position.set(cp.x, 3, cp.z);
      this.scene.add(gate);
      cp.mesh = gate;
    }
  }

  _isOnTrack(x, z, margin) {
    for (const wp of this.waypoints) {
      const dx = x - wp.x, dz = z - wp.z;
      if (dx*dx + dz*dz < margin * margin) return true;
    }
    return false;
  }

  // Find closest waypoint index for a given position
  getClosestWaypointIndex(x, z) {
    let best = 0, bestDist = Infinity;
    this.waypoints.forEach((wp, i) => {
      const d = (x - wp.x)**2 + (z - wp.z)**2;
      if (d < bestDist) { bestDist = d; best = i; }
    });
    return best;
  }
}

/* ═══════════════════════════════════════════════════
   PHYSICS ENGINE
════════════════════════════════════════════════════ */
class PhysicsEngine {
  constructor(carDef) {
    this.carDef = carDef;
    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3(0, 0, 0);
    this.angle = 0;         // rotation around Y axis (radians)
    this.speed = 0;         // current forward speed (km/h)
    this.lateralVel = 0;    // sideways velocity (for drift)
    this.drifting = false;
    this.nitroCharge = 1.0; // 0-1
    this.nitroActive = false;
    this.gear = 1;
    this.topSpeedReached = 0;

    this.maxSpeed = carDef.maxSpeed;
    this.accel    = carDef.acceleration;
    this.turnSpd  = carDef.turnSpeed;
    this.driftFactor = carDef.driftFactor;
  }

  update(input, dt) {
    const { forward, backward, left, right, handbrake, nitro } = input;

    // Nitro
    if (nitro && this.nitroCharge > 0) {
      this.nitroActive = true;
      this.nitroCharge = Math.max(0, this.nitroCharge - dt * 0.4);
    } else {
      this.nitroActive = false;
      this.nitroCharge = Math.min(1, this.nitroCharge + dt * 0.12);
    }

    const nitroBoost = this.nitroActive ? 1.6 : 1.0;
    const effectiveMaxSpeed = this.maxSpeed * nitroBoost;

    // Acceleration / braking
    if (forward) {
      this.speed += this.accel * nitroBoost * dt * 60;
    } else if (backward) {
      this.speed -= this.accel * 0.7 * dt * 60;
    } else {
      // Coast
      this.speed *= (1 - 0.015 * dt * 60);
    }

    // Handbrake / drift
    if (handbrake && Math.abs(this.speed) > 20) {
      this.drifting = true;
      this.speed *= (1 - 0.03 * dt * 60);
    } else if (!handbrake) {
      this.drifting = false;
    }

    // Clamp speed
    this.speed = Math.max(-this.maxSpeed * 0.4, Math.min(effectiveMaxSpeed, this.speed));

    // Track top speed
    if (Math.abs(this.speed) > this.topSpeedReached) this.topSpeedReached = Math.abs(this.speed);

    // Steering (speed-sensitive)
    const speedRatio = Math.abs(this.speed) / this.maxSpeed;
    const turnMod = this.drifting ? 1.4 : 1.0;
    const activeTurn = (left ? -1 : right ? 1 : 0) * this.turnSpd * speedRatio * turnMod;

    if (Math.abs(this.speed) > 1) {
      this.angle += activeTurn * (this.speed > 0 ? 1 : -1) * dt * 60;
    }

    // Lateral drift physics
    if (this.drifting) {
      this.lateralVel = activeTurn * this.speed * 0.35;
    } else {
      this.lateralVel *= Math.pow(this.driftFactor, dt * 60);
    }

    // Move car
    const sinA = Math.sin(this.angle);
    const cosA = Math.cos(this.angle);
    const moveSpeed = this.speed * dt * (1/3.6); // km/h to m/s
    this.pos.x += sinA * moveSpeed + cosA * this.lateralVel * dt;
    this.pos.z += cosA * moveSpeed - sinA * this.lateralVel * dt;

    // Keep on ground
    this.pos.y = 0;

    // Gear calculation
    const gearThresholds = [0, 30, 70, 110, 150, 190, 230];
    for (let g = gearThresholds.length - 1; g >= 1; g--) {
      if (Math.abs(this.speed) >= gearThresholds[g-1]) { this.gear = g; break; }
    }
  }

  // Simple wall/barrier bounce
  bounceFromBarrier(normal) {
    this.speed *= 0.4;
    this.lateralVel = 0;
    this.pos.x += normal.x * 0.5;
    this.pos.z += normal.z * 0.5;
  }
}

/* ═══════════════════════════════════════════════════
   AI CONTROLLER
════════════════════════════════════════════════════ */
class AIController {
  constructor(carDef, startPos, startAngle, difficulty, waypoints) {
    this.physics = new PhysicsEngine(carDef);
    this.physics.pos.copy(startPos);
    this.physics.angle = startAngle;
    this.waypoints = waypoints;
    this.currentWP = Math.floor(Math.random() * waypoints.length);
    this.difficulty = difficulty; // 1-3
    this.lap = 1;
    this.totalLapTime = 0;
    this.raceFinished = false;
    this.name = 'CPU ' + (Math.floor(Math.random() * 999) + 1);

    this.speedMultiplier = 0.55 + difficulty * 0.15 + Math.random() * 0.1;
  }

  update(dt) {
    if (this.raceFinished) return;

    const wp = this.waypoints[this.currentWP];
    const dx = wp.x - this.physics.pos.x;
    const dz = wp.z - this.physics.pos.z;
    const dist = Math.sqrt(dx*dx + dz*dz);

    // Advance waypoint
    if (dist < 15) {
      this.currentWP = (this.currentWP + 1) % this.waypoints.length;
    }

    // Steering towards waypoint
    const targetAngle = Math.atan2(dx, dz);
    let angleDiff = targetAngle - this.physics.angle;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const input = {
      forward: true,
      backward: false,
      left: angleDiff < -0.06,
      right: angleDiff > 0.06,
      handbrake: Math.abs(angleDiff) > 0.5,
      nitro: Math.abs(angleDiff) < 0.1 && this.difficulty === 3
    };

    // Limit AI top speed
    if (this.physics.speed > this.physics.maxSpeed * this.speedMultiplier) {
      input.forward = false;
    }

    this.physics.update(input, dt);
    this.totalLapTime += dt;
  }
}

/* ═══════════════════════════════════════════════════
   RACE MANAGER
════════════════════════════════════════════════════ */
class RaceManager {
  constructor(trackBuilder, totalLaps = 3) {
    this.track = trackBuilder;
    this.totalLaps = totalLaps;
    this.playerLap = 1;
    this.playerCheckpoint = -1;
    this.raceTime = 0;
    this.lapStartTime = 0;
    this.bestLap = null;
    this.lapTimes = [];
    this.raceFinished = false;
    this.raceStarted = false;
  }

  start() { this.raceStarted = true; this.lapStartTime = 0; this.raceTime = 0; }

  update(dt, playerPos) {
    if (!this.raceStarted || this.raceFinished) return;
    this.raceTime += dt;

    // Check checkpoints
    for (const cp of this.track.checkpoints) {
      const dx = playerPos.x - cp.x;
      const dz = playerPos.z - cp.z;
      const dist = Math.sqrt(dx*dx + dz*dz);
      if (dist < 16 && !cp.triggered) {
        // Only count sequential checkpoints
        if (cp.index === (this.playerCheckpoint + 1) % this.track.checkpoints.length) {
          cp.triggered = true;
          this.playerCheckpoint = cp.index;

          // Crossed start/finish (checkpoint 0)
          if (cp.index === 0 && this.playerLap > 1) {
            const lapTime = this.raceTime - this.lapStartTime;
            this.lapTimes.push(lapTime);
            if (!this.bestLap || lapTime < this.bestLap) this.bestLap = lapTime;
            this.lapStartTime = this.raceTime;

            if (this.playerLap >= this.totalLaps) {
              this.raceFinished = true;
            }
          }

          // If passed finish line
          if (cp.index === 0 && this.playerLap === 1) {
            this.lapStartTime = this.raceTime;
          }

          if (cp.index === this.track.checkpoints.length - 1) {
            // Full lap completed on next start/finish pass
            this.playerLap = Math.min(this.playerLap + 1, this.totalLaps + 1);
            // Reset all checkpoint triggers for next lap
            this.track.checkpoints.forEach(c => { c.triggered = false; });
          }
        }
      }
    }
  }

  formatTime(seconds) {
    if (seconds === null || seconds === undefined) return '--:--:---';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}:${String(ms).padStart(3,'0')}`;
  }
}

/* ═══════════════════════════════════════════════════
   MINIMAP RENDERER
════════════════════════════════════════════════════ */
class Minimap {
  constructor(canvas, waypoints) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.waypoints = waypoints;
    this._computeBounds();
  }
  _computeBounds() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const wp of this.waypoints) {
      minX = Math.min(minX, wp.x); maxX = Math.max(maxX, wp.x);
      minZ = Math.min(minZ, wp.z); maxZ = Math.max(maxZ, wp.z);
    }
    this.minX = minX - 20; this.maxX = maxX + 20;
    this.minZ = minZ - 20; this.maxZ = maxZ + 20;
  }
  _toMap(x, z) {
    const cx = (x - this.minX) / (this.maxX - this.minX) * this.canvas.width;
    const cy = (z - this.minZ) / (this.maxZ - this.minZ) * this.canvas.height;
    return [cx, cy];
  }
  draw(playerPos, playerAngle, aiPositions) {
    const ctx = this.ctx;
    const w = this.canvas.width, h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Track
    ctx.beginPath();
    this.waypoints.forEach((wp, i) => {
      const [mx, mz] = this._toMap(wp.x, wp.z);
      if (i === 0) ctx.moveTo(mx, mz); else ctx.lineTo(mx, mz);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 5;
    ctx.stroke();

    // AI dots
    aiPositions.forEach(pos => {
      const [mx, mz] = this._toMap(pos.x, pos.z);
      ctx.beginPath();
      ctx.arc(mx, mz, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ff4400';
      ctx.fill();
    });

    // Player dot (arrow)
    const [px, pz] = this._toMap(playerPos.x, playerPos.z);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(playerAngle);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(-4, 5);
    ctx.lineTo(4, 5);
    ctx.closePath();
    ctx.fillStyle = '#e8ff00';
    ctx.fill();
    ctx.restore();
  }
}

/* ═══════════════════════════════════════════════════
   SPEEDOMETER CANVAS RENDERER
════════════════════════════════════════════════════ */
class Speedometer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = canvas.width;
    this.h = canvas.height;
  }
  draw(speed, maxSpeed) {
    const { ctx, w, h } = this;
    const cx = w / 2, cy = h / 2, r = w * 0.42;
    ctx.clearRect(0, 0, w, h);

    // Outer ring
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#1e2230';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Arc track
    const startAngle = Math.PI * 0.75;
    const endAngle   = Math.PI * 2.25;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 6, startAngle, endAngle);
    ctx.strokeStyle = '#1e2230';
    ctx.lineWidth = 8;
    ctx.stroke();

    // Speed arc
    const ratio = Math.min(speed / maxSpeed, 1);
    const arcEnd = startAngle + ratio * (endAngle - startAngle);
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, '#00d4ff');
    gradient.addColorStop(0.7, '#e8ff00');
    gradient.addColorStop(1, '#ff4500');
    ctx.beginPath();
    ctx.arc(cx, cy, r - 6, startAngle, arcEnd);
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Tick marks
    for (let i = 0; i <= 10; i++) {
      const a = startAngle + (i / 10) * (endAngle - startAngle);
      const inner = i % 5 === 0 ? r - 20 : r - 14;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
      ctx.strokeStyle = i % 5 === 0 ? '#888' : '#444';
      ctx.lineWidth = i % 5 === 0 ? 2 : 1;
      ctx.stroke();
    }

    // Needle
    const needleAngle = startAngle + ratio * (endAngle - startAngle);
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(needleAngle) * 12, cy - Math.sin(needleAngle) * 12);
    ctx.lineTo(cx + Math.cos(needleAngle) * (r - 18), cy + Math.sin(needleAngle) * (r - 18));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Center dot
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e8ff00';
    ctx.fill();
  }
}

/* ═══════════════════════════════════════════════════
   UTILITY
════════════════════════════════════════════════════ */
function seededRandom(seed) {
  let s = seed;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}
function formatPosition(pos) {
  const suffixes = ['st','nd','rd','th'];
  return pos + (suffixes[pos - 1] || 'th');
}

/* ═══════════════════════════════════════════════════
   MAIN GAME CLASS
════════════════════════════════════════════════════ */
class ApexDriveGame {
  constructor() {
    this.state = 'MENU'; // MENU | GARAGE | SETTINGS | COUNTDOWN | RACE | PAUSE | RESULT
    this.saveData = SaveSystem.load();
    this.settings = this.saveData.settings;

    // Three.js core
    this.renderer = null;
    this.scene = null;
    this.cameras = {};
    this.activeCameraMode = 'third'; // third | cockpit | cinematic
    this.cameraModes = ['third', 'cockpit', 'cinematic'];
    this.cameraIndex = 0;

    // Game objects
    this.playerCar = null;
    this.playerPhysics = null;
    this.playerMesh = null;
    this.aiCars = [];
    this.trackBuilder = null;
    this.raceManager = null;
    this.particles = null;
    this.rain = null;
    this.minimap = null;
    this.speedometer = null;
    this.selectedCarDef = null;

    // Input state
    this.input = { forward:false, backward:false, left:false, right:false, handbrake:false, nitro:false };
    this.inputJustPressed = {};

    // Timing
    this.lastTime = 0;
    this.countdownNum = 3;
    this.countdownTimer = 0;
    this.countdownActive = false;
    this.garagePreviewAngle = 0;

    // Cinematic camera
    this.cinematicAngle = 0;
    this.cinematicRadius = 20;

    this._initRenderer();
    this._initUI();
    this._bindKeys();
    this._bindTouch();
    this._applySettings();
    this._updateCoinsDisplay();
    this._loadBestTime();

    requestAnimationFrame(t => this._loop(t));
  }

  /* ─── THREE.JS SETUP ──────────────────────────── */
  _initRenderer() {
    const canvas = document.getElementById('gameCanvas');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.settings.night ? 0.4 : 1.0;

    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      Object.values(this.cameras).forEach(cam => {
        if (cam.isPerspectiveCamera) {
          cam.aspect = window.innerWidth / window.innerHeight;
          cam.updateProjectionMatrix();
        }
      });
    });
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(this.settings.night ? 0x020408 : 0xc9dff0, 0.0012);

    // Lighting
    const ambient = new THREE.AmbientLight(this.settings.night ? 0x1a2030 : 0x404060, this.settings.night ? 0.3 : 0.6);
    this.scene.add(ambient);

    // Sun / Moon
    const sunDir = new THREE.DirectionalLight(this.settings.night ? 0x3040aa : 0xfff5e0, this.settings.night ? 0.3 : 1.2);
    sunDir.position.set(100, 200, 100);
    sunDir.castShadow = this.settings.shadows;
    sunDir.shadow.mapSize.set(2048, 2048);
    sunDir.shadow.camera.near = 1;
    sunDir.shadow.camera.far = 600;
    sunDir.shadow.camera.left = sunDir.shadow.camera.bottom = -250;
    sunDir.shadow.camera.right = sunDir.shadow.camera.top = 250;
    this.scene.add(sunDir);

    // Hemisphere light for sky/ground bounce
    this.scene.add(new THREE.HemisphereLight(this.settings.night ? 0x102030 : 0x87ceeb, this.settings.night ? 0x050510 : 0x405020, 0.4));

    // Track
    this.trackBuilder = new TrackBuilder(this.scene, this.settings);
    this.trackBuilder.build();

    // Cameras
    const aspect = window.innerWidth / window.innerHeight;
    this.cameras.third    = new THREE.PerspectiveCamera(65, aspect, 0.1, 1000);
    this.cameras.cockpit  = new THREE.PerspectiveCamera(90, aspect, 0.05, 1000);
    this.cameras.cinematic = new THREE.PerspectiveCamera(45, aspect, 0.1, 1000);
    this.activeCamera = this.cameras.third;

    // Particles & Rain
    this.particles = new ParticleSystem(this.scene);
    this.rain = new RainSystem(this.scene);
    this.rain.setActive(this.settings.weather);
  }

  _spawnPlayerCar() {
    this.selectedCarDef = CAR_DATA.find(c => c.id === this.saveData.selectedCar) || CAR_DATA[0];
    this.playerMesh = CarFactory.build(this.selectedCarDef, true);

    // Spawn at first waypoint
    const wp = this.trackBuilder.waypoints[0];
    const wp1 = this.trackBuilder.waypoints[1];
    this.playerMesh.position.set(wp.x, 0, wp.z);
    const startAngle = Math.atan2(wp1.x - wp.x, wp1.z - wp.z);
    this.playerMesh.rotation.y = startAngle;

    this.scene.add(this.playerMesh);

    this.playerPhysics = new PhysicsEngine(this.selectedCarDef);
    this.playerPhysics.pos.set(wp.x, 0, wp.z);
    this.playerPhysics.angle = startAngle;
  }

  _spawnAICars() {
    this.aiCars = [];
    if (!this.settings.ai) return;
    const aiDefs = [CAR_DATA[1], CAR_DATA[2], CAR_DATA[3]];
    const wps = this.trackBuilder.waypoints;
    aiDefs.forEach((def, i) => {
      const spawnIdx = (i + 1) * 3;
      const wp = wps[spawnIdx % wps.length];
      const wp1 = wps[(spawnIdx + 1) % wps.length];
      const angle = Math.atan2(wp1.x - wp.x, wp1.z - wp.z);
      const startPos = new THREE.Vector3(wp.x + (Math.random()-0.5)*8, 0, wp.z + (Math.random()-0.5)*8);
      const ai = new AIController(def, startPos, angle, this.settings.difficulty, wps);
      ai.mesh = CarFactory.build(def, false);
      ai.mesh.position.copy(startPos);
      ai.mesh.rotation.y = angle;
      this.scene.add(ai.mesh);
      this.aiCars.push(ai);
    });
  }

  /* ─── MAIN LOOP ──────────────────────────────── */
  _loop(timestamp) {
    requestAnimationFrame(t => this._loop(t));
    const dt = Math.min((timestamp - this.lastTime) / 1000, 0.05);
    this.lastTime = timestamp;

    if (this.state === 'MENU' || this.state === 'GARAGE' || this.state === 'SETTINGS') {
      // Idle render of 3D background
      this._renderIdle(dt);
    } else if (this.state === 'COUNTDOWN') {
      this._updateCountdown(dt);
      this._updateRaceVisuals(dt);
      this._render();
    } else if (this.state === 'RACE') {
      this._updateRace(dt);
      this._render();
    } else if (this.state === 'PAUSE') {
      this._render(); // Freeze game, still render
    } else if (this.state === 'RESULT') {
      this._render();
    }
  }

  _renderIdle(dt) {
    if (this.scene) {
      // Spin a preview camera around the track
      this.cinematicAngle = (this.cinematicAngle || 0) + dt * 0.1;
      if (this.cameras.cinematic) {
        const camR = 120;
        this.cameras.cinematic.position.set(
          Math.sin(this.cinematicAngle) * camR,
          30,
          Math.cos(this.cinematicAngle) * camR
        );
        this.cameras.cinematic.lookAt(0, 0, 0);
        this.renderer.render(this.scene, this.cameras.cinematic);
      }
    }
  }

  _updateCountdown(dt) {
    this.countdownTimer -= dt;
    if (this.countdownTimer <= 0) {
      this.countdownNum--;
      this.countdownTimer = 1.0;

      if (this.countdownNum <= 0) {
        // GO!
        document.getElementById('countdownNum').textContent = 'GO!';
        document.getElementById('countdownNum').style.color = '#00ff44';
        setTimeout(() => {
          document.getElementById('countdownOverlay').classList.add('hidden');
          this.state = 'RACE';
          this.raceManager.start();
          AudioEngine.init();
          document.getElementById('controlsHint').classList.remove('hidden');
          setTimeout(() => document.getElementById('controlsHint').classList.add('hidden'), 5000);
        }, 600);
        return;
      }

      const num = document.getElementById('countdownNum');
      num.textContent = this.countdownNum || 'GO!';
      num.style.color = this.countdownNum > 1 ? '#e8ff00' : '#ff4400';
      // Re-trigger animation
      num.style.animation = 'none';
      num.offsetHeight; // reflow
      num.style.animation = '';
    }
  }

  _updateRace(dt) {
    if (!this.playerPhysics || !this.raceManager) return;

    // Update player physics
    this.playerPhysics.update(this.input, dt);

    // Apply physics to mesh
    this.playerMesh.position.copy(this.playerPhysics.pos);
    this.playerMesh.rotation.y = this.playerPhysics.angle;

    // Wheel rotation
    const speed = this.playerPhysics.speed;
    const wheelRot = speed * dt * (1/3.6) / 0.32;
    this.playerMesh.wheelMeshes.forEach((w, i) => {
      w.children[0].rotation.x += wheelRot;
      w.children[1].rotation.x += wheelRot;
      // Steering on front wheels
      if (i < 2) {
        const steer = (this.input.left ? -0.4 : this.input.right ? 0.4 : 0);
        w.rotation.y = steer;
      }
    });

    // Car body roll on corners
    const roll = (this.input.left ? 0.06 : this.input.right ? -0.06 : 0) * (Math.abs(speed) / this.selectedCarDef.maxSpeed);
    this.playerMesh.rotation.z = THREE.MathUtils.lerp(this.playerMesh.rotation.z, roll, 0.1);

    // Particles
    const localExhaust = this.playerMesh.localToWorld(this.playerMesh.exhaustPositionL.clone());
    if (this.playerPhysics.nitroActive) {
      this.particles.emit(localExhaust, 'nitro', 4);
    } else if (speed > 20) {
      this.particles.emit(localExhaust, 'exhaust', 1);
    }
    if (this.playerPhysics.drifting && Math.abs(speed) > 30) {
      this.particles.emit(this.playerMesh.position.clone(), 'smoke', 3);
    }
    this.particles.update(dt);
    this.rain.update(dt);

    // Update AI
    this.aiCars.forEach(ai => {
      ai.update(dt);
      ai.mesh.position.copy(ai.physics.pos);
      ai.mesh.rotation.y = ai.physics.angle;
      ai.mesh.wheelMeshes.forEach(w => { w.children[0].rotation.x += ai.physics.speed * dt * (1/3.6) / 0.32; });
    });

    // Race manager
    this.raceManager.update(dt, this.playerPhysics.pos);

    // Update camera
    this._updateCamera(dt);

    // Audio
    AudioEngine.setEngineRPM(Math.abs(speed), this.selectedCarDef.maxSpeed);
    if (this.playerPhysics.drifting && Math.abs(speed) > 30) {
      // periodic skid sound
      if (!this._skidPlaying) {
        this._skidPlaying = true;
        AudioEngine.playOneShot('skid');
        setTimeout(() => { this._skidPlaying = false; }, 500);
      }
    }
    if (this.playerPhysics.nitroActive && !this._nitroPlaying) {
      this._nitroPlaying = true;
      AudioEngine.playOneShot('nitro');
      setTimeout(() => { this._nitroPlaying = false; }, 400);
    }

    // Update HUD
    this._updateHUD(dt);

    // Check race finish
    if (this.raceManager.raceFinished) {
      this._finishRace();
    }

    // Clear just-pressed
    this.inputJustPressed = {};
  }

  _updateCamera(dt) {
    const carPos = this.playerPhysics.pos;
    const carAngle = this.playerPhysics.angle;
    const carSpeed = this.playerPhysics.speed;

    if (this.activeCameraMode === 'third') {
      const cam = this.cameras.third;
      const behind = 8 + Math.abs(carSpeed) * 0.015;
      const height = 3.5 + Math.abs(carSpeed) * 0.005;
      const targetPos = new THREE.Vector3(
        carPos.x - Math.sin(carAngle) * behind,
        carPos.y + height,
        carPos.z - Math.cos(carAngle) * behind
      );
      cam.position.lerp(targetPos, 0.12);
      const lookAt = new THREE.Vector3(
        carPos.x + Math.sin(carAngle) * 5,
        carPos.y + 1.5,
        carPos.z + Math.cos(carAngle) * 5
      );
      cam.lookAt(lookAt);

    } else if (this.activeCameraMode === 'cockpit') {
      const cam = this.cameras.cockpit;
      cam.position.set(
        carPos.x + Math.sin(carAngle) * 0.5,
        carPos.y + 1.1,
        carPos.z + Math.cos(carAngle) * 0.5
      );
      const lookAt = new THREE.Vector3(
        carPos.x + Math.sin(carAngle) * 30,
        carPos.y + 1.1,
        carPos.z + Math.cos(carAngle) * 30
      );
      cam.lookAt(lookAt);

    } else if (this.activeCameraMode === 'cinematic') {
      const cam = this.cameras.cinematic;
      this.cinematicAngle = (this.cinematicAngle || 0) + dt * 0.25;
      const camR = 18 + Math.abs(carSpeed) * 0.04;
      cam.position.set(
        carPos.x + Math.cos(this.cinematicAngle) * camR,
        carPos.y + 5 + Math.abs(carSpeed) * 0.02,
        carPos.z + Math.sin(this.cinematicAngle) * camR
      );
      cam.lookAt(carPos.x, carPos.y + 1, carPos.z);
    }
  }

  _render() {
    if (!this.scene) return;
    const cam = this.cameras[this.activeCameraMode] || this.cameras.third;
    this.renderer.render(this.scene, cam);
  }

  /* ─── HUD ──────────────────────────────────────── */
  _updateHUD(dt) {
    const phys = this.playerPhysics;
    const race = this.raceManager;
    const speed = Math.max(0, Math.round(Math.abs(phys.speed)));

    // Speedometer
    document.getElementById('speedNum').textContent = speed;
    document.getElementById('gearNum').textContent = phys.gear;
    this.speedometer.draw(speed, this.selectedCarDef.maxSpeed * 1.1);

    // Nitro
    document.getElementById('nitroFill').style.height = (phys.nitroCharge * 100) + '%';
    const nitroReady = document.getElementById('nitroReady');
    nitroReady.style.color = phys.nitroCharge > 0.2 ? '#00d4ff' : '#333';

    // Race info
    const lapDisplay = Math.min(phys.speed > 5 ? race.playerLap : race.playerLap, race.totalLaps);
    document.getElementById('lapDisplay').textContent = `${lapDisplay}/${race.totalLaps}`;
    document.getElementById('raceTimer').textContent = race.formatTime(race.raceTime);
    document.getElementById('bestLapHud').textContent = race.bestLap ? race.formatTime(race.bestLap) : '--:--:---';

    // Position (naive: count AIs ahead)
    const playerWP = this.trackBuilder.getClosestWaypointIndex(phys.pos.x, phys.pos.z);
    let position = 1;
    this.aiCars.forEach(ai => {
      const aiWP = this.trackBuilder.getClosestWaypointIndex(ai.physics.pos.x, ai.physics.pos.z);
      if (ai.physics.lap > race.playerLap || (ai.physics.lap === race.playerLap && aiWP > playerWP)) position++;
    });
    document.getElementById('posDisplay').textContent = formatPosition(position);

    // Drift/Nitro indicators
    const driftEl = document.getElementById('driftIndicator');
    const nitroEl = document.getElementById('nitroIndicator');
    driftEl.classList.toggle('hidden', !phys.drifting || speed < 30);
    nitroEl.classList.toggle('hidden', !phys.nitroActive);

    // Minimap
    const aiPos = this.aiCars.map(a => a.physics.pos);
    this.minimap.draw(phys.pos, phys.angle, aiPos);
  }

  /* ─── RACE START / FINISH ───────────────────────── */
  _startRace() {
    // Build scene from scratch
    if (this.scene) {
      // Clear previous scene
      while (this.scene.children.length > 0) {
        this.scene.remove(this.scene.children[0]);
      }
    }
    this._initScene();
    this._spawnPlayerCar();
    this._spawnAICars();

    this.raceManager = new RaceManager(this.trackBuilder, 3);

    // Init minimap & speedometer
    this.minimap = new Minimap(document.getElementById('minimapCanvas'), this.trackBuilder.waypoints);
    this.speedometer = new Speedometer(document.getElementById('speedCanvas'));

    // Show HUD
    document.getElementById('hud').classList.remove('hidden');

    // Countdown
    this.countdownNum = 3;
    this.countdownTimer = 1.0;
    this.state = 'COUNTDOWN';
    const overlay = document.getElementById('countdownOverlay');
    overlay.classList.remove('hidden');
    const num = document.getElementById('countdownNum');
    num.textContent = '3';
    num.style.color = '#e8ff00';

    this._updateRaceVisuals(0);
    this.activeCamera = this.cameras.third;
  }

  _updateRaceVisuals(dt) {
    if (!this.playerMesh) return;
    this._updateCamera(dt);
    if (this.particles) this.particles.update(dt);
    if (this.rain) this.rain.update(dt);
    this._render();
  }

  _finishRace() {
    this.state = 'RESULT';
    AudioEngine.playOneShot('lapComplete');

    // Award coins
    const earned = 500 + (this.raceManager.bestLap ? Math.round(60 / this.raceManager.bestLap * 200) : 0);
    this.saveData.coins += earned;
    if (!this.saveData.bestLap || this.raceManager.bestLap < this.saveData.bestLap) {
      this.saveData.bestLap = this.raceManager.bestLap;
    }
    SaveSystem.save(this.saveData);

    // Build leaderboard
    const results = [
      { name: 'YOU', time: this.raceManager.raceTime, isPlayer: true }
    ];
    this.aiCars.forEach(ai => {
      results.push({ name: ai.name, time: ai.totalLapTime * 1.2 + Math.random() * 10, isPlayer: false });
    });
    results.sort((a, b) => a.time - b.time);
    const playerPos = results.findIndex(r => r.isPlayer) + 1;
    const trophies = ['🏆','🥈','🥉','💨'];

    // Populate result screen
    document.getElementById('resultTrophy').textContent = trophies[Math.min(playerPos-1, 3)];
    document.getElementById('resultTitle').textContent = playerPos === 1 ? 'VICTORY!' : 'RACE COMPLETE';
    document.getElementById('resPos').textContent = formatPosition(playerPos);
    document.getElementById('resTime').textContent = this.raceManager.formatTime(this.raceManager.raceTime);
    document.getElementById('resBestLap').textContent = this.raceManager.formatTime(this.raceManager.bestLap);
    document.getElementById('resTopSpeed').textContent = Math.round(this.playerPhysics.topSpeedReached) + ' km/h';
    document.getElementById('resCredits').textContent = `+${earned} ◈`;

    const lbList = document.getElementById('leaderboardList');
    lbList.innerHTML = '';
    results.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'lb-row' + (r.isPlayer ? ' player' : '');
      row.innerHTML = `<span class="lb-pos">${i+1}</span><span class="lb-name">${r.name}</span><span class="lb-time">${this.raceManager.formatTime(r.time)}</span>`;
      lbList.appendChild(row);
    });

    this._updateCoinsDisplay();
    document.getElementById('resultScreen').classList.remove('hidden');
  }

  /* ─── UI BINDINGS ───────────────────────────────── */
  _initUI() {
    // Start Menu
    document.getElementById('btnPlay').onclick = () => this._beginQuickRace();
    document.getElementById('btnGarage').onclick = () => this._openGarage();
    document.getElementById('btnSettings').onclick = () => this._openSettings();
    document.getElementById('btnQuit').onclick = () => this._showToast('CLOSE YOUR BROWSER TAB TO QUIT');

    // Garage
    document.getElementById('garageBack').onclick = () => this._goToMenu();
    document.getElementById('selectCarBtn').onclick = () => this._selectCurrentGarageCar();

    // Settings
    document.getElementById('settingsBack').onclick = () => this._goToMenu();
    this._bindSettings();

    // In-race buttons
    document.getElementById('pauseBtn').onclick = () => this._togglePause();
    document.getElementById('camBtn').onclick = () => this._cycleCamera();
    document.getElementById('resumeBtn').onclick = () => this._togglePause();
    document.getElementById('restartBtn').onclick = () => { document.getElementById('pauseMenu').classList.add('hidden'); this._beginQuickRace(); };
    document.getElementById('exitRaceBtn').onclick = () => { document.getElementById('pauseMenu').classList.add('hidden'); this._endRace(); };

    // Result screen
    document.getElementById('raceAgainBtn').onclick = () => { document.getElementById('resultScreen').classList.add('hidden'); this._beginQuickRace(); };
    document.getElementById('resultMenuBtn').onclick = () => { document.getElementById('resultScreen').classList.add('hidden'); this._endRace(); };
  }

  _beginQuickRace() {
    document.getElementById('startMenu').classList.remove('active');
    document.getElementById('garageScreen').style.display = 'none';
    this._startRace();
  }

  _openGarage() {
    document.getElementById('startMenu').classList.remove('active');
    document.getElementById('garageScreen').style.display = 'flex';

    // Build car cards
    const container = document.getElementById('carCards');
    container.innerHTML = '';
    CAR_DATA.forEach(car => {
      const unlocked = this.saveData.unlockedCars.includes(car.id);
      const card = document.createElement('div');
      card.className = 'car-card' + (!unlocked ? ' locked' : '') + (car.id === this.saveData.selectedCar ? ' selected' : '');
      card.innerHTML = `
        <div class="car-card-emoji">${car.emoji}</div>
        <div class="car-card-name">${car.name}</div>
        <div class="car-card-price ${car.price === 0 ? 'free' : !unlocked ? 'locked-tag' : 'free'}">
          ${car.price === 0 ? 'FREE' : !unlocked ? `◈ ${car.price}` : '✓ OWNED'}
        </div>
        ${car.id === this.saveData.selectedCar ? '<div class="car-card-tag">SELECTED</div>' : ''}
      `;
      card.onclick = () => {
        // Try to buy
        if (!unlocked) {
          if (this.saveData.coins >= car.price) {
            this.saveData.coins -= car.price;
            this.saveData.unlockedCars.push(car.id);
            SaveSystem.save(this.saveData);
            this._updateCoinsDisplay();
            this._showToast(`UNLOCKED ${car.name}!`);
            this._openGarage(); // refresh
            return;
          } else {
            this._showToast(`NEED ◈${car.price - this.saveData.coins} MORE CREDITS`);
            return;
          }
        }
        document.querySelectorAll('.car-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        this._previewCar(car);
      };
      container.appendChild(card);
    });

    this._previewCar(CAR_DATA.find(c => c.id === this.saveData.selectedCar) || CAR_DATA[0]);
    document.getElementById('garageCoinDisplay').textContent = this.saveData.coins;
  }

  _previewCar(car) {
    this._previewingCar = car;
    document.getElementById('previewCarName').textContent = car.name;
    document.getElementById('carPreviewCanvas').textContent = car.emoji;
    document.getElementById('statSpeed').style.width = car.speed + '%';
    document.getElementById('statAccel').style.width = car.accel + '%';
    document.getElementById('statHandling').style.width = car.handling + '%';
    document.getElementById('statNitro').style.width = car.nitro + '%';
    document.getElementById('statSpeedNum').textContent = car.speed;
    document.getElementById('statAccelNum').textContent = car.accel;
    document.getElementById('statHandlingNum').textContent = car.handling;
    document.getElementById('statNitroNum').textContent = car.nitro;
  }

  _selectCurrentGarageCar() {
    if (!this._previewingCar) return;
    if (!this.saveData.unlockedCars.includes(this._previewingCar.id)) {
      this._showToast('UNLOCK THIS CAR FIRST');
      return;
    }
    this.saveData.selectedCar = this._previewingCar.id;
    SaveSystem.save(this.saveData);
    this._showToast(`${this._previewingCar.name} SELECTED!`);
    this._goToMenu();
  }

  _openSettings() {
    document.getElementById('startMenu').classList.remove('active');
    document.getElementById('settingsScreen').style.display = 'flex';
    this._syncSettingsUI();
  }

  _goToMenu() {
    ['garageScreen', 'settingsScreen'].forEach(id => document.getElementById(id).style.display = 'none');
    document.getElementById('startMenu').classList.add('active');
    this.state = 'MENU';
  }

  _endRace() {
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('controlsHint').classList.add('hidden');
    this._goToMenu();
    this._loadBestTime();
    this.state = 'MENU';
  }

  _togglePause() {
    if (this.state === 'RACE') {
      this.state = 'PAUSE';
      document.getElementById('pauseMenu').classList.remove('hidden');
    } else if (this.state === 'PAUSE') {
      this.state = 'RACE';
      document.getElementById('pauseMenu').classList.add('hidden');
    }
  }

  _cycleCamera() {
    this.cameraIndex = (this.cameraIndex + 1) % this.cameraModes.length;
    this.activeCameraMode = this.cameraModes[this.cameraIndex];
    this.activeCamera = this.cameras[this.activeCameraMode];
    const names = { third: '3RD PERSON', cockpit: 'COCKPIT', cinematic: 'CINEMATIC' };
    document.getElementById('camBtn').textContent = '📷 ' + (this.activeCameraMode === 'third' ? '3RD' : this.activeCameraMode === 'cockpit' ? 'CAB' : 'CIN');
    this._showToast(names[this.activeCameraMode] + ' CAMERA');
  }

  _bindSettings() {
    const s = this.settings;
    document.getElementById('setVolume').oninput = e => {
      s.volume = parseInt(e.target.value);
      document.getElementById('volNum').textContent = s.volume;
      AudioEngine.setVolume(s.volume);
      SaveSystem.save(this.saveData);
    };
    document.getElementById('setDifficulty').oninput = e => {
      s.difficulty = parseInt(e.target.value);
      const names = { 1: 'EASY', 2: 'MEDIUM', 3: 'HARD' };
      document.getElementById('diffNum').textContent = names[s.difficulty];
      SaveSystem.save(this.saveData);
    };
    ['setShadows','setBloom','setWeather','setNight','setEngine','setMusic','setTouch','setAI'].forEach(id => {
      document.getElementById(id).onchange = e => {
        const key = id.replace('set', '').toLowerCase();
        s[key] = e.target.checked;
        if (key === 'touch') document.getElementById('touchControls').classList.toggle('hidden', !s[key]);
        if (key === 'volume') AudioEngine.setVolume(s.volume);
        if (key === 'engine') AudioEngine.setEnabled(s.engine);
        SaveSystem.save(this.saveData);
      };
    });
  }

  _syncSettingsUI() {
    const s = this.settings;
    document.getElementById('setShadows').checked = s.shadows;
    document.getElementById('setBloom').checked = s.bloom;
    document.getElementById('setWeather').checked = s.weather;
    document.getElementById('setNight').checked = s.night;
    document.getElementById('setEngine').checked = s.engine;
    document.getElementById('setMusic').checked = s.music;
    document.getElementById('setAI').checked = s.ai;
    document.getElementById('setVolume').value = s.volume;
    document.getElementById('volNum').textContent = s.volume;
    document.getElementById('setDifficulty').value = s.difficulty;
    const diffs = { 1: 'EASY', 2: 'MEDIUM', 3: 'HARD' };
    document.getElementById('diffNum').textContent = diffs[s.difficulty];
    document.getElementById('setTouch').checked = s.touch;
  }

  _applySettings() {
    if (this.settings.touch) document.getElementById('touchControls').classList.remove('hidden');
  }

  _updateCoinsDisplay() {
    document.getElementById('coinsDisplay').textContent = this.saveData.coins;
    const gcDisp = document.getElementById('garageCoinDisplay');
    if (gcDisp) gcDisp.textContent = this.saveData.coins;
  }

  _loadBestTime() {
    const bt = document.getElementById('bestTimeDisplay');
    if (this.saveData.bestLap) {
      bt.textContent = this._formatTime(this.saveData.bestLap);
    }
  }

  _formatTime(seconds) {
    if (!seconds) return '--:--:---';
    const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60), ms = Math.floor((seconds % 1) * 1000);
    return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}:${String(ms).padStart(3,'0')}`;
  }

  /* ─── KEYBOARD INPUT ─────────────────────────────── */
  _bindKeys() {
    window.addEventListener('keydown', e => {
      if (e.repeat) return;
      switch (e.code) {
        case 'KeyW': case 'ArrowUp':    this.input.forward   = true; break;
        case 'KeyS': case 'ArrowDown':  this.input.backward  = true; break;
        case 'KeyA': case 'ArrowLeft':  this.input.left      = true; break;
        case 'KeyD': case 'ArrowRight': this.input.right     = true; break;
        case 'Space':    e.preventDefault(); this.input.handbrake = true; break;
        case 'ShiftLeft':case 'ShiftRight': this.input.nitro  = true; break;
        case 'KeyC':     if (this.state === 'RACE') this._cycleCamera(); break;
        case 'Escape':   if (this.state === 'RACE' || this.state === 'PAUSE') this._togglePause(); break;
      }
    });
    window.addEventListener('keyup', e => {
      switch (e.code) {
        case 'KeyW': case 'ArrowUp':    this.input.forward   = false; break;
        case 'KeyS': case 'ArrowDown':  this.input.backward  = false; break;
        case 'KeyA': case 'ArrowLeft':  this.input.left      = false; break;
        case 'KeyD': case 'ArrowRight': this.input.right     = false; break;
        case 'Space':    this.input.handbrake = false; break;
        case 'ShiftLeft':case 'ShiftRight': this.input.nitro = false; break;
      }
    });
  }

  /* ─── TOUCH INPUT ────────────────────────────────── */
  _bindTouch() {
    const bindBtn = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('touchstart', e => { e.preventDefault(); this.input[key] = true; }, { passive: false });
      el.addEventListener('touchend',   e => { e.preventDefault(); this.input[key] = false; }, { passive: false });
      el.addEventListener('mousedown', () => this.input[key] = true);
      el.addEventListener('mouseup',   () => this.input[key] = false);
    };
    bindBtn('touchLeft',  'left');
    bindBtn('touchRight', 'right');
    bindBtn('touchAccel', 'forward');
    bindBtn('touchBrake', 'backward');
    bindBtn('touchNitro', 'nitro');
    bindBtn('touchHandbrake', 'handbrake');
  }

  /* ─── TOAST NOTIFICATIONS ─────────────────────────── */
  _showToast(msg) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
  }
}

/* ═══════════════════════════════════════════════════
   BOOT
════════════════════════════════════════════════════ */
// Build idle background scene immediately so the menu isn't a black void
function buildMenuBackground(game) {
  game._initScene();
  // Place a few demo cars on the track for the menu background
  const demoPositions = [[0, 0], [50, 50], [-50, 30]];
  demoPositions.forEach(([x, z], i) => {
    const mesh = CarFactory.build(CAR_DATA[i % CAR_DATA.length], false);
    mesh.position.set(x, 0, z);
    game.scene.add(mesh);
  });
}

window.addEventListener('DOMContentLoaded', () => {
  const game = new ApexDriveGame();
  buildMenuBackground(game);
  // Expose globally for debugging
  window._apexGame = game;
});
