// Offline comparison. Only reviewed local modules and in-memory inputs reach the renderer.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parseGLB } from '../src/glb.js';
import { inspectGlbBudget, parseJpegHeader, parsePngHeader } from '../src/garment/budget.js';

const usage = 'node tools/compare-characters.mjs first.glb second.glb --out new-folder [--reference drawing.png]';
const root = fileURLToPath(new URL('../', import.meta.url));
const build = path.join(root, 'build');
const origin = 'https://character.invalid/';
const modules = [
  'build/three.module.js', 'build/three.core.js',
  'examples/jsm/loaders/GLTFLoader.js', 'examples/jsm/utils/BufferGeometryUtils.js',
  'examples/jsm/utils/SkeletonUtils.js',
];

function check(condition, message) {
  if (!condition) throw Error(message);
}

export function localPath(input) {
  check(input && !/^[\\/]{2}/.test(input) && !input.replace(/^[a-z]:[\\/]/i, '').includes(':'),
    'Use a local file path without a URL, share or alternate stream');
  return path.resolve(input);
}

// Check all ancestors, including junctions. Reject hard links to input files too.
export function verify(p, directory = false) {
  for (let q = p; ; q = path.dirname(q)) {
    const s = fs.lstatSync(q);
    check(!s.isSymbolicLink() && (directory || q !== p ? s.isDirectory() : s.isFile() && s.nlink === 1),
      'Expected a regular, unlinked path: ' + q);
    if (path.dirname(q) === q) break;
  }
  check(fs.realpathSync.native(p) === p, 'Aliased path: ' + p);
  return p;
}

export function read(p) {
  return fs.readFileSync(verify(p));
}

function freshFolder(name) {
  check(/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(name || '') && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name),
    'Choose a fresh folder name using letters, digits, underscores and hyphens');
  verify(path.dirname(build), true);
  if (fs.lstatSync(build, { throwIfNoEntry: false })) verify(build, true);
  const dir = path.join(build, name);
  check(!fs.lstatSync(dir, { throwIfNoEntry: false }), 'Refusing to overwrite ' + dir);
  return dir;
}

export function inspect(bytes, file) {
  check(bytes.length >= 28 && bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length,
    'Expected a complete binary glTF 2.0 file: ' + file);
  const jsonLength = bytes.readUInt32LE(12), bin = 20 + jsonLength;
  check(bytes.readUInt32LE(16) === 0x4e4f534a && bin + 8 <= bytes.length &&
    bytes.readUInt32LE(bin + 4) === 0x004e4942 && bin + 8 + bytes.readUInt32LE(bin) === bytes.length,
    'Expected one JSON chunk and one embedded BIN chunk: ' + file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const { json } = parseGLB(buffer);
  function checkKeys(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const [key, value] of Object.entries(obj)) {
      check(key !== 'uri' && key !== '__proto__', 'Embedded data only. Rejected field ' + key + ' in ' + file);
      checkKeys(value);
    }
  }
  checkKeys(json);
  check(json.asset?.version === '2.0' && json.buffers?.length === 1 &&
    json.buffers[0].byteLength <= bytes.readUInt32LE(bin), 'Invalid embedded GLB buffer in ' + file);
  for (const view of json.bufferViews || []) {
    const offset = view.byteOffset ?? 0;
    check(view.buffer === 0 && Number.isSafeInteger(offset) && offset >= 0 &&
      Number.isSafeInteger(view.byteLength) && view.byteLength > 0 &&
      offset + view.byteLength <= json.buffers[0].byteLength, 'Invalid buffer view in ' + file);
  }
  const report = inspectGlbBudget(buffer);
  for (const image of report.images) {
    const view = json.bufferViews[image.bufferView];
    const start = bin + 8 + (view?.byteOffset ?? 0);
    const slice = bytes.subarray(start, start + image.byteLength);
    check((image.mimeType === 'image/png' && parsePngHeader(slice)) ||
      (image.mimeType === 'image/jpeg' && parseJpegHeader(slice)), 'Expected embedded PNG/JPEG in ' + file);
    check(image.width && image.height && Number.isSafeInteger(image.mipBytes), 'Invalid image dimensions in ' + file);
    image.mipLevels = 1 + Math.floor(Math.log2(Math.max(image.width, image.height)));
  }
  // The creator inspector assumes TRIANGLES. Imported meshes may also use strips or fans.
  const meshes = report.meshes.map((mesh, i) => {
    const triangles = json.meshes[i].primitives.reduce((n, p) => {
      const count = json.accessors[p.indices ?? p.attributes.POSITION].count;
      const mode = p.mode ?? 4;
      if (mode === 4) return n + Math.floor(count / 3);
      return mode === 5 || mode === 6 ? n + Math.max(0, count - 2) : n;
    }, 0);
    return { ...mesh, triangles };
  });
  const triangles = meshes.reduce((n, m) => n + m.triangles, 0);
  check(triangles > 0, 'No character triangles in ' + file);
  return {
    file, glbBytes: bytes.length, meshCount: meshes.length, meshes, triangles,
    vertices: meshes.reduce((n, m) => n + m.vertices, 0),
    materialCount: json.materials?.length || 0, animationCount: report.animationCount,
    skinCount: report.skinCount, skinnedNodeCount: report.skinnedNodeCount,
    jointCount: new Set((json.skins || []).flatMap(s => s.joints)).size, skins: report.skins,
    imageCount: report.imageCount, images: report.images,
    rgba8BaseBytes: report.rgba8BaseBytes, rgba8MipOnlyBytes: report.rgba8MipOnlyBytes,
    rgba8MipBytes: report.rgba8MipBytes, budgetBytes: report.budgetBytes,
    mipHeadroomBytes: report.mipHeadroomBytes, withinMipBudget: report.withinMipBudget,
  };
}

