// TYP simple editor UI: colours, labels, line widths and polygon draw order.
import { parseTyp, decodeTypBytes } from './typ-model.js';
import { renderElement } from './typ-render.js';
import { JA_NAMES } from './ja-names.js';

const STORAGE_KEY = 'cheerpj-mkgmap:typ-text';
const KIND_LABEL = { polygon: 'ポリゴン', line: 'ライン', point: 'ポイント' };
const MAX_LEVEL = 8;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

function storageGet() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}
function storageSet(v) {
  try { if (v == null) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY, v); } catch { /* ignore */ }
}

export class TypEditor {
  constructor(root, { defaultUrl, onStatus } = {}) {
    this.root = root;
    this.defaultUrl = defaultUrl;
    this.onStatus = onStatus || (() => {});
    this.doc = null;
    this.fileName = 'mapnik-ja';
    this.kind = 'polygon';
    this.selected = null; // TypElement
    this.query = '';
    this._saveTimer = null;
    this.$ = (sel) => root.querySelector(sel);
    this._wire();
  }

  async init() {
    const saved = storageGet();
    if (saved) {
      try {
        const { name, text } = JSON.parse(saved);
        this._setDoc(parseTyp(text), name);
        this.onStatus('前回編集したTYPを復元しました');
        return;
      } catch { /* fall through to default */ }
    }
    await this.loadDefault();
  }

  async loadDefault() {
    const res = await fetch(this.defaultUrl);
    if (!res.ok) throw new Error(`既定TYPの読み込みに失敗しました (${res.status})`);
    const doc = parseTyp(decodeTypBytes(new Uint8Array(await res.arrayBuffer())));
    doc.applyNames(JA_NAMES);
    this._setDoc(doc, 'mapnik-ja');
    storageSet(null);
    this.onStatus('既定のTYP (mkgmap mapnik.txt + 日本語名) を読み込みました');
  }

  /** Bytes of the TYP text to hand to mkgmap, with [_id] forced to match. */
  buildBytes({ fid, productCode, codePage }) {
    const d = this.doc.clone();
    d.setId({ fid, productCode, codePage });
    return d.toBytes();
  }

  get typName() {
    return (this.fileName || 'custom').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'custom';
  }

  // ---------------------------------------------------------------------------

