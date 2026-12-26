// Vérification headless : empilement des Minikits + butin PNJ posé au sol (jamais crédité).
// Usage : node tools/test-loot.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import THREE from '../node_modules/three/build/three.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listeners = {};
const addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
const dispatch = (name, detail = {}) => {
  const ev = { type: name, detail, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  (listeners[name] || []).forEach(fn => fn(ev));
  return ev;
};
const makeEl = tag => ({
  tagName: tag.toUpperCase(), className: '', textContent: '', title: '', id: '', children: [], firstChild: null,
  style: { setProperty() {}, backgroundImage: '' }, dataset: {},
  getContext: () => ({ createImageData: () => ({ data: [] }), putImageData() {}, drawImage() {}, clearRect() {} }),
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  appendChild(c) { this.children.push(c); this.firstChild = this.children[0]; return c; },
  remove() {}, addEventListener() {}, setAttribute() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  animate: () => ({}), contains: () => false, blur() {},
});
const document = {
  head: makeEl('head'), body: makeEl('body'),
  createElement: makeEl, getElementById: () => null, querySelector: () => null,
  elementFromPoint: () => null, pointerLockElement: null, exitPointerLock() {},
};
const scene = new THREE.Scene();
const pl = { x: 10, y: 0, z: -4 };
const ground = () => 0;
const renderer = { compile() {}, domElement: makeEl('canvas') };
const cam = new THREE.PerspectiveCamera();
const sandbox = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
  requestAnimationFrame: f => setTimeout(f, 0), performance: { now: () => 0 },
  Math, JSON, Map, Set, Array, Object, Number, String, Boolean, Promise, Error, Intl,
  THREE, document, scene, cam, pl, ground, renderer, Element: class {},
  localStorage: { getItem: () => null, setItem() {} },
  addEventListener, dispatchEvent: dispatch,
  CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
  fetch: () => Promise.reject(new Error('aucun fetch dans ce test')),
  LDRAW_SCALE: 0.05, lin: c => c, LOOK: { envMap: 1 },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'items.js'), 'utf8'), sandbox, { filename: 'items.js' });

const interactors = [];
sandbox.window.Interactions = { register: def => interactors.push(def) };
sandbox.window.loadInventoryAssemblyModel = async () =>
  new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
vm.runInContext(fs.readFileSync(path.join(ROOT, 'inventory.js'), 'utf8'), sandbox, { filename: 'inventory.js' });

const Inv = sandbox.window.Inventory;
const Cat = sandbox.window.ItemCatalog;
let fails = 0;
const ok = (cond, msg) => { if (!cond) fails++; console.log((cond ? 'OK  : ' : 'FAIL: ') + msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dropObjects = () => scene.children.filter(o => o.userData && o.userData.inventoryWorldDrop);

ok(Cat.get('minikit').stack === 10, 'Minikit empilable (stack = 10)');
ok(Inv.count('minikit') === 1, '1 Minikit au démarrage');
ok(Inv.give('minikit', 12) === 12, 'ajout de 12 Minikits accepté');
const stacks = () => Inv.slots().filter(s => s && s.id === 'minikit').map(s => s.n);
ok(JSON.stringify(stacks()) === '[10,3]', 'stacks : 10 + 3 (total 13)');

// Butin PNJ : déposé au sol, pas crédité directement
Math.random = () => 0;   // force le tirage de la table de butin
dispatch('npc:killed', { type: 'pnj', x: 42, y: 0, z: 17 });
ok(Inv.count('minikit') === 13, 'décès PNJ : aucun Minikit crédité dans l’inventaire');
await sleep(20);
ok(dropObjects().length === 1, '1 Minikit déposé dans le monde');
const drop = dropObjects()[0];
ok(!!drop, 'objet déposé présent dans la scène');
ok(!!drop && Math.abs(drop.position.x - 42) < 1 && Math.abs(drop.position.z - 17) < 1, 'déposé près du lieu du décès');
ok(!!drop && Math.abs(drop.position.y - 0.12) < 0.01, 'posé au sol');

const reg = interactors.find(d => d.id === 'inventory-drop');
ok(!!reg, 'interaction « Ramasser » enregistrée');
const found = reg.find({ player: drop.position.clone() });
ok(found.length === 1 && found[0].label.includes('Minikit'), 'ramassage proposé à portée');
ok(found[0].run() === true, 'ramassage réussi');
ok(Inv.count('minikit') === 14, 'Minikit ramassé et ajouté au stack existant');
ok(JSON.stringify(stacks()) === '[10,4]', 'toujours 2 stacks après ramassage');
ok(dropObjects().length === 0, 'objet retiré du monde après ramassage');

// Butin sans coordonnées : posé aux pieds du joueur, jamais crédité non plus
dispatch('npc:killed', { type: 'pnj' });
ok(Inv.count('minikit') === 14, 'décès sans coordonnées : rien crédité');
await sleep(20);
ok(dropObjects().length === 1, '2e dépôt posé au sol');
const near = dropObjects()[0];
ok(!!near && Math.hypot(near.position.x - pl.x, near.position.z - pl.z) < 1, 'dépôt de repli aux pieds du joueur');
reg.find({ player: new THREE.Vector3(500, 0, 500) });
ok(near.parent === null, 'dépôt très éloigné nettoyé');

console.log(fails ? fails + ' échec(s)' : 'TOUT EST OK');
process.exit(fails ? 1 : 0);