const shots = [
  { id: 'full', title: 'Full figure', width: 560, height: 920, reference: true, angle: 0 },
  { id: 'face', title: 'Face', width: 520, height: 580, reference: true, angle: 0, span: .215, y: .91 },
  { id: 'outfit', title: 'Outfit', width: 540, height: 810, reference: true, angle: 0, span: .60, y: .565 },
  { id: 'gray', title: 'Geometry', width: 430, height: 760, gray: true, angle: 0, detail: 32 },
  { id: 'profile', title: 'Profile', width: 430, height: 760, angle: 90, detail: 90 },
  { id: 'back', title: 'Back', width: 560, height: 920, angle: 180 },
];

// This function runs in Chromium. Pass all filenames as plain canvas text, never as markup.
export async function studio({ labels, reference, motion = false }) {
  const T = await import('three');
  const { GLTFLoader } = await import('/examples/jsm/loaders/GLTFLoader.js');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  const scene = new T.Scene();
  scene.background = new T.Color(0x30373d);
  scene.add(new T.HemisphereLight(0xe8efff, 0xc5b49d, 1.45));
  for (const [x, y, z, color, power] of [
    [-3, 5, 4, 0xffedd9, 2.45], [3, 1.7, 3, 0xd4eaff, 1.04], [2, 3, -2, 0xcfe3ff, 2.16],
  ]) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  }
  const env = new T.Scene();
  env.background = new T.Color(.28, .292, .30);
  for (const [x, y, z, c] of [[-3, 4, 2, 3.6], [4, 0, 2, .9], [0, 2, -4, 2.1]]) {
    const light = new T.Mesh(new T.PlaneGeometry(3, 4),
      new T.MeshBasicMaterial({ color: new T.Color(c, c, c), side: T.DoubleSide }));
    light.position.set(x, y, z);
    light.lookAt(0, 0, 0);
    env.add(light);
  }
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env).texture;
  scene.environmentIntensity = .65;
  const gray = new T.MeshStandardMaterial({ color: 0xb2b7b9, side: T.DoubleSide, roughness: .85 });
  const items = [];
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:' + location.origin + '/')) throw Error('Unexpected model resource');
    return url;
  });
  for (const id of ['a', 'b'].slice(0, labels.length)) {
    const data = await (await fetch('/' + id + '.glb')).arrayBuffer();
    const { scene: model, animations } = await new GLTFLoader(manager).parseAsync(data, '');
    model.updateMatrixWorld(true);
    model.traverse(obj => {
      if (obj.isLight) obj.visible = false;
      if (obj.isSkinnedMesh) obj.skeleton.update();
    });
    const box = new T.Box3().setFromObject(model, true);
    const center = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
    if (!size.toArray().every(Number.isFinite) || size.y <= 0) throw Error('Empty or invalid model bounds');
    const group = new T.Group();
    group.add(model);
    group.scale.setScalar(1 / size.y);
    group.position.set(-center.x / size.y, -box.min.y / size.y, -center.z / size.y);
    items.push({ group, size });
    if (motion) window.motionStage = { model, animations, renderer, scene, group, T, size, gray };
  }
  const drawing = new Image();
  if (reference) {
    drawing.src = '/drawing';
    await drawing.decode();
  }

  function draw(id, w, h, distance, center, azimuth, clay) {
    const { group } = items[id];
    scene.add(group);
    scene.overrideMaterial = clay ? gray : null;
    const half = distance / 2, width = half * w / h;
    const camera = new T.OrthographicCamera(-width, width, half, -half, .01, 8);
    const a = T.MathUtils.degToRad(azimuth);
    camera.position.set(3 * Math.sin(a), center, 3 * Math.cos(a));
    camera.lookAt(0, center, 0);
    renderer.render(scene, camera);
    scene.remove(group);
  }
  window.renderStage = ({ width, height, span, y = .5, angle = 0, gray = false, mask = false, id = 0 }) => {
    if (renderer.domElement.width !== width || renderer.domElement.height !== height)
      renderer.setSize(width, height, false);
    const background = scene.background;
    if (mask) scene.background = null;
    draw(id, width, height, span, y, angle, gray);
    scene.background = background;
    return renderer.domElement;
  };
  window.singleView = spec => window.renderStage(spec).toDataURL('image/png').split(',')[1];
  window.renderComparison = shot => {
    const { width: w, height: h, angle, title, span, y = .5 } = shot;
    const side = angle === 90;
    const extent = Math.max(...items.map(({ size }) => (side ? size.z : size.x) / size.y));
    const full = 1.06 * Math.max(1, extent * h / w);
    const views = [];
    if (reference && shot.reference) views.push({ id: -1, label: 'Reference drawing' });
    function pair(distance, center, azimuth, suffix) {
      labels.forEach((label, id) => views.push({ id, distance, center, azimuth, label: label + suffix }));
    }
    pair(span || full, y, angle, '');
    if (shot.detail !== undefined) pair(.36, .85, shot.detail, '   /   detail');

    const canvas = document.createElement('canvas');
    const gap = 4, pad = 24, top = 105;
    canvas.width = 2 * pad + views.length * (w + gap) - gap;
    canvas.height = h + top + 52;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#171e23';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '600 31px "Segoe UI", sans-serif';
    ctx.fillStyle = '#faf5ec';
    ctx.fillText(title, pad, 43);
    ctx.font = '17px "Segoe UI", sans-serif';
    ctx.fillStyle = '#adbdc4';
    const footer = shot.gray ? 'Shared gray material and original vertex normals. Texture and opacity maps are disabled.'
      : 'Models shown at the same relative scale, in their original poses, under identical lights.';
    ctx.fillText(footer, pad, canvas.height - 19, canvas.width - 2 * pad);
    renderer.setSize(w, h, false);
    for (const [j, view] of views.entries()) {
      const { id, label, distance, center, azimuth } = view;
      const x = pad + j * (w + gap);
      ctx.font = '600 19px "Segoe UI", sans-serif';
      ctx.fillStyle = id === 0 ? '#95ddc8' : '#e0e7e9';
      ctx.fillText(label, x + 2, top - 16, w - 6);
      if (id === -1) {
        ctx.fillStyle = '#30373d';
        ctx.fillRect(x, top, w, h);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, top, w, h);
        ctx.clip();
        // Detail crops assume a centered full-body illustration with a little headroom.
        const scale = span ? h / (drawing.height * span * 1.12) : Math.min(w / drawing.width, h / drawing.height);
        const cy = span ? .5 + (y - .5) * .9 : .5;
        ctx.drawImage(drawing, x + (w - drawing.width * scale) / 2,
          top + h / 2 - (1 - cy) * drawing.height * scale, drawing.width * scale, drawing.height * scale);
        ctx.restore();
        continue;
      }
      draw(id, w, h, distance, center, azimuth, shot.gray);
      ctx.drawImage(renderer.domElement, x, top);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  };
  return items.map(({ size }) => size.toArray());
}