  _wire() {
    this.root.querySelectorAll('[data-kind]').forEach((b) =>
      b.addEventListener('click', () => {
        this.kind = b.dataset.kind;
        this.selected = null;
        this.render();
      }),
    );
    this.$('#typ-search').addEventListener('input', (e) => {
      this.query = e.target.value.trim().toLowerCase();
      this._renderList();
    });
    this.$('#typ-import').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const doc = parseTyp(decodeTypBytes(new Uint8Array(await f.arrayBuffer())));
        if (!doc.elements().length && !doc.sections('_draworder').length) throw new Error('TYPの要素が見つかりません');
        this._setDoc(doc, f.name.replace(/\.[^.]+$/, ''));
        this._changed();
        this.onStatus(`${f.name} を読み込みました`);
      } catch (err) {
        this.onStatus(`読み込みに失敗しました: ${err.message}`, true);
      }
    });
    this.$('#typ-reset').addEventListener('click', async () => {
      if (!confirm('編集内容を破棄して既定のTYPに戻しますか？')) return;
      await this.loadDefault();
    });
    this.$('#typ-ja').addEventListener('click', () => {
      const n = this.doc.applyNames(JA_NAMES);
      this._changed();
      this.render();
      this.onStatus(`${n} 件の表示名を日本語にしました`);
    });
    this.$('#typ-export').addEventListener('click', () => {
      const blob = new Blob([this.doc.toBytes()], { type: 'text/plain;charset=utf-8' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `${this.typName}.txt` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    });
  }

  _setDoc(doc, name) {
    this.doc = doc;
    this.fileName = name;
    this.selected = null;
    this.render();
  }

  _changed() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => storageSet(JSON.stringify({ name: this.fileName, text: this.doc.toString() })), 400);
  }

  _counts() {
    const c = {};
    for (const k of Object.keys(KIND_LABEL)) c[k] = this.doc.elements(k).length;
    return c;
  }

  render() {
    if (!this.doc) return;
    const counts = this._counts();
    this.root.querySelectorAll('[data-kind]').forEach((b) => {
      const k = b.dataset.kind;
      b.setAttribute('aria-selected', String(k === this.kind));
      const c = b.querySelector('.count');
      if (c) c.textContent = k === 'draworder' ? this.doc.drawOrder.size : counts[k];
    });
    this.$('#typ-filename').textContent = `${this.typName}.txt`;
    const isOrder = this.kind === 'draworder';
    this.$('#typ-browser').hidden = isOrder;
    this.$('#typ-order').hidden = !isOrder;
    if (isOrder) this._renderOrder();
    else {
      this._renderList();
      this._renderDetail();
    }
  }

  _matches(el) {
    if (!this.query) return true;
    const q = this.query;
    return el.name.toLowerCase().includes(q) || el.englishName.toLowerCase().includes(q) || el.typeLabel.includes(q);
  }

  _renderList() {
    const list = this.$('#typ-list');
    list.replaceChildren();
    const els = this.doc.elements(this.kind).filter((e) => this._matches(e));
    const order = this.doc.drawOrder;
    for (const el of els) {
      const sw = h('canvas', { class: `swatch swatch-${el.kind}`, 'aria-hidden': 'true' });
      const hidden = el.kind === 'polygon' && !order.has(el.id);
      const item = h(
        'li',
        {},
        h(
          'button',
          {
            type: 'button',
            class: 'typ-item',
            'aria-current': this.selected && this.selected.section === el.section ? 'true' : null,
            onclick: () => {
              this.selected = el;
              this._renderList();
              this._renderDetail();
            },
          },
          sw,
          h('span', { class: 'typ-item-text' },
            h('span', { class: 'typ-item-name' }, el.name || '(名前なし)'),
            h('span', { class: 'typ-item-meta' }, el.typeLabel, hidden ? ' · 非表示' : '')),
        ),
      );
      list.append(item);
      requestAnimationFrame(() => renderElement(el, sw));
    }
    if (!els.length) list.append(h('li', { class: 'empty' }, '該当する要素はありません'));
  }

  _renderDetail() {
    const box = this.$('#typ-detail');
    box.replaceChildren();
    const el = this.selected;
    if (!el) {
      box.append(h('p', { class: 'muted' }, '左の一覧から編集する要素を選んでください。'));
      return;
    }
    const preview = h('canvas', { class: `preview preview-${el.kind}`, 'aria-label': 'プレビュー' });
    const redraw = () => {
      renderElement(el, preview, { big: true });
      this._renderList();
    };
    const commit = () => {
      this._changed();
      redraw();
    };

    box.append(
      h('div', { class: 'detail-head' },
        h('div', {},
          h('div', { class: 'detail-kind' }, `${KIND_LABEL[el.kind]} ${el.typeLabel}`),
          h('h3', {}, el.name || '(名前なし)')),
      ),
      preview,
    );

    // name
    const nameInput = h('input', {
      type: 'text', value: el.name, id: 'typ-name',
      onchange: (e) => {
        el.setName(e.target.value);
        box.querySelector('h3').textContent = el.name || '(名前なし)';
        commit();
      },
    });
    box.append(
      h('div', { class: 'field' },
        h('label', { for: 'typ-name' }, '表示名'),
        nameInput,
        el.englishName && el.englishName !== el.name ? h('p', { class: 'hint' }, `英語名: ${el.englishName}`) : null),
    );

    // colours
    const x = el.xpm;
    if (x && x.colors.length) {
      const roles = el.colorRoles();
      const grid = h('div', { class: 'color-grid' });
      x.colors.forEach((c, i) => {
        const isNone = /^none$/i.test(c.value);
        const canNone = el.kind === 'point' || (x.width > 0 && (i === 1 || i === 3));
        const id = `typ-color-${i}`;
        const color = h('input', {
          type: 'color', id,
          value: isNone ? '#ffffff' : c.value.slice(0, 7).toLowerCase(),
          disabled: isNone,
          oninput: (e) => {
            el.setColor(i, e.target.value);
            hexLabel.textContent = e.target.value.toUpperCase();
            renderElement(el, preview, { big: true });
          },
          onchange: commit,
        });
        const hexLabel = h('code', {}, isNone ? '透明' : c.value.toUpperCase());
        const none = canNone
          ? h('label', { class: 'inline' },
            h('input', {
              type: 'checkbox', checked: isNone,
              onchange: (e) => {
                el.setColor(i, e.target.checked ? 'none' : color.value);
                color.disabled = e.target.checked;
                hexLabel.textContent = e.target.checked ? '透明' : color.value.toUpperCase();
                commit();
              },
            }), '透明')
          : null;
        grid.append(h('div', { class: 'color-row' }, h('label', { for: id }, roles[i] || `色${i + 1}`), color, hexLabel, none));
      });
      box.append(h('fieldset', {}, h('legend', {}, '色'), grid));
      if (el.kind === 'point') box.append(h('p', { class: 'hint' }, 'アイコンの形はそのままで、パレットの色だけを変更できます。'));
    } else {
      box.append(h('p', { class: 'hint' }, 'この要素は色指定がなく、端末の既定の表示になります。'));
    }

    // line widths
    if (el.kind === 'line') {
      if (el.isSolid) {
        const num = (label, id, value, max, set) =>
          h('div', { class: 'field field-inline' },
            h('label', { for: id }, label),
            h('input', {
              type: 'number', id, min: 0, max, value,
              onchange: (e) => {
                set(+e.target.value);
                this._renderDetail();
                this._changed();
                this._renderList();
              },
            }), h('span', { class: 'unit' }, 'px'));
        box.append(
          h('fieldset', {}, h('legend', {}, '線の太さ'),
            num('線幅', 'typ-lw', el.lineWidth, 31, (v) => { el.lineWidth = v; }),
            num('縁の幅', 'typ-bw', el.borderWidth, 15, (v) => { el.borderWidth = v; })),
        );
      } else {
        box.append(h('p', { class: 'hint' }, `模様付きのラインです（太さ ${x.height}px は模様で決まります）。`));
      }
    }

    // draw order
    if (el.kind === 'polygon') {
      const lv = this.doc.drawOrder.get(el.id) || 0;
      box.append(
        h('div', { class: 'field field-inline' },
          h('label', { for: 'typ-level' }, '描画順'),
          this._levelSelect('typ-level', lv, (v) => {
            this.doc.setDrawLevel(el.id, v);
            this._changed();
            this._renderList();
          }),
          h('span', { class: 'hint' }, '大きいほど上に描画。「非表示」は描画されません。')),
      );
    }
    requestAnimationFrame(() => renderElement(el, preview, { big: true }));
  }

  _levelSelect(id, value, onChange) {
    const sel = h('select', { id, onchange: (e) => onChange(+e.target.value) });
    sel.append(h('option', { value: 0 }, '非表示'));
    const max = Math.max(MAX_LEVEL, value);
    for (let i = 1; i <= max; i++) sel.append(h('option', { value: i }, String(i)));
    sel.value = String(value);
    return sel;
  }

  _renderOrder() {
    const box = this.$('#typ-order-list');
    box.replaceChildren();
    const order = this.doc.drawOrder;
    const polys = new Map(this.doc.elements('polygon').map((e) => [e.id, e]));
    const ids = new Set([...order.keys(), ...polys.keys()]);
    const rows = [...ids].map((id) => ({ id, lv: order.get(id) || 0, el: polys.get(id) }));
    rows.sort((a, b) => (b.lv || -1) - (a.lv || -1) || a.id - b.id);
    let lastLv = null;
    for (const r of rows) {
      if (r.lv !== lastLv) {
        box.append(h('li', { class: 'order-group' }, r.lv ? `レベル ${r.lv}` : '非表示'));
        lastLv = r.lv;
      }
      const sw = h('canvas', { class: 'swatch swatch-polygon', 'aria-hidden': 'true' });
      const label = r.el ? r.el.name : JA_NAMES[`polygon:${r.id.toString(16)}`] || '(TYP定義なし・端末既定色)';
      box.append(
        h('li', { class: 'order-row' },
          sw,
          h('span', { class: 'typ-item-text' },
            h('span', { class: 'typ-item-name' }, label),
            h('span', { class: 'typ-item-meta' }, '0x' + r.id.toString(16).padStart(2, '0'))),
          this._levelSelect(`lv-${r.id}`, r.lv, (v) => {
            this.doc.setDrawLevel(r.id, v);
            this._changed();
            this._renderOrder();
          })),
      );
      if (r.el) requestAnimationFrame(() => renderElement(r.el, sw));
    }
  }
}
