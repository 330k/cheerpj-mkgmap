// Runs splitter and mkgmap inside the browser with CheerpJ.
//
// CheerpJ file system mounts used here:
//   /app/   read-only view of this web server (the jar files)
//   /str/   read-only in-memory files injected from JavaScript (input .pbf, TYP)
//   /files/ persistent read-write storage (IndexedDB) for intermediate/output files

export const CHEERPJ_VERSION = '4.2';
const LOADER_URL = `https://cjrtnc.leaningtech.com/${CHEERPJ_VERSION}/loader.js`;

const LIBS = ['lib/fastutil-6.5.15-mkg.1b.jar', 'lib/osmpbf-1.3.3.jar', 'lib/protobuf-java-2.5.0.jar', 'lib/xpp3-1.1.4c.jar'];
const WORK_DIR = '/files/work';

let initPromise = null;
let lib = null;
let busy = false;

/** /app/ path of the tools directory, derived from where the page is hosted. */
function toolsDir() {
  return '/app' + new URL('tools/', document.baseURI).pathname;
}

function classpath(mainJar) {
  const d = toolsDir();
  return [d + mainJar, ...LIBS.map((l) => d + l)].join(':');
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`CheerpJ を読み込めませんでした (${src})。ネットワーク接続を確認してください。`));
    document.head.appendChild(s);
  });
}

export function initCheerpJ() {
  if (!initPromise) {
    initPromise = (async () => {
      if (!window.cheerpjInit) await loadScript(LOADER_URL);
      await window.cheerpjInit({ version: 8, status: 'none' });
    })().catch((e) => {
      initPromise = null;
      throw e;
    });
  }
  return initPromise;
}

async function javaLib() {
  if (!lib) lib = await window.cheerpjRunLibrary(classpath('mkgmap.jar'));
  return lib;
}

async function deleteTree(path) {
  const l = await javaLib();
  const File = await l.java.io.File;
  async function rm(p) {
    const f = await new File(p);
    const kids = await f.listFiles();
    if (kids) for (let i = 0; i < kids.length; i++) await rm(await kids[i].getPath());
    await f.delete();
  }
  await rm(path);
}

async function listDir(path) {
  const l = await javaLib();
  const File = await l.java.io.File;
  const names = await (await new File(path)).list();
  const out = [];
  if (names) for (let i = 0; i < names.length; i++) out.push(String(names[i]));
  return out;
}

/** Remove intermediate files left in browser storage by previous runs. */
export async function cleanStorage() {
  await initCheerpJ();
  await deleteTree(WORK_DIR);
}

let strCounter = 0;
const STR_PREFIX = 'in';
const STR_PREFIX_RE = /^in\d+-/;
async function addStrFile(name, data) {
  // /str/ files cannot be replaced (and /str/ has no sub directories), so every
  // file gets a unique prefix. It is stripped from output names (e.g. the .typ).
  const path = `/str/${STR_PREFIX}${++strCounter}-${name}`;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
  window.cheerpOSAddStringFile(path, bytes);
  return path;
}

/**
 * Build mkgmap command line options from the UI settings.
 * Exported for unit tests.
 */
export function buildMkgmapArgs(o) {
  const a = [
    `--family-id=${o.familyId}`,
    `--product-id=${o.productId}`,
    `--family-name=${o.mapName}`,
    `--series-name=${o.mapName}`,
    `--area-name=${o.mapName}`,
    `--description=${o.mapName}`,
    `--overview-mapname=${o.overviewName}`,
    `--code-page=${o.codePage}`,
    `--country-name=${o.countryName || 'JAPAN'}`,
    `--country-abbr=${o.countryAbbr || 'JPN'}`,
    `--drive-on=${o.driveOn || 'left'}`,
    '--max-jobs=1',
    '--gmapsupp',
  ];
  if (o.nameTagList) a.push(`--name-tag-list=${o.nameTagList}`);
  if (o.codePage === 1252) a.push('--lower-case');
  if (o.route) a.push('--route', '--check-roundabouts');
  if (o.index) a.push('--index', '--split-name-index');
  if (o.housenumbers) a.push('--housenumbers');
  if (o.addPois) a.push('--add-pois-to-areas', '--add-pois-to-lines', '--link-pois-to-ways');
  if (o.locationAutofill) a.push('--location-autofill=is_in,nearest');
  if (o.precompSea) a.push(`--precomp-sea=${o.precompSea}`); // implies --generate-sea=multipolygon
  else if (o.generateSea) a.push('--generate-sea=multipolygon,extend-sea-sectors,close-gaps=6000,floodblocker');
  if (o.bounds) a.push(`--bounds=${o.bounds}`);
  for (const extra of (o.extraArgs || '').split(/\r?\n/)) {
    const t = extra.trim();
    if (t && !t.startsWith('#')) a.push(t.startsWith('--') || t.startsWith('-') ? t : `--${t}`);
  }
  return a;
}

