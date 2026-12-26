import THREE from '../node_modules/three/build/three.js';

// Small, deterministic fixtures for the headless interaction tests. The door
// parts used by test-door.mjs are represented by their hinge-to-tip bounds.
const doorDat = `0 Door collision fixture
0 Name: 4181.dat
4 16 -2 0 0 2 0 0 2 120 70 -2 120 70
`;

export { THREE };

export async function get(name) {
  const id = String(name).replace(/\\/g, '/').split('/').pop().replace(/\.dat$/i, '');
  if (id === '4181' || id === '4182') return doorDat.replace('4181.dat', `${id}.dat`);
  throw new Error(`No local LDraw fixture for ${name}`);
}

export async function analyzeText(text) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const line of String(text).split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    const type = Number(fields[0]);
    if (type !== 2 && type !== 3 && type !== 4 && type !== 5) continue;
    const values = fields.slice(2).map(Number);
    for (let i = 0; i + 2 < values.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = values[i + axis];
        if (!Number.isFinite(value)) continue;
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }
  }
  if (!Number.isFinite(min[0])) throw new Error('LDraw text contains no geometry');
  return { boxes: [{ min, max }] };
}
