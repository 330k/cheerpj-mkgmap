import { runPipeline, cleanStorage, initCheerpJ } from './runner.js';
import { TypEditor } from './typ/typ-editor.js';

const $ = (s) => document.querySelector(s);
const SETTINGS_KEY = 'cheerpj-mkgmap:settings';
const STEPS = ['init', 'load', 'split', 'mkgmap', 'collect'];
const LARGE_FILE = 600 * 1024 * 1024;

// ---------------------------------------------------------------- tabs
function selectTab(id) {
  document.querySelectorAll('.tabs [role=tab]').forEach((t) => {
    const on = t.id === id;
    t.setAttribute('aria-selected', String(on));
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  });
  if (id === 'tab-typ') typEditor.render();
}
document.querySelectorAll('.tabs [role=tab]').forEach((t) => t.addEventListener('click', () => selectTab(t.id)));

// ---------------------------------------------------------------- TYP editor
const typStatus = $('#typ-status');
const typEditor = new TypEditor($('#panel-typ'), {
  defaultUrl: 'typ/mapnik.txt',
  onStatus: (msg, isErr) => {
    typStatus.textContent = msg;
    typStatus.classList.toggle('error-text', !!isErr);
  },
});
typEditor.init().catch((e) => {
  typStatus.textContent = e.message;
  typStatus.classList.add('error-text');
});

// ---------------------------------------------------------------- settings
const fields = ['opt-name', 'opt-codepage', 'opt-fid', 'opt-mapid', 'opt-route', 'opt-index', 'opt-pois', 'opt-sea',
  'opt-housenumbers', 'opt-maxnodes', 'opt-nametags', 'opt-extra'];

function loadSettings() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch { /* ignore */ }
  if (!s) return;
  for (const id of fields) {
    const el = document.getElementById(id);
    if (!el || !(id in s)) continue;
    if (el.type === 'checkbox') el.checked = !!s[id];
    else el.value = s[id];
  }
  if (s.typ) document.querySelectorAll('input[name=opt-typ]').forEach((r) => { r.checked = r.value === s.typ; });
}
function saveSettings() {
  const s = {};
  for (const id of fields) {
    const el = document.getElementById(id);
    s[id] = el.type === 'checkbox' ? el.checked : el.value;
  }
  s.typ = document.querySelector('input[name=opt-typ]:checked').value;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
loadSettings();
document.querySelectorAll('#panel-build input, #panel-build select, #panel-build textarea').forEach((el) => {
  if (el.type !== 'file') el.addEventListener('change', saveSettings);
});

function readOptions() {
  const int = (id, min, max, def) => {
    const v = parseInt($(id).value, 10);
    return Number.isFinite(v) && v >= min && v <= max ? v : def;
  };
  const mapName = $('#opt-name').value.trim() || 'OSM Japan';
  const mapId = int('#opt-mapid', 10000000, 99999999, 63240001);
  return {
    mapName,
    familyId: int('#opt-fid', 1, 65535, 6324),
    productId: 1,
    mapId,
    overviewName: String(mapId - 1).padStart(8, '0'),
    codePage: int('#opt-codepage', 0, 65535, 65001),
    maxNodes: int('#opt-maxnodes', 10000, 100000000, 1600000),
    nameTagList: $('#opt-nametags').value.trim(),
    route: $('#opt-route').checked,
    index: $('#opt-index').checked,
    addPois: $('#opt-pois').checked,
    generateSea: $('#opt-sea').checked,
    housenumbers: $('#opt-housenumbers').checked,
    locationAutofill: true,
    extraArgs: $('#opt-extra').value,
  };
}

// ---------------------------------------------------------------- input file
let inputFile = null;
const fileInput = $('#input-file');
const dropzone = $('#dropzone');

function fmtSize(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1024).toFixed(1) + ' KB';
}

function setInput(file) {
  const warn = $('#input-warning');
  warn.hidden = true;
  if (!file) return;
  if (!/\.pbf$/i.test(file.name)) {
    warn.textContent = '.osm.pbf 形式のファイルを選択してください。';
    warn.hidden = false;
    return;
  }
  inputFile = file;
  $('#input-label').innerHTML = '';
  $('#input-label').append(Object.assign(document.createElement('strong'), { textContent: file.name }), ` (${fmtSize(file.size)})`);
  dropzone.classList.add('has-file');
  if (file.size > LARGE_FILE) {
    warn.textContent = `ファイルが大きいため（${fmtSize(file.size)}）、処理に非常に時間がかかるか、メモリ不足で失敗する可能性があります。地方単位のデータの利用をおすすめします。`;
    warn.hidden = false;
  }
  if (!running) {
    $('#run').disabled = false;
    $('#run-status').textContent = '準備ができました';
  }
}

