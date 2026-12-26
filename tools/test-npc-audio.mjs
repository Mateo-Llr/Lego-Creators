// Vérification headless : le son de mort d'un PNJ dépend de la distance.
// Usage : node tools/test-npc-audio.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import THREE from '../node_modules/three/build/three.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listeners = {};
const addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
const played = [];
class FakeAudio {
  constructor(src) { this.src = src; this.preload = ''; this.volume = 1; }
  cloneNode() {
    const self = this;
    return {
      set volume(v) { this._volume = v; },
      get volume() { return this._volume; },
      play() { played.push({ src: self.src, volume: this._volume }); return Promise.resolve(); },
    };
  }
  play() { played.push({ src: this.src, volume: this.volume }); return Promise.resolve(); }
  pause() {}
}
const sandbox = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
  Math, JSON, Map, Set, Array, Object, Number, String, Boolean, Promise, Error,
  THREE, Audio: FakeAudio,
  scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(),
  pl: { x: 0, y: 0, z: 0 },
  ground: () => 0, blocked: () => false, cellL: () => 2, seed: 1,
  R: 0.45, HALF: 100, P: 0.4,
  localStorage: { getItem: () => '1', setItem() {} },
  document: { getElementById: () => null },
  addEventListener, dispatchEvent: e => (listeners[e.type] || []).forEach(fn => fn(e)),
  CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'npc.js'), 'utf8'), sandbox, { filename: 'npc.js' });

const NPCs = sandbox.window.NPCs;
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'OK  : ' : 'FAIL: ') + m); };

function killAt(distance) {
  played.length = 0;
  const fig = {
    root: new THREE.Group(), upper: null, head: null, hair: null, helmet: null,
    mats: [{ color: new THREE.Color(0xffffff), dispose() {} }],
  };
  const okAdopt = NPCs.adopt(fig, { x: distance, y: 0, z: 0 });
  ok(okAdopt, 'PNJ adopté à ' + distance + ' unités');
  ok(NPCs.damageAt(distance, 0, 3) === true, 'PNJ tué à ' + distance + ' unités');
  return played.length ? played[0].volume : 0;
}

const v2 = killAt(2);
const v12 = killAt(12);
const v30 = killAt(30);
const v60 = killAt(60);
const v100 = killAt(100);
console.log('Volumes : 2m=' + v2.toFixed(3) + ' 12m=' + v12.toFixed(3) + ' 30m=' + v30.toFixed(3) + ' 60m=' + v60.toFixed(3) + ' 100m=' + v100.toFixed(3));
ok(v2 > 0.9 && v2 <= 1, 'volume quasi plein tout près');
ok(v12 > 0.3 && v12 < 0.7, 'volume atténué à 12 unités');
ok(v30 < v12 && v30 > 0.05, 'volume encore plus faible à 30 unités');
ok(v60 < v30 && v60 < 0.1, 'volume très faible au loin');
ok(v100 === 0, 'aucun son au-delà de la portée');
ok(v2 > v12 && v12 > v30 && v30 > v60 && v60 > v100, 'décroissance strictement monotone avec la distance');

console.log(fails ? fails + ' échec(s)' : 'TOUT EST OK');
process.exit(fails ? 1 : 0);
