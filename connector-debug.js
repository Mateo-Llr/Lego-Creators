// ==========================================================================
// Menu développeur « Jonctions » (v3 : compact, à gauche, lisible sans défiler)
//
// Ce que fait ce menu :
//   1. « Direct »  : explique pourquoi la pièce en main se pose, se pose à plat, est gênée ou refusée
//                       (entonnoir de diagnostic, cause, diagnostic automatique, historique, figer / copier).
//   2. « Pièce »      : inspecte une pièce (jonctions par famille, tableau triable, contrôles de cohérence).
//   3. « Comparer »   : matrice de compatibilité entre deux pièces + ce qui manque + assemblage de test.
//   4. « Vue »  : marqueurs 3D (types, taille, transparence, numéros, pièces posées proches).
//
// Ouvrir / fermer : bouton 🔧 de la barre (mode construction), Alt+J, ou BrickDebug.toggle() en console.
//
// Marqueurs 3D :  disque plein = sortant (tenon, axe, pion…) · anneau = entrant (creux, pince, trou…)
//                 flèche = sens de sortie · trait fin vers l'intérieur = profondeur d'emboîtement.
//                 Chaque famille a sa couleur (voir l'onglet « Vue », qui sert de légende).
//
// À charger APRÈS app.js et part-builder.js. Dépend de : THREE, scene, cam, pl, color, COLORS, build,
// BrickBuilder, BrickConnectors. Les styles sont injectés ici (préfixe « jd- ») : plus aucune règle CSS
// externe n'est nécessaire — les anciennes règles #connDebug / .cd-* peuvent être supprimées.
// ==========================================================================
(() => {
  'use strict';
  if (typeof THREE === 'undefined' || typeof scene === 'undefined' || !window.BrickBuilder || !window.BrickConnectors) {
    console.warn('[Jonctions] dépendances manquantes : charger connector-debug.js après part-builder.js et app.js.');
    return;
  }

  // ------------------------------------------------------------------------
  // Constantes et dictionnaire des types
  // ------------------------------------------------------------------------
  const SCALE = typeof LDRAW_SCALE !== 'undefined' ? LDRAW_SCALE : .05;      // 1 LDU en unités du monde
  const STORE_KEY = 'brickDebug.v3';
  const HISTORY_MAX = 40;
  const STALE_MS = 2000;                                                       // au-delà : le rapport n'est plus « en direct »

  // Tous les types produits par connectors.js. `mate` = type complémentaire (celui que canConnect() accepte).
  const TYPES = {
    stud:     { color: 0x3ddc84, label: 'tenon / pion',          mate: 'socket' },
    socket:   { color: 0xff9f1a, label: 'creux / trou',          mate: 'stud' },
    bar:      { color: 0x35c7ff, label: 'axe (barre)',           mate: 'clip' },
    clip:     { color: 0xff4fd8, label: 'pince',                 mate: 'bar' },
    axle:     { color: 0x4d7cff, label: 'axe Technic (croix)',   mate: 'axlehole' },
    axlehole: { color: 0xff6b4a, label: 'trou d’axe Technic',    mate: 'axle' },
    wpin:     { color: 0xffe347, label: 'pion de roue',          mate: 'whole' },
    whole:    { color: 0xa66bff, label: 'trou de roue',          mate: 'wpin' },
    ball:     { color: 0x7cf0e0, label: 'rotule (boule)',        mate: 'bsocket' },
    bsocket:  { color: 0xff75b7, label: 'logement de rotule',    mate: 'ball' },
    finger:   { color: 0xb6f23a, label: 'charnière : doigt',     mate: 'fork' },
    fork:     { color: 0x00b8a9, label: 'charnière : fourche',   mate: 'finger' },
    tyre:     { color: 0xd0d0d0, label: 'pneu (alésage)',        mate: 'rim' },
    rim:      { color: 0x8a8a8a, label: 'jante (flasque)',       mate: 'tyre' }
  };
  const UNKNOWN = { color: 0xffffff, label: 'type inconnu', mate: null };
  const typeInfo = t => TYPES[t] || UNKNOWN;
  const typeLabel = t => (TYPES[t] ? TYPES[t].label : 'type « ' + t + ' » (inconnu du menu)');
  const typeColor = t => typeInfo(t).color;
  const SHORT = { stud: 'tenon', socket: 'creux', bar: 'axe', clip: 'pince', axle: 'croix', axlehole: 'trou croix', wpin: 'pion roue',
    whole: 'trou roue', ball: 'boule', bsocket: 'coque', finger: 'doigt', fork: 'fourche', tyre: 'pneu', rim: 'jante' };
  const typeShort = t => SHORT[t] || String(t);
  const hex = n => '#' + n.toString(16).padStart(6, '0');
  const seenUnknown = new Set();                                               // types rencontrés mais absents de TYPES

  // Raisons de refus renvoyées par collides() dans part-builder.js.
  const REASONS = [
    ['joueur',                      'le joueur occupe la place'],
    ['relief trop haut',            'le relief (terrain) est trop haut sous la pièce'],
    ['partie basse sous le relief', 'une partie basse de la pièce reste sous le terrain'],
    ['relief',                      'le relief (terrain) gêne'],
    ['tenon du terrain',            'un tenon du terrain traverse la pièce'],
    ['brique du monde',             'une brique du décor (maison, arbre…) gêne'],
    ['pièce posée',                 'une pièce déjà posée gêne'],
    ['collision',                   'un obstacle gêne']
  ];
  const explainReason = r => {
    if (!r) return '';
    const hit = REASONS.find(([k]) => r === k || r.startsWith(k));
    return hit ? hit[1] + (r !== hit[0] ? ' — ' + r.slice(hit[0].length).trim() : '') : r;
  };

  // ------------------------------------------------------------------------
  // Utilitaires
  // ------------------------------------------------------------------------
  const curColor = () => (typeof color !== 'undefined' && typeof COLORS !== 'undefined' ? COLORS[color] : 0xcccccc);
  const player = () => (typeof pl !== 'undefined' && pl ? pl : { x: 0, z: 0 });
  const inBuildMode = () => typeof build === 'undefined' || !!build;
  const fmt = (v, n = 2) => (Number.isFinite(+v) ? (+v).toFixed(n) : '—');
  const ldu = v => fmt(v / SCALE);

  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function button(parent, label, onClick, cls) {
    const b = el('button', 'jd-btn' + (cls ? ' ' + cls : ''), parent, label);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  }
  async function copyText(text, btn, idle) {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copié ✔';
    } catch (_) {
      console.log(text);
      btn.textContent = 'Voir la console';
    }
    setTimeout(() => { btn.textContent = idle; }, 1500);
  }
  const axisLabel = a => {
    const v = a.map(x => (Math.abs(x) < 1e-3 ? 0 : x));
    const i = v.findIndex(x => Math.abs(x) > .95);
    return i >= 0 ? (v[i] > 0 ? '+' : '−') + 'XYZ'[i] : '(' + a.map(x => x.toFixed(2)).join(',') + ')';
  };
  // Famille = ce que canConnect() regarde : type + sens + rayon (l'axe n'intervient pas dans la compatibilité).
  const familyKey = c => c.type + '|' + c.role + '|' + ldu(c.radius);
  const familyText = c => typeLabel(c.type) + ' ' + (c.role === 'output' ? 'sortant' : 'entrant') + ' · r ' + ldu(c.radius) + ' LDU';
  const roleText = c => (c.role === 'output' ? 'sortant' : 'entrant');

  // Provenance d'un connecteur, d'après son nom (convention de connectors.js).
  function origin(c) {
    const n = c.name || '';
    if (c.fromSource || c.source) return 'LDraw · ' + (c.source || 'source');
    if (c.interstice || /^stud-interstice/.test(n)) return 'interstice (virtuel)';
    if (/^catalog-/.test(n)) return 'catalogue';
    if (/^(pin|hole)-/.test(n)) return 'cylindre';
    if (/^(axle|axlehole)-/.test(n)) return 'croix Technic';
    if (/^socket-build/.test(n)) return 'grille';
    if (/^stud-interior/.test(n)) return 'intérieur';
    if (/^bar-grip/.test(n)) return 'prise (!HELP)';
    return n ? 'plan · ' + n : 'plan';
  }
  const flagsOf = c => {
    const f = [];
    if (c.rod) f.push('axe');
    if (c.hole) f.push('trou traversant');
    if (c.offGrid) f.push('hors grille');
    if (c.virtual || c.interstice) f.push('virtuel');
    if (c.turntable) f.push('plateau');
    if (c.confidence) f.push('conf. ' + fmt(c.confidence));
    return f;
  };

  // ------------------------------------------------------------------------
  // État (une partie est mémorisée entre deux sessions)
  // ------------------------------------------------------------------------
  const defaults = {
    ghost: true, placed: false, numbers: false, seeThrough: true,
    size: 1, nearCount: 30, tab: 'live', dock: 'left', types: {}
  };
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (_) { return {}; } })();
  const state = Object.assign({}, defaults, saved, {
    open: false, collapsed: false, partId: '', info: new Map(), inspector: null,
    hover: null, pinned: null, rowFamily: null, sort: { key: 'i', dir: 1 }, openKeys: new Set()
  });
  state.types = Object.assign({}, saved.types);
  const typeOn = t => state.types[t] !== false;                                // inconnu = visible
  function persist() {
    try {
      const { ghost, placed, numbers, seeThrough, size, nearCount, tab, dock, types } = state;
      localStorage.setItem(STORE_KEY, JSON.stringify({ ghost, placed, numbers, seeThrough, size, nearCount, tab, dock, types }));
    } catch (_) { /* stockage indisponible : on garde l'état en mémoire */ }
  }

  // ------------------------------------------------------------------------
  // Marqueurs 3D
  // ------------------------------------------------------------------------
  const disc = new THREE.CircleGeometry(1, 24);
  const ring = new THREE.RingGeometry(.72, 1, 24);
  const dot = new THREE.SphereGeometry(.05, 10, 8);
  const cone = new THREE.ConeGeometry(.07, .18, 10).rotateX(Math.PI / 2);
  const halo = new THREE.RingGeometry(1.25, 1.5, 24);
  const Z = new THREE.Vector3(0, 0, 1);
  const materials = new Map();

  function material(type, kind) {
    const key = type + '/' + kind;
    let m = materials.get(key);
    if (!m) {
      const common = { transparent: true, depthTest: !state.seeThrough, depthWrite: false };
      m = kind === 'line'
        ? new THREE.LineBasicMaterial(Object.assign({ color: typeColor(type), opacity: .95 }, common))
        : new THREE.MeshBasicMaterial(Object.assign({
          color: kind === 'halo' ? 0xffffff : typeColor(type), opacity: kind === 'halo' ? .95 : .8, side: THREE.DoubleSide
        }, common));
      m.userData.shared = true;
      materials.set(key, m);
    }
    return m;
  }
  function applyDepthTest() {
    materials.forEach(m => { m.depthTest = !state.seeThrough; m.needsUpdate = true; });
    spriteMaterials.forEach(m => { m.depthTest = !state.seeThrough; m.needsUpdate = true; });
  }
  // Jamais visés par la souris, jamais d'ombre.
  const mark = o => { o.userData.debugMarker = true; o.raycast = () => {}; o.renderOrder = 999; o.castShadow = false; o.receiveShadow = false; return o; };

  const spriteMaterials = new Map();
  function numberSprite(text) {
    let m = spriteMaterials.get(text);
    if (!m) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 32;
      const g = c.getContext('2d');
      g.font = 'bold 24px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 5; g.strokeStyle = '#000'; g.fillStyle = '#fff';
      g.strokeText(text, 32, 17); g.fillText(text, 32, 17);
      m = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: !state.seeThrough, depthWrite: false });
      spriteMaterials.set(text, m);
    }
    const s = mark(new THREE.Sprite(m));
    s.scale.set(.34, .17, 1);
    return s;
  }

  function buildMarkers(object) {
    const root = new THREE.Group();
    root.userData.debugMarker = true; root.name = 'ConnectorDebug';
    (object.userData.partConnectors || []).forEach((c, index) => {
      if (!TYPES[c.type]) noteUnknownType(c.type);
      const g = new THREE.Group();
      g.userData.debugMarker = true; g.userData.index = index; g.userData.type = c.type;
      g.position.fromArray(c.position);
      g.quaternion.setFromUnitVectors(Z, new THREE.Vector3(...c.axis).normalize());
      const r = Math.max(.04, c.radius || 0);
      const face = mark(new THREE.Mesh(c.role === 'output' ? disc : ring, material(c.type, 'fill')));
      face.scale.setScalar(r); g.add(face);
      g.add(mark(new THREE.Mesh(dot, material(c.type, 'fill'))));
      const depth = Math.max(0, c.depth || 0);
      g.add(mark(new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, .5), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -depth)]),
        material(c.type, 'line'))));
      const tip = mark(new THREE.Mesh(cone, material(c.type, 'fill'))); tip.position.z = .5; g.add(tip);
      const h = mark(new THREE.Mesh(halo, material(c.type, 'halo'))); h.scale.setScalar(r); h.visible = false; h.name = 'halo'; g.add(h);
      if (state.numbers) { const s = numberSprite(String(index)); s.position.set(0, 0, .72); s.name = 'number'; g.add(s); }
      root.add(g);
    });
    object.add(root);
    object.userData.debugOverlay = root;
    return root;
  }
  function removeMarkers(object) {
    const root = object && object.userData.debugOverlay;
    if (!root) return;
    root.traverse(n => { if (n.isLineSegments && n.geometry) n.geometry.dispose(); });   // seules les géométries de ligne sont propres à chaque marqueur
    if (root.parent) root.parent.remove(root);
    object.userData.debugOverlay = null;
  }
  const effectiveHighlight = () => state.hover || state.pinned;
  function applyFilters(object) {
    const root = object && object.userData.debugOverlay;
    if (!root) return;
    const hl = effectiveHighlight();
    root.children.forEach(g => {
      g.visible = typeOn(g.userData.type);
      const on = !!hl && hl.object === object && hl.index === g.userData.index;
      const h = g.getObjectByName('halo'); if (h) h.visible = on;
      g.scale.setScalar(state.size * (on ? 1.6 : 1));
    });
  }
  function ensure(object, wanted) {
    if (!object) return;
    if (wanted && !object.userData.debugOverlay) buildMarkers(object);
    else if (!wanted && object.userData.debugOverlay) removeMarkers(object);
    if (wanted) applyFilters(object);
  }

  // Pièces à marquer : fantôme, objets d'inspection, pièces posées les plus proches.
  const inspected = new Set();
  let lastPlacedSync = 0;
  function sync(force) {
    const ghost = BrickBuilder.getGhost();
    ensure(ghost, state.open && state.ghost);
    inspected.forEach(o => ensure(o, state.open));
    const now = performance.now();
    if (!force && now - lastPlacedSync <= 400) return;
    lastPlacedSync = now;
    const placed = BrickBuilder.getPlacedObjects();
    if (state.open && state.placed) {
      const { x, z } = player();
      const keep = new Set(placed.map(o => ({ o, d: Math.hypot(o.position.x - x, o.position.z - z) }))
        .sort((a, b) => a.d - b.d).slice(0, state.nearCount).map(e => e.o));
      placed.forEach(o => ensure(o, keep.has(o)));
    } else placed.forEach(o => { if (o.userData.debugOverlay) removeMarkers(o); });
  }
  function refreshAll() {                                                      // numéros modifiés : on reconstruit tout
    const all = new Set([BrickBuilder.getGhost(), ...inspected, ...BrickBuilder.getPlacedObjects()]);
    all.forEach(o => { if (o && o.userData.debugOverlay) removeMarkers(o); });
    sync(true);
  }
  let raf = 0;
  function loop() {
    raf = 0;
    if (!state.open) return;
    try { sync(false); } catch (e) { console.warn('[Jonctions]', e); }
    raf = requestAnimationFrame(loop);
  }
  function noteUnknownType(t) {
    if (!t || TYPES[t] || seenUnknown.has(t)) return;
    seenUnknown.add(t);
    console.warn('[Jonctions] type de connecteur inconnu du menu : « ' + t + ' » (affiché en blanc). Ajoute-le à TYPES dans connector-debug.js.');
    if (typeof renderTypeFilters === 'function') renderTypeFilters();
  }

  // ------------------------------------------------------------------------
  // Styles (injectés une seule fois) — panneau compact : tout l'essentiel tient sans défilement
  // ------------------------------------------------------------------------
  const style = el('style', '', document.head);
  style.id = 'jdStyle';
  style.textContent = `
#jdPanel{position:fixed;top:8px;z-index:9999;width:min(340px,96vw);max-height:calc(100vh - 16px);display:flex;flex-direction:column;
  background:rgba(16,18,24,.96);color:#e6e9f0;font:11.5px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;border:1px solid #333a4c;border-left:4px solid #333a4c;
  border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.55);user-select:text;overflow:hidden}
#jdPanel[hidden]{display:none}
#jdPanel.left{left:8px}#jdPanel.right{right:8px}
#jdPanel[data-res=ok]{border-left-color:#35c46f}#jdPanel[data-res=free]{border-left-color:#5a96f0}
#jdPanel[data-res=blocked]{border-left-color:#f0a030}#jdPanel[data-res=none]{border-left-color:#f0525f}
#jdPanel.collapsed .jd-tabs,#jdPanel.collapsed .jd-body{display:none}
#jdPanel *{box-sizing:border-box}
.jd-head{display:flex;align-items:center;gap:3px;padding:5px 5px 5px 8px;border-bottom:1px solid #262c3b}
.jd-pill{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 9px;border-radius:99px;background:#262b39;color:#9aa3b5;font-weight:600}
.jd-pill.ok{background:#123a26;color:#7df0a8}.jd-pill.free{background:#22314d;color:#9cc4ff}
.jd-pill.blocked{background:#4a3210;color:#ffc06b}.jd-pill.none{background:#4a181d;color:#ff8f98}
.jd-ic{background:none;border:0;color:#9aa3b5;font-size:13px;line-height:1;cursor:pointer;padding:4px 6px;border-radius:5px}
.jd-ic:hover{background:#2a3040;color:#fff}.jd-ic.on{background:#2c5fb3;color:#fff}
.jd-tabs{display:flex;border-bottom:1px solid #262c3b}
.jd-tab{flex:1;background:none;border:0;border-bottom:2px solid transparent;color:#8b94a8;padding:5px 2px;cursor:pointer;font:inherit}
.jd-tab:hover{color:#fff}.jd-tab.on{color:#fff;border-bottom-color:#5aa2ff}
.jd-body{flex:1 1 auto;min-height:0;overflow:auto;padding:7px 8px 8px;scrollbar-width:thin}
.jd-page[hidden]{display:none}
.jd-sec{margin:0 0 8px}
.jd-sec>h3{margin:0 0 3px;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#7c869b;font-weight:700}
.jd-note,.jd-warn,.jd-err,.jd-okt{margin:2px 0}
.jd-note{color:#8b94a8}.jd-warn{color:#ffc06b}.jd-err{color:#ff8f98}.jd-okt{color:#7df0a8}
.jd-row{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0;align-items:center}
.jd-btn{background:#262c3b;color:#e6e9f0;border:1px solid #38405a;border-radius:6px;padding:2px 8px;cursor:pointer;font:inherit}
.jd-btn:hover{background:#313952}.jd-btn.primary{background:#2c5fb3;border-color:#3d76d4}.jd-btn.mini{padding:0 6px;font-size:10.5px}
.jd-input,.jd-select{background:#11141b;color:#e6e9f0;border:1px solid #38405a;border-radius:6px;padding:2px 5px;font:inherit;min-width:0}
.jd-picker{display:grid;grid-template-columns:34px 84px 1fr;gap:4px;align-items:center;margin:3px 0}
.jd-lbl{color:#7c869b}
.jd-grid{display:grid;grid-template-columns:1fr 1fr;gap:1px 8px}
.jd-check{display:flex;align-items:center;gap:5px;cursor:pointer;white-space:nowrap;min-width:0}
.jd-check span{border-left:9px solid var(--c,transparent);padding-left:5px;overflow:hidden;text-overflow:ellipsis}
.jd-range{display:grid;grid-template-columns:96px 1fr 34px;gap:6px;align-items:center;margin:3px 0}
.jd-verdict{border-radius:8px;padding:6px 9px}
.jd-verdict.ok{background:#123a26;color:#7df0a8}.jd-verdict.free{background:#22314d;color:#9cc4ff}
.jd-verdict.blocked{background:#4a3210;color:#ffc06b}.jd-verdict.none{background:#4a181d;color:#ff8f98}
.jd-v1{display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:13px}
.jd-v2{margin-top:1px;color:inherit}
.jd-ctx{font:400 10.5px ui-monospace,monospace;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.jd-flow{display:flex;align-items:stretch;gap:3px;margin:6px 0}
.jd-step{flex:1;background:#1a1e29;border:1px solid #2a3040;border-radius:7px;text-align:center;padding:3px 2px;line-height:1.15}
.jd-step b{display:block;font-size:15px}
.jd-step span{font-size:9px;color:#7c869b;text-transform:uppercase;letter-spacing:.05em}
.jd-step.bad{border-color:#f0525f;background:#3a161b}.jd-step.bad b{color:#ff8f98}.jd-step.dim b{color:#667086}
.jd-arrow{align-self:center;color:#4b5468}
.jd-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin:1px 0}
.jd-line .pair{color:#7c869b;font:10.5px ui-monospace,monospace}
.jd-bar{display:flex;align-items:center;justify-content:space-between;margin:0 0 5px}
.jd-age{color:#8b94a8;font-size:10.5px}.jd-age.warn{color:#ffc06b}.jd-age.frozen{color:#9cc4ff}
details.jd-d{margin:3px 0}details.jd-d>summary{cursor:pointer;color:#8b94a8;padding:1px 0}details.jd-d>summary:hover{color:#fff}
.jd-list{margin:2px 0;padding-left:16px}.jd-list li{margin:1px 0}
.jd-hist{list-style:none;margin:0;padding:0}
.jd-hist li{display:flex;gap:6px;align-items:baseline;padding:1px 3px;border-radius:4px;cursor:pointer;white-space:nowrap}
.jd-hist li:hover,.jd-hist li.on{background:#232837}
.jd-hist .t{color:#667086;font-variant-numeric:tabular-nums}.jd-hist .m{flex:1;overflow:hidden;text-overflow:ellipsis}.jd-hist .x{color:#667086}
.jd-last{display:flex;justify-content:space-between;align-items:center;gap:6px;margin:3px 0}
.jd-table{overflow:auto;max-height:200px;border:1px solid #262c3b;border-radius:6px}
.jd-table table{border-collapse:collapse;width:100%;font:10.5px ui-monospace,monospace}
.jd-table th{position:sticky;top:0;background:#212636;text-align:left;padding:2px 5px;cursor:pointer;white-space:nowrap;color:#9aa3b5;font-weight:600}
.jd-table td{padding:1px 5px;border-top:1px solid #212636;white-space:nowrap}
.jd-table tr.pin td,.jd-table tbody tr:hover td{background:#27304a}
.jd-dot{display:inline-block;width:9px;height:9px;border-radius:50%;vertical-align:middle;margin-right:3px}
.jd-dot.ring{background:transparent!important;border:2px solid var(--c)}
.jd-chip{display:inline-flex;align-items:center;margin:1px 3px 1px 0;padding:0 7px;border-radius:99px;background:#212636;border:1px solid #333b50;cursor:pointer;white-space:nowrap}
.jd-chip.on{border-color:#5aa2ff;background:#25375b}
.jd-matrix td,.jd-matrix th{text-align:center}.jd-matrix td:first-child{text-align:left}
.jd-matrix td.yes{background:#123a26;color:#7df0a8}.jd-matrix td.no{color:#4b5468}
#connDebugBtn.jd-on{outline:2px solid #5aa2ff}
`;

  // ------------------------------------------------------------------------
  // Squelette du panneau
  // ------------------------------------------------------------------------
  const panel = el('section', 'left', document.body);
  panel.id = 'jdPanel'; panel.hidden = true;
  panel.setAttribute('aria-label', 'Jonctions des pièces (développeur)');

  const icon = (parent, glyph, title) => { const b = el('button', 'jd-ic', parent, glyph); b.type = 'button'; b.title = title; return b; };
  const head = el('div', 'jd-head', panel);
  el('strong', '', head, '🔧');
  const pill = el('span', 'jd-pill', head, 'en attente');
  const dockBtn = icon(head, '⇆', 'Changer de côté');
  const foldBtn = icon(head, '▁', 'Réduire : seul le verdict reste visible');
  const closeBtn = icon(head, '✕', 'Fermer (Alt+J)');

  const tabsBar = el('div', 'jd-tabs', panel);
  const body = el('div', 'jd-body', panel);
  const pages = {}, tabButtons = {};
  [['live', 'Direct'], ['part', 'Pièce'], ['cmp', 'Comparer'], ['show', 'Vue']].forEach(([id, label]) => {
    const b = el('button', 'jd-tab', tabsBar, label); b.type = 'button'; b.onclick = () => setTab(id);
    tabButtons[id] = b;
    pages[id] = el('div', 'jd-page', body); pages[id].hidden = true;
  });
  function setTab(id) {
    if (!pages[id]) id = 'live';
    state.tab = id; persist();
    Object.keys(pages).forEach(k => { pages[k].hidden = k !== id; tabButtons[k].classList.toggle('on', k === id); });
  }
  function applyDock() { panel.classList.toggle('right', state.dock === 'right'); panel.classList.toggle('left', state.dock !== 'right'); }
  dockBtn.onclick = () => { state.dock = state.dock === 'right' ? 'left' : 'right'; applyDock(); persist(); };
  foldBtn.onclick = () => { state.collapsed = !state.collapsed; panel.classList.toggle('collapsed', state.collapsed); foldBtn.textContent = state.collapsed ? '▣' : '▁'; };

  function section(page, title) { const s = el('div', 'jd-sec', page); if (title) el('h3', '', s, title); return s; }
  function check(parent, label, value, onChange, colorHex, title) {
    const l = el('label', 'jd-check', parent);
    const i = el('input', '', l); i.type = 'checkbox'; i.checked = value;
    const s = el('span', '', l, label); if (colorHex) s.style.setProperty('--c', colorHex);
    if (title) l.title = title;
    i.onchange = () => onChange(i.checked);
    return i;
  }
  function slider(parent, label, min, max, step, value, fmtValue, onChange) {
    const row = el('div', 'jd-range', parent);
    el('span', '', row, label);
    const input = el('input', '', row); input.type = 'range'; input.min = min; input.max = max; input.step = step; input.value = value;
    const out = el('span', '', row, fmtValue(value));
    input.oninput = () => { out.textContent = fmtValue(+input.value); onChange(+input.value); };
  }
  // <details> dont l'état ouvert / fermé survit aux redessins.
  function details(parent, key, title) {
    const d = el('details', 'jd-d', parent);
    d.open = state.openKeys.has(key);
    d.addEventListener('toggle', () => { if (d.open) state.openKeys.add(key); else state.openKeys.delete(key); });
    el('summary', '', d, title);
    return d;
  }

  // Sélecteur de pièce sur une seule ligne : étiquette · filtre · liste.
  function picker(parent, label, onChange) {
    const wrap = el('div', 'jd-picker', parent);
    el('span', 'jd-lbl', wrap, label);
    const filter = el('input', 'jd-input', wrap); filter.type = 'search'; filter.placeholder = 'filtrer…';
    const select = el('select', 'jd-select', wrap); select.setAttribute('aria-label', label);
    let all = [];
    function fill() {
      const q = filter.value.trim().toLowerCase(), prev = select.value;
      select.textContent = '';
      let shown = 0;
      for (const p of all) {
        if (q && !(p.id + ' ' + p.name).toLowerCase().includes(q)) continue;
        if (shown++ >= 400) break;
        el('option', '', select, p.id + ' — ' + p.name).value = p.id;
      }
      if (prev && [...select.options].some(o => o.value === prev)) select.value = prev;
    }
    filter.oninput = fill;
    filter.onkeydown = e => { if (e.key === 'Enter' && select.options.length) { select.selectedIndex = 0; select.onchange(); } };
    select.onchange = () => { if (onChange) onChange(select.value); };
    return {
      setList(list) { all = list; fill(); },
      get value() { return select.value; },
      set value(v) {
        if (!v) return;
        if (![...select.options].some(o => o.value === v)) { filter.value = ''; fill(); }
        select.value = v;
      }
    };
  }

  // ------------------------------------------------------------------------
  // Onglet « Vue » (sert aussi de légende)
  // ------------------------------------------------------------------------
  const secShow = section(pages.show, 'Marqueurs 3D');
  const showChecks = el('div', 'jd-grid', secShow);
  check(showChecks, 'Fantôme', state.ghost, v => { state.ghost = v; persist(); sync(true); }, null, 'Jonctions de la pièce en main');
  check(showChecks, 'Posées proches', state.placed, v => { state.placed = v; persist(); sync(true); }, null, 'Jonctions des pièces posées les plus proches');
  check(showChecks, 'Numéros', state.numbers, v => { state.numbers = v; persist(); refreshAll(); });
  check(showChecks, 'À travers', state.seeThrough, v => { state.seeThrough = v; persist(); applyDepthTest(); }, null, 'Visibles à travers les pièces');
  slider(secShow, 'Taille', .5, 3, .1, state.size, v => '×' + v.toFixed(1), v => { state.size = v; persist(); sync(true); });
  slider(secShow, 'Pièces posées', 5, 100, 5, state.nearCount, v => String(v), v => { state.nearCount = v; persist(); sync(true); });

  const secTypes = section(pages.show, 'Familles');
  const typeBox = el('div', 'jd-grid', secTypes);
  const typeBtns = el('div', 'jd-row', secTypes);
  button(typeBtns, 'Tout', () => setAllTypes(true), 'mini');
  button(typeBtns, 'Aucun', () => setAllTypes(false), 'mini');
  function renderTypeFilters() {
    typeBox.textContent = '';
    [...Object.keys(TYPES), ...seenUnknown].forEach(t =>
      check(typeBox, typeShort(t), typeOn(t), v => { state.types[t] = v; persist(); sync(true); renderPart(); }, hex(typeColor(t)), typeLabel(t)));
  }
  function setAllTypes(on) { Object.keys(TYPES).concat([...seenUnknown]).forEach(t => { state.types[t] = on; }); persist(); renderTypeFilters(); sync(true); renderPart(); }
  renderTypeFilters();
  el('p', 'jd-note', secTypes, '● plein = sortant · ○ anneau = entrant · flèche = sens · trait = profondeur.');

  // ------------------------------------------------------------------------
  // Onglet « Direct » : rapport de visée, lisible d'un coup d'œil
  // ------------------------------------------------------------------------
  const livePage = pages.live;
  const liveBar = el('div', 'jd-bar', livePage);
  const ageEl = el('span', 'jd-age', liveBar, '');
  const barBtns = el('span', '', liveBar);
  const btnFreeze = icon(barBtns, '⏸', 'Figer le rapport pour le lire tranquillement');
  btnFreeze.onclick = () => toggleFreeze();
  const btnLiveCopy = icon(barBtns, '📋', 'Copier le rapport complet (JSON)');
  btnLiveCopy.onclick = () => copyText(JSON.stringify(reportExport(), null, 1), btnLiveCopy, '📋');
  const btnClearHist = icon(barBtns, '🗑', 'Vider l’historique');
  btnClearHist.onclick = () => { history.length = 0; lastBad = null; frozen = null; btnFreeze.textContent = '⏸'; btnFreeze.classList.remove('on'); liveSig = ''; renderLive(); };
  const liveBody = el('div', '', livePage);

  const history = [];                    // { id, key, snap, first, last, n }
  let historySeq = 0, currentSig = '', lastBad = null, frozen = null, liveSig = '', liveTime = 0;

  const cloneReport = r => { try { return JSON.parse(JSON.stringify(r)); } catch (_) { return Object.assign({}, r); } };
  const reportKey = r => [r.partId, r.targetKind, r.result, r.reason, r.parents, r.compatibleParents, r.poses, r.childConnectors].join('|');

  function pollReport() {
    const r = BrickBuilder.getDebugReport();
    if (!r) return null;
    const key = reportKey(r);
    if (key !== currentSig) {
      currentSig = key;
      const entry = { id: ++historySeq, key, snap: cloneReport(r), first: r.time, last: r.time, n: 1 };
      history.unshift(entry);
      if (history.length > HISTORY_MAX) history.pop();
      if (r.result === 'none' || r.result === 'blocked') lastBad = entry;
    } else if (history[0]) {
      history[0].last = r.time; history[0].n++;
      history[0].snap = cloneReport(r);
    }
    return r;
  }
  function setFrozen(entry) {
    frozen = entry;
    btnFreeze.textContent = frozen ? '▶' : '⏸';
    btnFreeze.title = frozen ? 'Reprendre le direct' : 'Figer le rapport pour le lire tranquillement';
    btnFreeze.classList.toggle('on', !!frozen);
    liveSig = ''; renderLive();
  }
  const toggleFreeze = () => setFrozen(frozen ? null : (history[0] || null));
  function reportExport() {
    const cur = BrickBuilder.getDebugReport();
    const view = frozen ? frozen.snap : (cur ? cloneReport(cur) : null);
    return {
      report: view, diagnostic: view ? diagnose(view).map(d => d.level + ' : ' + d.text) : [],
      lastRefusal: lastBad ? lastBad.snap : null,
      history: history.map(h => ({ n: h.n, partId: h.snap.partId, targetKind: h.snap.targetKind, result: h.snap.result, reason: h.snap.reason, parents: h.snap.parents, compatibleParents: h.snap.compatibleParents, poses: h.snap.poses }))
    };
  }

  // Diagnostic : peu de phrases, courtes, sans redite. `tag` : 'cause' = raison du verdict, 'hint' = touches utiles.
  function diagnose(r) {
    const out = [];
    const add = (level, text, tag) => out.push({ level, text, tag });
    if (!r.childConnectors) add('err', 'Pièce en main sans jonction : pose à plat seulement (voir l’onglet Pièce).');
    if (r.targetKind === 'part' && !r.parents) add('warn', 'Face visée sans jonction (face lisse, ou écartée par le filtre de face).');
    if (r.parents && !r.compatibleParents && r.childConnectors) add('err', 'Rien de compatible entre la cible et la pièce en main (type, sens ou rayon).');
    if (r.compatibleParents && !r.poses) add('warn', r.slideMode ? 'Compatible, mais aucun plan de glissement réalisable.' : 'Compatible, mais aucune pose réalisable (assemblage en cours ?).');
    if (r.result === 'blocked') add('err', explainReason(r.reason) || 'raison inconnue', 'cause');
    else if (r.result === 'none') add('err', explainReason(r.reason) || 'aucune surface posable', 'cause');
    else if (r.result === 'free' && !out.length) add('info', 'Aucune jonction compatible sur la face visée.');
    if (r.rollChoices > 1) add('info', 'R / V : ' + r.rollChoices + ' orientations', 'hint');
    if (r.holeChoices > 1) add('info', 'H : ' + r.holeChoices + ' trous', 'hint');
    if (r.slideMode) add('info', 'mode glissement', 'hint');
    return out;
  }
  const levelClass = { err: 'jd-err', warn: 'jd-warn', info: 'jd-note', ok: 'jd-okt' };
  const levelIcon = { err: '✖ ', warn: '⚠ ', info: 'ℹ ', ok: '✔ ' };
  const VERDICT = {
    ok: ['ok', '✔', 'Emboîtement trouvé'],
    free: ['free', '◻', 'Pose à plat'],
    blocked: ['blocked', '◼', 'Emboîtement gêné'],
    none: ['none', '✖', 'Pose impossible']
  };
  const verdictOf = r => VERDICT[r.result] || ['none', '?', String(r.result)];

  // Raison d'incompatibilité, en bref : « même sens », « stud ✕ bar », « rayons 2.40 ≠ 4.00 LDU ».
  function shortWhy(reason) {
    return String(reason || '').split(', ').map(p => {
      if (/^deux connecteurs/.test(p)) return 'même sens';
      let m = p.match(/^types incompatibles \((.+?) \/ (.+?)\)/);
      if (m) return m[1] + ' ✕ ' + m[2];
      m = p.match(/^rayons différents \(([\d.]+) \/ ([\d.]+)\)/);
      if (m) return 'rayons ' + ldu(+m[1]) + ' ≠ ' + ldu(+m[2]) + ' LDU';
      return p;
    }).join(' · ');
  }
  const whyText = r => (REASONS.some(([k]) => r === k || String(r).startsWith(k)) ? explainReason(r) : shortWhy(r));

  function renderFunnel(parent, r) {
    const steps = [['en main', r.childConnectors || 0, 'jonctions de la pièce en main'],
      ['visées', r.parents || 0, 'jonctions de la cible (' + r.targetKind + ') candidates'],
      ['compat.', r.compatibleParents || 0, 'compatibles avec la pièce en main (canConnect)'],
      ['poses', r.poses || 0, 'poses candidates générées']];
    const row = el('div', 'jd-flow', parent);
    let broken = false;
    steps.forEach(([label, n, tip], i) => {
      if (i) el('span', 'jd-arrow', row, '›');
      const bad = !broken && n === 0;
      if (bad) broken = true;
      const cell = el('div', 'jd-step' + (bad ? ' bad' : n === 0 ? ' dim' : ''), row);
      cell.title = tip;
      el('b', '', cell, String(n)); el('span', '', cell, label);
    });
  }

  function renderReport(parent, r) {
    const [cls, glyph, text] = verdictOf(r), diag = diagnose(r);
    const cause = diag.find(d => d.tag === 'cause');
    const v = el('div', 'jd-verdict ' + cls, parent);
    const v1 = el('div', 'jd-v1', v);
    el('span', '', v1, glyph + ' ' + text);
    el('span', 'jd-ctx', v1, r.partId + ' → ' + r.targetKind).title = 'pièce en main → cible visée';
    if (cause) el('div', 'jd-v2', v, cause.text);
    renderFunnel(parent, r);

    const rest = diag.filter(d => !d.tag);
    rest.slice(0, 2).forEach(d => el('p', levelClass[d.level], parent, levelIcon[d.level] + d.text));
    if (rest.length > 2) { const d = details(parent, 'diag', '+ ' + (rest.length - 2) + ' remarque(s)'); rest.slice(2).forEach(x => el('p', levelClass[x.level], d, levelIcon[x.level] + x.text)); }
    const hints = diag.filter(d => d.tag === 'hint');
    if (hints.length) el('p', 'jd-note', parent, hints.map(h => h.text).join(' · '));

    // Pourquoi les jonctions visées ne s'emboîtent pas : regroupé par raison.
    if (r.tried && r.tried.length) {
      const groups = new Map();
      r.tried.forEach(t => {
        const w = whyText(t.reason), g = groups.get(w) || groups.set(w, { n: 0, ex: t.parent + ' ↔ ' + t.child }).get(w);
        g.n++;
      });
      const list = [...groups.entries()];
      const line = (box, [w, g]) => { const l = el('div', 'jd-line', box); l.title = g.ex; el('span', 'jd-err', l, '✖ ' + w + (g.n > 1 ? ' ×' + g.n : '') + '  '); el('span', 'pair', l, g.ex); };
      list.slice(0, 3).forEach(e => line(parent, e));
      if (list.length > 3) { const d = details(parent, 'tried', '+ ' + (list.length - 3) + ' autre(s) raison(s)'); list.slice(3).forEach(e => line(d, e)); }
    }
    if (r.notes && r.notes.length) {
      const d = details(parent, 'notes', 'Journal de la recherche (' + r.notes.length + ')');
      const ul = el('ul', 'jd-list', d);
      r.notes.forEach(n => el('li', '', ul, n));
    }
  }
  function updateAge() {
    if (frozen) { ageEl.className = 'jd-age frozen'; ageEl.textContent = '⏸ figé'; return; }
    const age = (Date.now() - liveTime) / 1000;
    if (liveTime && Date.now() - liveTime > STALE_MS) { ageEl.className = 'jd-age warn'; ageEl.textContent = '⚠ vieux de ' + age.toFixed(0) + ' s : vise une cible'; }
    else { ageEl.className = 'jd-age'; ageEl.textContent = '● en direct'; }
  }

  function renderLive() {
    const live = pollReport();
    const view = frozen ? frozen.snap : live;
    if (!inBuildMode() && !frozen) {
      pill.className = 'jd-pill'; pill.textContent = 'hors construction'; panel.dataset.res = '';
      ageEl.textContent = '';
      if (liveSig !== 'off') { liveSig = 'off'; liveBody.textContent = ''; el('p', 'jd-note', liveBody, 'Passe en mode Construction (B), choisis une pièce et vise le monde : le bilan s’affiche ici.'); }
      return;
    }
    if (!view) {
      pill.className = 'jd-pill'; pill.textContent = 'aucune visée'; panel.dataset.res = ''; ageEl.textContent = '';
      if (liveSig !== 'none') { liveSig = 'none'; liveBody.textContent = ''; el('p', 'jd-note', liveBody, 'Pointe le terrain ou une pièce avec la pièce en main.'); }
      return;
    }
    liveTime = view.time;
    const [cls, glyph, text] = verdictOf(view), cause = diagnose(view).find(d => d.tag === 'cause');
    pill.className = 'jd-pill ' + cls; panel.dataset.res = cls;
    pill.textContent = glyph + ' ' + text + (cause ? ' · ' + cause.text : '');
    pill.title = pill.textContent;
    updateAge();

    const sig = JSON.stringify(view, (k, v) => (k === 'time' ? undefined : v)) + '|' + (frozen ? frozen.id : 'L') + '|' + history.length + '|' + (lastBad ? lastBad.id : 0) + '|' + (history[0] ? history[0].id : 0);
    if (sig === liveSig) return;
    liveSig = sig;

    const scroll = body.scrollTop;
    liveBody.textContent = '';
    renderReport(liveBody, view);

    // Dernier refus : une ligne, qui reste lisible quand on regarde ailleurs.
    if (lastBad && view.result !== 'none' && view.result !== 'blocked') {
      const r = lastBad.snap, l = el('div', 'jd-last', liveBody);
      const t = el('span', 'jd-line jd-err', l, '✖ Dernier refus : ' + (explainReason(r.reason) || 'aucune pose') + ' · ' + r.partId + ' → ' + r.targetKind);
      t.title = t.textContent;
      button(l, 'voir', () => setFrozen(lastBad), 'mini');
    }
    if (history.length > 1) {
      const d = details(liveBody, 'hist', 'Historique (' + history.length + ')');
      const ul = el('ul', 'jd-hist', d);
      history.slice(0, 10).forEach(h => {
        const li = el('li', frozen && frozen.id === h.id ? 'on' : '', ul);
        const res = h.snap.result, bad = res === 'none' || res === 'blocked';
        el('span', 't', li, new Date(h.first).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' }));
        el('span', bad ? 'jd-err' : res === 'ok' ? 'jd-okt' : 'jd-note', li, ({ ok: '✔', free: '◻', blocked: '◼', none: '✖' })[res] || '?');
        const m = el('span', 'm', li, h.snap.partId + ' → ' + h.snap.targetKind + (h.snap.reason && bad ? ' · ' + explainReason(h.snap.reason) : '') + ' · ' + h.snap.compatibleParents + '/' + h.snap.parents);
        m.title = m.textContent;
        el('span', 'x', li, h.n > 1 ? '×' + h.n : '');
        li.onclick = () => setFrozen(h);
      });
    }
    body.scrollTop = scroll;
  }

  // ------------------------------------------------------------------------
  // Données des pièces
  // ------------------------------------------------------------------------
  async function infoOf(id) {
    if (state.info.has(id)) return state.info.get(id);
    const info = await BrickBuilder.getPartInfo(id);
    state.info.set(id, info);
    return info;
  }
  const objectFor = id => {
    if (!id) return null;
    if (state.inspector && state.inspector.userData.partId === id) return state.inspector;
    const g = BrickBuilder.getGhost();
    return g && g.userData.partId === id ? g : null;
  };

  // Contrôles de cohérence d'une pièce : ce qui explique le plus souvent « ça ne s'emboîte pas ».
  function audit(info) {
    const out = [], cs = info.connectors || [];
    const add = (level, text) => out.push({ level, text });
    if (!cs.length) { add('err', 'Aucune jonction détectée : la pièce ne pourra jamais s’emboîter (pose à plat uniquement).'); return out; }
    let bb = null;
    if (info.boxes && info.boxes.length) {
      bb = new THREE.Box3();
      info.boxes.forEach(b => bb.union(new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
      bb.expandByScalar(.5);
    }
    const bad = { axis: [], radius: [], type: [], pos: [], out: [], dup: [] }, seen = new Map();
    cs.forEach((c, i) => {
      const len = Math.hypot(...c.axis);
      if (!Number.isFinite(len) || Math.abs(len - 1) > .02) bad.axis.push(i);
      if (!(c.radius > 0)) bad.radius.push(i);
      if (!TYPES[c.type]) bad.type.push(i);
      if (c.position.some(v => !Number.isFinite(v))) bad.pos.push(i);
      else if (bb && !bb.containsPoint(new THREE.Vector3(...c.position))) bad.out.push(i);
      const key = [c.type, c.role, ...c.axis.map(v => Math.round(v * 10)), ...c.position.map(v => Math.round(v * 20))].join(':');
      if (seen.has(key)) bad.dup.push(i + ' = ' + seen.get(key)); else seen.set(key, i);
    });
    const list = a => a.slice(0, 8).join(', ') + (a.length > 8 ? '…' : '');
    if (bad.axis.length) add('err', 'Axe non normalisé ou invalide : n° ' + list(bad.axis));
    if (bad.radius.length) add('err', 'Rayon nul ou invalide : n° ' + list(bad.radius));
    if (bad.pos.length) add('err', 'Position non numérique : n° ' + list(bad.pos));
    if (bad.type.length) add('warn', 'Type inconnu du menu : n° ' + list(bad.type));
    if (bad.out.length) add('warn', bad.out.length + ' jonction(s) hors de la boîte englobante de la pièce (marge 10 LDU) : n° ' + list(bad.out) + ' — origine mal placée ?');
    if (bad.dup.length) add('warn', bad.dup.length + ' doublon(s) exact(s) (même type, axe et position) : ' + list(bad.dup));
    const outs = cs.filter(c => c.role === 'output').length, ins = cs.length - outs;
    if (!outs) add('info', 'Aucune jonction sortante : la pièce ne peut que recevoir (pas de tenon, d’axe ni de pion).');
    if (!ins) add('info', 'Aucune jonction entrante : rien ne peut s’y brancher par-dessous.');
    if (!info.boxes || !info.boxes.length) add('warn', 'Aucune boîte de collision : la pièce ne gênera rien.');
    if (!out.length) add('ok', 'Aucune anomalie détectée sur les ' + cs.length + ' jonctions.');
    return out;
  }

  // ------------------------------------------------------------------------
  // Onglet « Pièce »
  // ------------------------------------------------------------------------
  const secPick = el('div', 'jd-sec', pages.part);
  const pickA = picker(secPick, 'Pièce', id => { state.partId = id; state.pinned = null; loadPart(id); });
  const rowA = el('div', 'jd-row', secPick);
  button(rowA, 'En main', () => { const id = BrickBuilder.selectedId; if (id) { pickA.value = id; state.partId = id; loadPart(id); } }).title = 'Inspecter la pièce actuellement en main';
  button(rowA, 'Poser devant moi', async () => {
    const id = pickA.value; if (!id) return;
    try { const o = await spawnInspector(id); await loadPart(id, o); } catch (e) { infoBox.textContent = 'Erreur : ' + (e && e.message || e); }
  }, 'primary').title = 'Pose un exemplaire non solide devant toi pour voir ses marqueurs';
  button(rowA, 'Retirer', () => { removeInspector(); state.pinned = null; renderPart(); });
  const btnCopy = button(rowA, 'JSON', async () => {
    const id = pickA.value; if (!id) return;
    const info = await infoOf(id);
    const data = {
      id, name: info.name, declared: info.declared, connectorMode: info.connectorMode, boxes: info.boxes.length, audit: audit(info),
      connectors: info.connectors.map((c, i) => ({
        i, name: c.name, type: c.type, role: c.role, axis: c.axis.map(v => +v.toFixed(3)), position_tenons: c.position.map(v => +v.toFixed(3)),
        radius_ldu: +(c.radius / SCALE).toFixed(2), depth_ldu: +((c.depth || 0) / SCALE).toFixed(2), flags: flagsOf(c), origin: origin(c)
      })),
      report: BrickBuilder.getDebugReport()
    };
    copyText(JSON.stringify(data, null, 1), btnCopy, 'JSON');
  });
  btnCopy.title = 'Copier toutes les jonctions de la pièce (JSON)';
  const infoBox = el('div', '', pages.part);
  const auditBox = el('div', '', pages.part);
  const famBox = el('div', '', pages.part);
  const tableHost = el('div', '', pages.part);

  async function loadPart(id, object) {
    if (!id) return;
    infoBox.textContent = 'Chargement…'; famBox.textContent = ''; auditBox.textContent = ''; tableHost.textContent = '';
    try { state.partInfo = await infoOf(id); state.partId = id; state.rowFamily = null; renderPart(); }
    catch (e) { infoBox.textContent = 'Impossible de charger ' + id + ' : ' + (e && e.message || e); }
  }

  function renderPart() {
    const info = state.partInfo;
    if (!info) return;
    const id = info.id, obj = objectFor(id);
    infoBox.textContent = ''; auditBox.textContent = ''; famBox.textContent = ''; tableHost.textContent = '';

    const line = el('p', '', infoBox);
    el('strong', '', line, info.name + ' (' + id + ')');
    el('span', 'jd-note', line, '  ' + info.connectors.length + ' jonctions · ' + info.boxes.length + ' boîte(s) · ' +
      (info.declared && info.declared.length ? info.declared.length + ' déclarée(s) (« ' + info.connectorMode + ' »)' : 'détection auto'));
    if (!obj) el('p', 'jd-note', infoBox, 'Pas d’exemplaire 3D : « En main » ou « Poser devant moi » pour voir les marqueurs.');

    // Contrôles : les problèmes d'abord, 3 lignes visibles au plus.
    const checks = audit(info);
    const sa = el('div', 'jd-sec', auditBox);
    checks.slice(0, 3).forEach(d => el('p', levelClass[d.level], sa, levelIcon[d.level] + d.text));
    if (checks.length > 3) { const d = details(sa, 'audit', '+ ' + (checks.length - 3) + ' contrôle(s)'); checks.slice(3).forEach(x => el('p', levelClass[x.level], d, levelIcon[x.level] + x.text)); }

    // Familles : une puce par (type, sens, rayon) ; un clic filtre le tableau.
    const fams = new Map();
    info.connectors.forEach(c => {
      const k = familyKey(c), f = fams.get(k) || { c, n: 0, axes: new Set() };
      f.n++; f.axes.add(axisLabel(c.axis)); fams.set(k, f);
    });
    const sf = section(famBox, 'Familles (' + fams.size + ') — clic = filtrer');
    [...fams.entries()].sort((a, b) => b[1].n - a[1].n).forEach(([k, f]) => {
      const chip = el('span', 'jd-chip' + (state.rowFamily === k ? ' on' : ''), sf);
      const d = el('span', 'jd-dot' + (f.c.role === 'input' ? ' ring' : ''), chip);
      d.style.background = hex(typeColor(f.c.type)); d.style.setProperty('--c', hex(typeColor(f.c.type)));
      chip.append(f.n + '× ' + typeShort(f.c.type) + ' r' + ldu(f.c.radius));
      chip.title = typeLabel(f.c.type) + ' ' + roleText(f.c) + ' · axes : ' + [...f.axes].join(' ');
      chip.onclick = () => { state.rowFamily = state.rowFamily === k ? null : k; renderPart(); };
    });

    // Tableau triable (indicateurs et origine dans l'infobulle de chaque ligne).
    const rows = info.connectors.map((c, i) => ({ i, c, type: c.type, axis: axisLabel(c.axis), r: c.radius, d: c.depth || 0, pos: c.position }))
      .filter(x => typeOn(x.type) && (!state.rowFamily || familyKey(x.c) === state.rowFamily));
    const { key, dir } = state.sort;
    rows.sort((a, b) => {
      const x = a[key], y = b[key];
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir || a.i - b.i;
    });
    const st = section(tableHost, 'Jonctions (' + rows.length + '/' + info.connectors.length + ')');
    const wrap = el('div', 'jd-table', st);
    const t = el('table', '', wrap);
    const hr = el('tr', '', el('thead', '', t));
    [['i', '#'], ['type', 'type'], ['axis', 'axe'], ['pos', 'position'], ['r', 'r'], ['d', 'prof.']].forEach(([k, label]) => {
      const th = el('th', '', hr, label + (state.sort.key === k ? (state.sort.dir > 0 ? '▲' : '▼') : ''));
      th.onclick = () => { state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : 1 }; renderPart(); };
      if (k === 'pos') th.title = 'position en tenons (1 tenon = 20 LDU)';
      if (k === 'r' || k === 'd') th.title = 'en LDU';
    });
    const tb = el('tbody', '', t);
    rows.forEach(x => {
      const pinned = state.pinned && obj && state.pinned.object === obj && state.pinned.index === x.i;
      const tr = el('tr', pinned ? 'pin' : '', tb);
      el('td', '', tr, String(x.i));
      const td = el('td', '', tr);
      const dd = el('span', 'jd-dot' + (x.c.role === 'input' ? ' ring' : ''), td);
      dd.style.background = hex(typeColor(x.type)); dd.style.setProperty('--c', hex(typeColor(x.type)));
      td.append(typeShort(x.type));
      el('td', '', tr, x.axis);
      el('td', '', tr, x.pos.map(v => fmt(v, 1)).join(' '));
      el('td', '', tr, ldu(x.r));
      el('td', '', tr, ldu(x.d));
      tr.title = [typeLabel(x.type) + ' ' + roleText(x.c), x.c.name, origin(x.c), flagsOf(x.c).join(', ')].filter(Boolean).join(' · ');
      tr.onmouseenter = () => { if (obj) { state.hover = { object: obj, index: x.i }; applyFilters(obj); } };
      tr.onmouseleave = () => { state.hover = null; if (obj) applyFilters(obj); };
      tr.onclick = () => {
        if (!obj) return;
        const same = state.pinned && state.pinned.object === obj && state.pinned.index === x.i;
        state.pinned = same ? null : { object: obj, index: x.i };
        applyFilters(obj); renderPart();
      };
    });
  }

  async function spawnInspector(id) {
    removeInspector();
    const object = await BrickBuilder.previewObject(id, curColor());
    const dir = new THREE.Vector3(); cam.getWorldDirection(dir); dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    const p = player(), x = p.x + dir.x * 7, z = p.z + dir.z * 7;
    const ground = typeof BrickBuilder.getStaticGroundHeight === 'function' ? BrickBuilder.getStaticGroundHeight(x, 100, z) : 0;
    object.userData.partPlacement = false; object.userData.debugInspector = true;
    object.position.set(x, ground, z);
    scene.add(object); object.updateMatrixWorld(true);
    // pose la pièce sur le sol, quelle que soit son orientation d'origine
    const box = new THREE.Box3();
    (object.userData.partBoxes || []).forEach(b => box.union(new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)).applyMatrix4(object.matrixWorld)));
    if (!box.isEmpty()) object.position.y += ground + .3 - box.min.y;
    object.updateMatrixWorld(true);
    state.inspector = object; inspected.add(object); ensure(object, true);
    return object;
  }
  function removeInspector() {
    [...inspected].forEach(o => {
      removeMarkers(o);
      if (o.parent) o.parent.remove(o);
      o.traverse(n => { if (n.isMesh && n.material) (Array.isArray(n.material) ? n.material : [n.material]).forEach(m => m.dispose()); });
    });
    inspected.clear(); state.inspector = null; state.hover = null; state.pinned = null;
  }

  // ------------------------------------------------------------------------
  // Onglet « Comparer »
  // ------------------------------------------------------------------------
  const secCmp = el('div', 'jd-sec', pages.cmp);
  const pickB1 = picker(secCmp, 'A', null);
  const pickB2 = picker(secCmp, 'B', null);
  const rowC = el('div', 'jd-row', secCmp);
  button(rowC, 'Comparer A ← B', () => compare(), 'primary').title = 'A reçoit, B se branche sur A';
  button(rowC, '⇅', () => { const a = pickB1.value, b = pickB2.value; pickB1.value = b; pickB2.value = a; compare(); }).title = 'Inverser A et B';
  button(rowC, 'A = en main', () => { if (BrickBuilder.selectedId) pickB1.value = BrickBuilder.selectedId; }).title = 'Mettre la pièce en main en A';
  const cmpOut = el('div', '', pages.cmp);
  const famShort = c => typeShort(c.type) + (c.role === 'output' ? '●' : '○') + ' ' + ldu(c.radius);

  // Critères de canConnect() : type complémentaire + sens opposé + rayon proche. Ni l'axe ni la position.
  async function compare() {
    cmpOut.textContent = 'Analyse…';
    try {
      const [A, B] = await Promise.all([infoOf(pickB1.value), infoOf(pickB2.value)]);
      const aConn = A.connectors.concat(BrickConnectors.interstitialStuds(A.connectors));     // comme findCompatible() : tenons virtuels d'interstice
      const bConn = B.connectors;
      cmpOut.textContent = '';

      const fa = new Map(), fb = new Map();
      aConn.forEach(c => { const k = familyKey(c); (fa.get(k) || fa.set(k, { c, n: 0 }).get(k)).n++; });
      bConn.forEach(c => { const k = familyKey(c); (fb.get(k) || fb.set(k, { c, n: 0 }).get(k)).n++; });
      const pairs = new Map(); let total = 0;
      aConn.forEach((a, ia) => bConn.forEach((b, ib) => {
        if (!BrickConnectors.canConnect(a, b)) return;
        total++;
        const k = familyKey(a) + '>' + familyKey(b);
        (pairs.get(k) || pairs.set(k, { n: 0, ia, ib, a, b }).get(k)).n++;
      }));

      const v = el('div', 'jd-verdict ' + (total ? 'ok' : 'none'), cmpOut);
      const v1 = el('div', 'jd-v1', v);
      el('span', '', v1, total ? '✔ ' + total + ' couple(s) compatible(s)' : '✖ Aucun couple compatible');
      el('span', 'jd-ctx', v1, A.id + ' ← ' + B.id);
      el('div', 'jd-v2', v, 'A : ' + aConn.length + ' jonctions (' + (aConn.length - A.connectors.length) + ' virtuelles) · B : ' + bConn.length);

      // Matrice famille de A × famille de B.
      const wrap = el('div', 'jd-table', cmpOut); wrap.style.marginTop = '6px';
      const t = el('table', 'jd-matrix', wrap);
      const hr = el('tr', '', el('thead', '', t));
      el('th', '', hr, 'A ↓  B →');
      fb.forEach(f => { const th = el('th', '', hr, famShort(f.c)); th.title = typeLabel(f.c.type) + ' ' + roleText(f.c) + ' · ' + f.n + ' jonction(s) de B'; });
      const tb = el('tbody', '', t);
      fa.forEach((fA, ka) => {
        const tr = el('tr', '', tb);
        const th = el('td', '', tr, famShort(fA.c) + ' ×' + fA.n); th.title = typeLabel(fA.c.type) + ' ' + roleText(fA.c);
        fb.forEach((fB, kb) => {
          const p = pairs.get(ka + '>' + kb);
          const td = el('td', p ? 'yes' : 'no', tr, p ? '✔' + p.n : '·');
          if (!p) td.title = BrickConnectors.explain(fA.c, fB.c).map(whyText).join(' ; ') || 'incompatible';
        });
      });
      el('p', 'jd-note', cmpOut, '● sortant · ○ entrant · r en LDU. Survole une case « · » pour la raison.');

      // Ce qui manque à A pour accueillir B.
      const lack = new Map();
      bConn.forEach(b => {
        if (aConn.some(a => BrickConnectors.canConnect(a, b))) return;
        const mate = typeInfo(b.type).mate;
        const need = mate ? typeShort(mate) + (b.role === 'output' ? '○' : '●') + ' r≈' + ldu(b.radius) : 'type complémentaire';
        const k = famShort(b) + ' (B) → il faudrait ' + need + ' chez A' + (b.type === 'axle' ? ' (ou trou rond)' : '');
        lack.set(k, (lack.get(k) || 0) + 1);
      });
      if (lack.size) {
        const list = [...lack.entries()];
        const s = section(cmpOut, 'Manque chez A');
        const row = ([k, n]) => el('div', 'jd-line jd-warn', s, n + '× ' + k).title = k;
        list.slice(0, 3).forEach(row);
        if (list.length > 3) { const d = details(s, 'lack', '+ ' + (list.length - 3)); list.slice(3).forEach(([k, n]) => el('div', 'jd-warn', d, n + '× ' + k)); }
      }
      const unused = new Map();
      aConn.forEach(a => { if (bConn.some(b => BrickConnectors.canConnect(a, b))) return; const k = famShort(a); unused.set(k, (unused.get(k) || 0) + 1); });
      if (unused.size) el('p', 'jd-note', cmpOut, 'A inutilisé par B : ' + [...unused.entries()].map(([k, n]) => n + '× ' + k).join(' · '));

      // Assembler pour vérifier.
      if (pairs.size) {
        const s = section(cmpOut, 'Assembler pour vérifier');
        const list = [...pairs.values()].sort((x, y) => y.n - x.n);
        const row = (box, p) => {
          const l = el('div', 'jd-line', box);
          l.append(p.n + '× ' + famShort(p.a) + ' ← ' + famShort(p.b) + ' ');
          button(l, 'voir', () => showPair(A, B, p.ia, p.ib), 'mini');
        };
        list.slice(0, 5).forEach(p => row(s, p));
        if (list.length > 5) { const d = details(s, 'pairs', '+ ' + (list.length - 5) + ' autre(s)'); list.slice(5, 24).forEach(p => row(d, p)); }
        el('p', 'jd-note', s, 'Compatible ≠ posable (axe et position non testés). « voir » assemble vraiment A et B devant toi.');
      }
    } catch (error) { cmpOut.textContent = 'Erreur : ' + (error && error.message || error); }
  }

  // « Voir » : assemble A et B dans l'inspecteur exactement comme chooseCandidate() le ferait.
  async function showPair(A, B, ia, ib) {
    try {
      const a = await spawnInspector(A.id);
      const aConn = a.userData.partConnectors.concat(BrickConnectors.interstitialStuds(a.userData.partConnectors));
      const b = await BrickBuilder.previewObject(B.id, curColor());
      b.userData.partPlacement = false; b.userData.debugInspector = true; scene.add(b);
      BrickConnectors.connect(a, aConn[ia], b, b.userData.partConnectors[ib], 0);
      b.updateMatrixWorld(true);
      inspected.add(b); ensure(b, true);
      state.inspector = a;
      el('p', 'jd-okt', cmpOut, '✔ Assemblage affiché devant toi (jonctions de A et de B visibles) — il n’est pas posé dans le monde.');
    } catch (error) { el('p', 'jd-err', cmpOut, String(error && error.message || error)); }
  }

  // ------------------------------------------------------------------------
  // Ouverture / fermeture
  // ------------------------------------------------------------------------
  let timer = 0;
  function fillPickers() {
    const list = BrickBuilder.list();
    pickA.setList(list); pickB1.setList(list); pickB2.setList(list);
    const cur = BrickBuilder.selectedId;
    if (cur) { pickA.value = cur; pickB1.value = cur; }
    if (list.length > 1) pickB2.value = list[1].id;
  }
  function open() {
    if (state.open) return;
    state.open = true; panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true'); btn.classList.add('jd-on');
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();   // sinon la souris est capturée et le menu inutilisable
    BrickBuilder.initialize().then(() => { fillPickers(); return loadPart(pickA.value); }).catch(() => {});
    setTab(state.tab); applyDock(); renderLive();
    clearInterval(timer); timer = setInterval(() => { if (state.open) { try { renderLive(); } catch (e) { console.warn('[Jonctions]', e); } } }, 200);
    sync(true);
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function close() {
    state.open = false; panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false'); btn.classList.remove('jd-on');
    clearInterval(timer);
    state.hover = null;
    sync(true);                                                                // retire les marqueurs du fantôme et des pièces posées
  }
  const toggle = () => (state.open ? close() : open());
  closeBtn.onclick = close;

  // Bouton de la barre de construction
  const tools = document.getElementById('buildTools');
  const btn = el('button', '', null);
  btn.type = 'button'; btn.id = 'connDebugBtn'; btn.title = 'Jonctions des pièces (dev) — Alt+J';
  btn.setAttribute('aria-label', 'Jonctions des pièces (développeur)');
  btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'jdPanel');
  btn.innerHTML = '<span aria-hidden="true">🔧</span>';
  if (tools) tools.appendChild(btn); else { const bar = document.getElementById('bar'); if (bar) bar.appendChild(btn); }
  btn.onclick = toggle;

  document.addEventListener('keydown', e => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'j' || e.key === 'J' || e.code === 'KeyJ')) { e.preventDefault(); toggle(); }
    else if (e.key === 'Escape' && state.open && panel.contains(document.activeElement)) close();
  });
  // Les touches tapées dans le menu (filtre, listes) ne doivent pas déclencher les commandes du jeu.
  ['keydown', 'keyup', 'keypress'].forEach(type => panel.addEventListener(type, e => {
    if (e.altKey && (e.code === 'KeyJ')) return;
    if (e.key === 'Escape') return;
    e.stopPropagation();
  }));
  panel.addEventListener('wheel', e => e.stopPropagation(), { passive: true });             // la molette fait défiler le menu, pas la pièce
  panel.addEventListener('click', e => { const b = e.target.closest('button'); if (b && e.detail > 0) b.blur(); });

  // ------------------------------------------------------------------------
  // API console
  // ------------------------------------------------------------------------
  window.BrickDebug = Object.freeze({
    open, close, toggle,
    tab: setTab,
    inspect: async id => { open(); setTab('part'); pickA.value = id; const o = await spawnInspector(id); await loadPart(id, o); return o; },
    clear: removeInspector,
    connectors: async id => (await infoOf(id)).connectors,
    audit: async id => audit(await infoOf(id)),
    report: () => BrickBuilder.getDebugReport(),
    history: () => history.map(h => h.snap),
    diagnose: () => { const r = BrickBuilder.getDebugReport(); return r ? diagnose(r) : []; },
    types: TYPES
  });
  setTab(state.tab);
  applyDock();
})();