fileInput.addEventListener('change', () => setInput(fileInput.files[0]));
['dragenter', 'dragover'].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('drag'); }));
['dragleave', 'drop'].forEach((ev) => dropzone.addEventListener(ev, () => dropzone.classList.remove('drag')));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) setInput(f);
});

// ---------------------------------------------------------------- console auto-scroll
const consoleEl = $('#console');
new MutationObserver(() => {
  consoleEl.scrollTop = consoleEl.scrollHeight;
}).observe(consoleEl, { childList: true, characterData: true, subtree: true });

// ---------------------------------------------------------------- run
let running = false;
let timer = null;
const resultUrls = [];

function setStep(step) {
  const idx = STEPS.indexOf(step);
  document.querySelectorAll('#progress li').forEach((li) => {
    const i = STEPS.indexOf(li.dataset.step);
    li.classList.toggle('done', step === 'done' || i < idx);
    li.classList.toggle('active', i === idx);
  });
}

function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return m ? `${m}分${String(s % 60).padStart(2, '0')}秒` : `${s}秒`;
}

function showResult(files, elapsed) {
  resultUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const box = $('#result');
  box.replaceChildren();
  const h = document.createElement('h3');
  h.textContent = `完成しました（${fmtElapsed(elapsed)}）`;
  box.append(h);
  const ul = document.createElement('ul');
  ul.className = 'downloads';
  files.sort((a, b) => (a.name === 'gmapsupp.img' ? -1 : b.name === 'gmapsupp.img' ? 1 : 0));
  for (const f of files) {
    const url = URL.createObjectURL(f.blob);
    resultUrls.push(url);
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.className = f.name === 'gmapsupp.img' ? 'button primary' : 'button';
    a.textContent = `${f.name} をダウンロード`;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = ` ${fmtSize(f.blob.size)}` + (f.name.endsWith('.typ') ? '（TYP単体。BaseCamp用などに）' : '');
    li.append(a, meta);
    ul.append(li);
  }
  box.append(ul);
  const p = document.createElement('p');
  p.className = 'hint';
  p.innerHTML = '<code>gmapsupp.img</code> を Garmin 端末または microSD の <code>Garmin</code> フォルダにコピーしてください。';
  box.append(p);
  box.hidden = false;
}

$('#run').addEventListener('click', async () => {
  if (!inputFile || running) return;
  running = true;
  saveSettings();
  const btn = $('#run');
  btn.disabled = true;
  $('#clean').disabled = true;
  $('#error').hidden = true;
  $('#result').hidden = true;
  consoleEl.textContent = '';
  const t0 = performance.now();
  timer = setInterval(() => { $('#elapsed').textContent = fmtElapsed(performance.now() - t0); }, 1000);
  const options = readOptions();
  const useTyp = document.querySelector('input[name=opt-typ]:checked').value === 'editor';
  try {
    const typBytes = useTyp && typEditor.doc
      ? typEditor.buildBytes({ fid: options.familyId, productCode: options.productId, codePage: options.codePage })
      : null;
    const { files, elapsed } = await runPipeline({
      input: inputFile,
      options: { ...options, typName: typEditor.typName },
      typBytes,
      seaFile: $('#opt-sea-file').files[0] || null,
      boundsFile: $('#opt-bounds-file').files[0] || null,
      onStep: (step, msg) => {
        setStep(step);
        $('#run-status').textContent = msg;
      },
    });
    showResult(files, elapsed);
  } catch (e) {
    console.error(e);
    const msg = String(e && e.message ? e.message : e);
    const oom = /memory|heap|allocation|out of/i.test(msg);
    $('#error').textContent = (oom ? 'メモリ不足の可能性があります。より小さい範囲のデータを使うか、詳細設定の最大ノード数を減らしてください。\n' : '') + `エラー: ${msg}`;
    $('#error').hidden = false;
    $('#run-status').textContent = '失敗しました';
    $('#log-box').open = true;
    document.querySelectorAll('#progress li.active').forEach((li) => li.classList.add('failed'));
  } finally {
    clearInterval(timer);
    running = false;
    btn.disabled = !inputFile;
    $('#clean').disabled = false;
  }
});

$('#clean').addEventListener('click', async () => {
  if (running) return;
  $('#clean').disabled = true;
  try {
    await cleanStorage();
    $('#run-status').textContent = '作業ファイルを削除しました';
  } catch (e) {
    $('#run-status').textContent = `削除に失敗しました: ${e.message}`;
  } finally {
    $('#clean').disabled = false;
  }
});

window.addEventListener('beforeunload', (e) => {
  if (running) { e.preventDefault(); e.returnValue = ''; }
});

// Warm up CheerpJ in the background once a file is chosen so the first run starts faster.
fileInput.addEventListener('change', () => { initCheerpJ().catch(() => {}); }, { once: true });