export async function inStudio(files, run, { nativeGL = false } = {}) {
  const deps = process.env.CC_DEPS ? verify(localPath(process.env.CC_DEPS), true) : root;
  const { chromium } = createRequire(path.join(deps, 'package.json'))('playwright-core');
  const chrome = process.env.CC_CHROME || process.env.CHROME_PATH ||
    (process.platform === 'win32' && process.env.ProgramFiles
      ? path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : undefined);
  for (const key of modules) {
    files.set(origin + key, { contentType: 'text/javascript', body: read(path.join(root, 'vendor', 'three', key)) });
  }
  files.set(origin, {
    contentType: 'text/html; charset=utf-8',
    headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'nonce-c3RhdGljbWFw'; connect-src 'self' blob:; img-src 'self' blob:; base-uri 'none'" },
    body: '<!doctype html><meta charset="utf-8"><title>Offline comparison</title>' +
      '<script type="importmap" nonce="c3RhdGljbWFw">{"imports":{"three":"/build/three.module.js"}}</script>',
  });
  const browser = await chromium.launch({
    executablePath: chrome ? verify(localPath(chrome)) : undefined, headless: true,
    args: nativeGL ? ['--enable-gpu', '--disable-background-networking'] :
      ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking'],
  });
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const errors = [];
    await context.route('**/*', route => {
      const request = route.request(), response = files.get(request.url());
      if (request.url() === origin + 'favicon.ico') return route.fulfill({ status: 204 });
      if (request.method() === 'GET' && response) return route.fulfill(response);
      errors.push('Unexpected resource request blocked');
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 240)); });
    await page.goto(origin);
    const result = await run(page, origin);
    check(errors.length === 0, errors.join('\n'));
    return result;
  } finally {
    await browser.close();
  }
}