export function buildSplitterArgs(o) {
  const a = [
    '--output=pbf',
    `--mapid=${o.mapId}`,
    `--max-nodes=${o.maxNodes}`,
    `--description=${o.mapName}`,
    '--status-freq=30',
  ];
  if (o.precompSea) a.push(`--precomp-sea=${o.precompSea}`);
  return a;
}

/**
 * Run the full pipeline.
 * @param {object} p
 * @param {File} p.input           the .osm.pbf file
 * @param {object} p.options       settings (see buildMkgmapArgs)
 * @param {Uint8Array|null} p.typBytes  TYP text file (UTF-8) or null
 * @param {File|null} p.seaFile    optional precompiled sea zip
 * @param {File|null} p.boundsFile optional bounds zip
 * @param {(step:string, info?:string)=>void} p.onStep
 * @returns {Promise<{files: {name:string, blob:Blob}[], elapsed:number}>}
 */
export async function runPipeline({ input, options, typBytes, seaFile, boundsFile, onStep }) {
  if (busy) throw new Error('すでに実行中です');
  busy = true;
  const t0 = performance.now();
  try {
    onStep('init', 'CheerpJ (ブラウザ内Java) を起動しています…');
    await initCheerpJ();
    await deleteTree(WORK_DIR);

    onStep('load', `入力ファイルを読み込んでいます (${(input.size / 1048576).toFixed(1)} MB)…`);
    const inPath = await addStrFile('input.osm.pbf', input);
    const opts = { ...options };
    if (seaFile) opts.precompSea = await addStrFile('sea.zip', seaFile);
    if (boundsFile) opts.bounds = await addStrFile('bounds.zip', boundsFile);
    let typPath = null;
    if (typBytes) typPath = await addStrFile(`${options.typName || 'custom'}.txt`, typBytes);

    onStep('split', 'splitter でタイルに分割しています…');
    const splitDir = `${WORK_DIR}/split`;
    const sArgs = [...buildSplitterArgs(opts), `--output-dir=${splitDir}`, inPath];
    console.info('splitter', sArgs.join(' '));
    const sCode = await window.cheerpjRunMain('uk.me.parabola.splitter.Main', classpath('splitter.jar'), ...sArgs);
    if (sCode !== 0) throw new Error(`splitter がエラー終了しました (終了コード ${sCode})。ログを確認してください。`);
    const tiles = (await listDir(splitDir)).filter((n) => n.endsWith('.osm.pbf'));
    if (!tiles.length) throw new Error('splitter がタイルを出力しませんでした。入力ファイルを確認してください。');

    onStep('mkgmap', `mkgmap で地図を生成しています (${tiles.length} タイル)…`);
    const outDir = `${WORK_DIR}/out`;
    const mArgs = [...buildMkgmapArgs(opts), `--output-dir=${outDir}`, '-c', `${splitDir}/template.args`];
    if (typPath) mArgs.push(typPath);
    console.info('mkgmap', mArgs.join(' '));
    const mCode = await window.cheerpjRunMain('uk.me.parabola.mkgmap.main.Main', classpath('mkgmap.jar'), ...mArgs);
    if (mCode !== 0) throw new Error(`mkgmap がエラー終了しました (終了コード ${mCode})。ログを確認してください。`);

    onStep('collect', '出力ファイルを取り出しています…');
    const names = await listDir(outDir);
    if (!names.includes('gmapsupp.img')) throw new Error('gmapsupp.img が生成されませんでした。ログを確認してください。');
    const wanted = names.filter((n) => n === 'gmapsupp.img' || n.endsWith('.typ'));
    const files = [];
    for (const name of wanted) {
      const blob = await window.cjFileBlob(`${outDir}/${name}`);
      // copy out of CheerpJ storage before we delete the work directory
      files.push({ name: name.replace(STR_PREFIX_RE, ''), blob: new Blob([await blob.arrayBuffer()], { type: 'application/octet-stream' }) });
    }
    await deleteTree(WORK_DIR).catch(() => {});
    onStep('done', '完了しました');
    return { files, elapsed: performance.now() - t0 };
  } finally {
    busy = false;
  }
}
