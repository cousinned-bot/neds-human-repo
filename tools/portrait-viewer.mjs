// node tools/portrait-viewer.mjs build/my-study/Character.glb [--title "Character"]
// Source files are local, and the output is an independent HTML file with no network dependencies.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseGLB } from '../src/glb.js';
import { parsePngHeader, parseJpegHeader } from '../src/garment/budget.js';

const usage = 'node tools/portrait-viewer.mjs build/<folder>/<name>.glb [--title "Character name"]';
const tools = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(tools, '../build');
const vendor = path.resolve(tools, '../vendor/three');
const template = path.join(tools, 'portrait-viewer');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function check(condition, message) {
  if (!condition) throw Error(message);
}

function verify(p, directory = false) {
  for (let q = p; ; q = path.dirname(q)) {
    const s = fs.lstatSync(q);
    const ok = directory || q !== p ? s.isDirectory() : s.isFile() && s.nlink === 1;
    check(!s.isSymbolicLink() && ok, 'Expected a regular, unlinked path: ' + q);
    if (q === path.dirname(q)) break;
  }
  check(fs.realpathSync.native(p) === p, 'Refusing path alias: ' + p);
  return p;
}

const source = p => fs.readFileSync(verify(p), 'utf8').replaceAll('\r\n', '\n');
const escapeHTML = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function checkModel(bytes) {
  check(bytes.length >= 28 && bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length,
    'Expected a complete binary glTF 2.0 model');
  const offset = 20 + bytes.readUInt32LE(12);
  check(bytes.readUInt32LE(16) === 0x4e4f534a && offset + 8 <= bytes.length &&
    bytes.readUInt32LE(offset + 4) === 0x004e4942 && offset + 8 + bytes.readUInt32LE(offset) === bytes.length,
    'Expected one JSON chunk and one embedded BIN chunk');
  const { json } = parseGLB(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  function localOnly(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, v] of Object.entries(value)) {
      check(key !== 'uri' && key !== '__proto__', 'A standalone GLB without URIs is required');
      localOnly(v);
    }
  }
  localOnly(json);
  check(json.asset?.version === '2.0' && json.meshes?.length > 0 && json.buffers?.length === 1 &&
    json.buffers[0].byteLength <= bytes.readUInt32LE(offset), 'Missing GLB mesh or binary data');
  const supported = ['KHR_materials_unlit', 'KHR_materials_emissive_strength', 'KHR_texture_transform', 'KHR_materials_sheen'];
  for (const extension of json.extensionsRequired || []) {
    check(supported.includes(extension), 'Unsupported required extension: ' + extension);
  }
  for (const v of json.bufferViews || []) {
    const begin = v.byteOffset ?? 0;
    check(v.buffer === 0 && Number.isSafeInteger(begin) && begin >= 0 && Number.isSafeInteger(v.byteLength) &&
      v.byteLength > 0 && begin + v.byteLength <= json.buffers[0].byteLength, 'Invalid buffer view');
  }
  for (const image of json.images || []) {
    const view = json.bufferViews?.[image.bufferView];
    check(view && Number.isInteger(image.bufferView), 'Image must be in a GLB buffer view');
    const start = offset + 8 + (view.byteOffset ?? 0);
    const data = bytes.subarray(start, start + view.byteLength);
    const hdr = image.mimeType === 'image/png' ? parsePngHeader(data) :
      image.mimeType === 'image/jpeg' ? parseJpegHeader(data) : null;
    check(hdr?.width && hdr?.height, 'Expected an embedded PNG or JPEG');
  }
}

// The data URL modules have no filesystem base URL. Rewrite relative imports to named entries.
export function engine() {
  const modules = {
    three: 'build/three.module.js',
    'three-core': 'build/three.core.js',
    orbit: 'examples/jsm/controls/OrbitControls.js',
    loader: 'examples/jsm/loaders/GLTFLoader.js',
    geometry: 'examples/jsm/utils/BufferGeometryUtils.js',
    skeleton: 'examples/jsm/utils/SkeletonUtils.js',
  };
  const imports = {};
  for (const [name, file] of Object.entries({ ...modules, room: 'RoomEnvironment.js' })) {
    const text = source(path.join(name === 'room' ? template : vendor, file));
    const js = text.replaceAll("from './three.core.js'", "from 'three-core'")
      .replaceAll("from '../utils/BufferGeometryUtils.js'", "from 'geometry'")
      .replaceAll("from '../utils/SkeletonUtils.js'", "from 'skeleton'");
    check(!/\bfrom\s*['"]\.\.?\//.test(js), 'Unmapped import in ' + file);
    imports[name] = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
  }
  return JSON.stringify({ imports });
}

export function packageViewer(bytes, filename, title) {
  check(Buffer.isBuffer(bytes), 'Expected GLB bytes');
  check(title?.trim(), 'The title must not be blank');
  check(filename === path.basename(filename) && filename.toLowerCase().endsWith('.glb'), 'Invalid GLB filename');
  checkModel(bytes);
  const code = '/*\n' + source(path.join(vendor, 'LICENSE')) + '\n*/\n' + source(path.join(template, 'showcase.mjs'));
  check(!/<\/script/i.test(code), 'Unexpected script terminator in viewer source');
  const tokens = {
    TITLE: escapeHTML(title), FILENAME: escapeHTML(filename),
    ENGINE: engine(), BINARY: bytes.toString('base64'), JS: code,
    NONCE: hash(bytes).slice(0, 32),
  };
  const html = source(path.join(template, 'layout.html'));
  // Substitute once. A filename containing a placeholder is inert.
  return html.replace(/__([A-Z]+)__/g, (token, key) => {
    check(Object.hasOwn(tokens, key), 'Unexpected template token ' + token);
    return tokens[key];
  });
}

function main() {
  const { positionals, values } = parseArgs({
    options: { title: { type: 'string' }, help: { type: 'boolean' } }, allowPositionals: true,
  });
  if (values.help) { console.log(usage); return; }
  const [file] = positionals;
  check(positionals.length === 1 && file && !/^[\\/]{2}/.test(file) &&
    !file.replace(/^[a-z]:[\\/]/i, '').includes(':'), usage);
  const input = path.resolve(file);
  const { dir, base, name, ext } = path.parse(input);
  const child = path.relative(build, dir);
  check(ext.toLowerCase() === '.glb' && name && child && !path.isAbsolute(child) && child.split(path.sep)[0] !== '..', usage);
  const output = path.join(dir, name + '.html');
  verify(input);
  check(!fs.lstatSync(output, { throwIfNoEntry: false }), 'Refusing to overwrite ' + output);
  const bytes = fs.readFileSync(input);
  const html = packageViewer(bytes, base, values.title ?? name.replace(/[-_]+/g, ' '));
  verify(dir, true);
  fs.writeFileSync(output, html, { flag: 'wx', encoding: 'utf8' });
  console.log(JSON.stringify({ output, htmlBytes: Buffer.byteLength(html), glbBytes: bytes.length, glbSHA256: hash(bytes) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