async function render(files, labels, reference) {
  return inStudio(files, async page => {
    const sizes = await page.evaluate(studio, { labels, reference });
    const sheets = new Map();
    for (const shot of shots) {
      const png = Buffer.from(await page.evaluate(s => window.renderComparison(s), shot), 'base64');
      check(parsePngHeader(png), 'Failed to render ' + shot.id);
      sheets.set(shot.id + '.png', png);
    }
    return { sizes, sheets };
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { out: { type: 'string' }, reference: { type: 'string' }, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help) { console.log(usage); return; }
  check(positionals.length === 2 && values.out, usage);
  const out = freshFolder(values.out);
  const files = new Map();
  const models = positionals.map((arg, i) => {
    const p = localPath(arg);
    check(path.extname(p).toLowerCase() === '.glb', 'Expected two .glb files');
    const body = read(p);
    files.set(origin + (i ? 'b.glb' : 'a.glb'), { contentType: 'model/gltf-binary', body });
    return inspect(body, path.basename(p));
  });
  let reference = null;
  if (values.reference !== undefined) {
    const p = localPath(values.reference), body = read(p);
    const png = parsePngHeader(body), header = png || parseJpegHeader(body);
    check(header?.width && header.height, 'Expected a PNG or JPEG reference drawing');
    files.set(origin + 'drawing', { contentType: png ? 'image/png' : 'image/jpeg', body });
    reference = { file: path.basename(p), width: header.width, height: header.height };
  }
  const labels = models.map(({ file }, i) => (i ? 'B' : 'A') + '   /   ' + path.parse(file).name);
  const { sizes, sheets } = await render(files, labels, !!reference);
  models.forEach((model, i) => { model.boundsXYZ = sizes[i]; });
  const stats = { models, reference, sheets: [...sheets.keys()] };
  // Publish only after both renders succeed. Never replace an existing directory or file.
  freshFolder(values.out);
  if (!fs.lstatSync(build, { throwIfNoEntry: false })) fs.mkdirSync(build);
  verify(build, true);
  fs.mkdirSync(out);
  sheets.set('stats.json', JSON.stringify(stats, null, 2) + '\n');
  for (const [name, bytes] of sheets) {
    verify(out, true);
    fs.writeFileSync(path.join(out, name), bytes, { flag: 'wx' });
  }
  console.log(out);
  for (const m of models) {
    console.log(m.file, m.triangles, 'triangles,', m.jointCount, 'joints,',
      (m.rgba8MipBytes / 1048576).toFixed(2), 'MiB RGBA8 with mips,', m.withinMipBudget ? 'within budget' : 'over budget');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
