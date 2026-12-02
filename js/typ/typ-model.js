// TYP text-format (mkgmap TYP compiler input) parser / editor / serializer.
//
// Design: the original lines of the file are kept verbatim. Editing operations
// rewrite or insert only the lines that hold the edited value, so anything the
// editor does not understand (comments, icons, night colours, vendor extensions
// written by TYPWiz / TYPViewer, ...) survives a round trip unchanged.

const SECTION_RE = /^\s*\[([^\]]+)\]\s*$/;
const END_RE = /^\s*\[end\]\s*$/i;
const XPM_RE = /^\s*(Day)?Xpm\s*=\s*"\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*"/i;
const STRING_RE = /^\s*String(\d*)\s*=\s*(.*)$/i;

export const ELEMENT_KINDS = ['polygon', 'line', 'point'];

/** Decode TYP file bytes, honouring a BOM or an emacs style coding header. */
export function decodeTypBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder('utf-8').decode(u8.subarray(3));
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  const head = new TextDecoder('latin1').decode(u8.subarray(0, 512));
  const m = head.match(/-\*-\s*coding:\s*([\w.-]+)\s*-\*-/i);
  let charset = m ? m[1] : 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: !m }).decode(u8);
  } catch {
    // Not valid UTF-8 and no declaration: Japanese TYP files are usually Shift_JIS.
    try { return new TextDecoder('shift_jis').decode(u8); } catch { return new TextDecoder('latin1').decode(u8); }
  }
}

/** Encode as UTF-8 with BOM (what the mkgmap TYP compiler detects most reliably). */
export function encodeTypText(text) {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(body, 3);
  return out;
}

export function parseTyp(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const items = [];
  let cur = null;
  for (const line of lines) {
    if (cur) {
      if (END_RE.test(line)) {
        cur.endLine = line;
        items.push(cur);
        cur = null;
      } else {
        cur.lines.push(line);
      }
      continue;
    }
    const m = line.match(SECTION_RE);
    if (m && !END_RE.test(line)) {
      cur = { kind: 'section', name: m[1].trim().toLowerCase(), headerLine: line, lines: [], endLine: '[end]' };
    } else {
      items.push({ kind: 'raw', line });
    }
  }
  if (cur) items.push(cur); // unterminated section: keep it, serialize adds [end]
  return new TypDocument(items);
}

function parseIntAuto(s) {
  s = String(s).trim();
  return /^0x/i.test(s) ? parseInt(s, 16) : parseInt(s, 10);
}

function hex(n, pad = 2) {
  return '0x' + n.toString(16).padStart(pad, '0');
}

/** Strip trailing comments / junk from a "key=value" value. */
function firstToken(v) {
  return String(v).trim().split(/[\s;]/)[0];
}

function findLine(lines, re) {
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i;
  return -1;
}

export class TypElement {
  constructor(section) {
    this.section = section;
    this.kind = section.name.slice(1); // _polygon -> polygon
  }

  get lines() {
    return this.section.lines;
  }

  get typeCode() {
    const i = findLine(this.lines, /^\s*type\s*=/i);
    return i < 0 ? NaN : parseIntAuto(firstToken(this.lines[i].split('=')[1]));
  }

  get subtypeCode() {
    const i = findLine(this.lines, /^\s*subtype\s*=/i);
    return i < 0 ? null : parseIntAuto(firstToken(this.lines[i].split('=')[1]));
  }

  /** Normalized numeric id: type for lines/polygons, (type<<8|subtype) for points. */
  get id() {
    const t = this.typeCode;
    if (this.kind !== 'point') return t;
    if (t > 0xff) return t;
    return (t << 8) | (this.subtypeCode || 0);
  }

  get key() {
    return `${this.kind}:${this.id.toString(16)}`;
  }

  get typeLabel() {
    const id = this.id;
    if (this.kind === 'point') return `${hex(id >> 8, 2)}/${hex(id & 0xff, 2)}`;
    return hex(id, 2);
  }

  // ---- labels ---------------------------------------------------------------

  get strings() {
    const out = [];
    this.lines.forEach((line, idx) => {
      const m = line.match(STRING_RE);
      if (!m) return;
      const v = m[2];
      const lm = v.match(/^\s*(0x[0-9a-f]+|\d+)\s*,(.*)$/i);
      if (lm) out.push({ idx, lang: parseIntAuto(lm[1]), text: lm[2].trim() });
      else out.push({ idx, lang: 0, text: v.trim() });
    });
    return out;
  }

  get name() {
    const s = this.strings;
    const def = s.find((x) => x.lang === 0) || s[0];
    return def ? def.text : '';
  }

  /** English label (lang 0x04), falling back to the default label. */
  get englishName() {
    const s = this.strings;
    const en = s.find((x) => x.lang === 4);
    return en ? en.text : this.name;
  }

  /**
   * Set the default (language 0x00) label. The previous default label is kept
   * as the English (0x04) label if there is none yet, so devices set to English
   * still show something sensible.
   */
  setName(text) {
    text = String(text).replace(/[\r\n]/g, ' ').trim();
    const s = this.strings;
    const def = s.find((x) => x.lang === 0);
    if (def) {
      if (def.text === text) return;
      if (!s.some((x) => x.lang === 4) && def.text) this.lines.splice(def.idx + 1, 0, `String=0x04,${def.text}`);
      this.lines[def.idx] = `String=${text}`;
      return;
    }
    if (!text) return;
    let at = s.length ? s[0].idx : this._afterTypeIdx();
    this.lines.splice(at, 0, `String=${text}`);
  }

  _afterTypeIdx() {
    let i = findLine(this.lines, /^\s*subtype\s*=/i);
    if (i < 0) i = findLine(this.lines, /^\s*type\s*=/i);
    return i + 1;
  }

  // ---- xpm ------------------------------------------------------------------

  /** Parsed XPM: {lineIdx, width, height, ncolors, cpp, colors:[{idx,key,value}], rows:[string]} */
  get xpm() {
    const L = this.lines;
    const i = findLine(L, XPM_RE);
    if (i < 0) return null;
    const m = L[i].match(XPM_RE);
    const width = +m[2], height = +m[3], ncolors = +m[4], cpp = +m[5];
    const colors = [];
    let j = i + 1;
    while (j < L.length && colors.length < ncolors) {
      const line = L[j];
      const q = line.match(/^\s*"(.*)"(.*)$/);
      if (q) {
        const inner = q[1];
        let key, rest;
        if (cpp > 0) {
          key = inner.slice(0, cpp);
          rest = inner.slice(cpp);
        } else {
          const km = inner.match(/^(.*?)(\s+c\s+.*)$/i);
          key = km ? km[1] : '';
          rest = km ? km[2] : inner;
        }
        const vm = rest.match(/^\s*c\s+(\S+)/i);
        colors.push({ idx: j, key, value: vm ? vm[1] : 'none', extra: q[2] });
      } else if (!/^\s*(;|$)/.test(line)) {
        break; // malformed; stop
      }
      j++;
    }
    const rows = [];
    if (width > 0 && height > 0 && ncolors > 0) {
      while (j < L.length && rows.length < height) {
        const q = L[j].match(/^\s*"(.*)"/);
        if (q) rows.push(q[1]);
        else if (!/^\s*(;|$)/.test(L[j])) break;
        j++;
      }
    }
    return { lineIdx: i, width, height, ncolors, cpp, colors, rows, isDay: !!m[1] };
  }

  /** Whether the element is drawn as a solid colour (no bitmap). */
  get isSolid() {
    const x = this.xpm;
    return !x || x.width === 0;
  }

  /** Human readable role of each colour slot (Japanese). */
  colorRoles() {
    const x = this.xpm;
    if (!x) return [];
    const n = x.ncolors;
    if (this.kind === 'point') return x.colors.map((c, i) => `色${i + 1}`);
    if (x.width === 0) {
      if (this.kind === 'line' && this.borderWidth > 0) {
        return n >= 4 ? ['線(昼)', '縁(昼)', '線(夜)', '縁(夜)'] : ['線', '縁'];
      }
      const base = this.kind === 'line' ? '線' : '塗り';
      return n >= 2 ? [`${base}(昼)`, `${base}(夜)`] : [base];
    }
    return n >= 4 ? ['前景(昼)', '背景(昼)', '前景(夜)', '背景(夜)'] : ['前景', '背景'];
  }

  setColor(index, value) {
    const x = this.xpm;
    if (!x || !x.colors[index]) throw new Error('no such colour');
    const c = x.colors[index];
    let v = String(value).trim();
    if (/^#[0-9a-f]{6}$/i.test(v) && /^#[0-9a-f]{8}$/i.test(c.value)) v += c.value.slice(7); // keep alpha
    v = v.toUpperCase().replace(/^NONE$/, 'none');
    this.lines[c.idx] = `"${c.key} c ${v}"${c.extra || ''}`;
  }

  _setXpmColorCount(n) {
    const x = this.xpm;
    this.lines[x.lineIdx] = this.lines[x.lineIdx].replace(
      /"\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*"/,
      (_, w, h, _n, c) => `"${w} ${h} ${n} ${c}"`,
    );
  }

  // ---- line geometry ----------------------------------------------------------

  _getNum(re) {
    const i = findLine(this.lines, re);
    return i < 0 ? 0 : parseIntAuto(firstToken(this.lines[i].split('=')[1])) || 0;
  }

  _setNum(re, name, value) {
    const i = findLine(this.lines, re);
    const line = `${name}=${value}`;
    if (i >= 0) this.lines[i] = line;
    else {
      const x = this.xpm;
      this.lines.splice(x ? x.lineIdx : this._afterTypeIdx(), 0, line);
    }
  }

  get lineWidth() {
    return this._getNum(/^\s*LineWidth\s*=/i);
  }

  set lineWidth(v) {
    v = Math.max(0, Math.min(31, Math.round(+v || 0)));
    this._setNum(/^\s*LineWidth\s*=/i, 'LineWidth', v);
  }

  get borderWidth() {
    return this._getNum(/^\s*BorderWidth\s*=/i);
  }

  /**
   * Change the border width. For solid lines this also adds/removes the border
   * colour entries so the XPM colour table stays consistent:
   *   no border: [line] or [day, night]
   *   border   : [line, border] or [dayLine, dayBorder, nightLine, nightBorder]
   */
  set borderWidth(v) {
    v = Math.max(0, Math.min(15, Math.round(+v || 0)));
    const old = this.borderWidth;
    const x = this.xpm;
    if (x && x.width === 0 && (old > 0) !== (v > 0)) {
      const cols = x.colors;
      const lastIdx = cols.length ? cols[cols.length - 1].idx : x.lineIdx;
      if (v > 0) {
        const border = darken(cols[0] ? cols[0].value : '#808080');
        if (cols.length >= 2) {
          // [day, night] -> [day, border, night, border]
          this.lines.splice(lastIdx + 1, 0, `"4 c ${border}"`);
          this.lines.splice(cols[0].idx + 1, 0, `"2 c ${border}"`);
          this._setXpmColorCount(4);
        } else {
          this.lines.splice(lastIdx + 1, 0, `"2 c ${border}"`);
          this._setXpmColorCount(2);
        }
      } else if (cols.length >= 4) {
        // [day, border, night, border] -> [day, night]
        this.lines.splice(cols[3].idx, 1);
        this.lines.splice(cols[1].idx, 1);
        this._setXpmColorCount(2);
      } else if (cols.length >= 2) {
        this.lines.splice(cols[1].idx, 1);
        this._setXpmColorCount(1);
      }
    }
    if (v === 0 && old === 0) return;
    this._setNum(/^\s*BorderWidth\s*=/i, 'BorderWidth', v);
  }
}

function darken(color) {
  const m = /^#([0-9a-f]{6})/i.exec(color);
  if (!m) return '#404040';
  const n = parseInt(m[1], 16);
  const f = (s) => Math.round(((n >> s) & 0xff) * 0.6);
  return '#' + [16, 8, 0].map((s) => f(s).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export class TypDocument {
  constructor(items) {
    this.items = items;
  }

  sections(name) {
    return this.items.filter((it) => it.kind === 'section' && (!name || it.name === name));
  }

  elements(kind) {
    const out = [];
    for (const s of this.sections()) {
      const k = s.name.slice(1);
      if (ELEMENT_KINDS.includes(k) && (!kind || k === kind)) {
        const el = new TypElement(s);
        if (!Number.isNaN(el.typeCode)) out.push(el);
      }
    }
    return out;
  }

  find(kind, id) {
    return this.elements(kind).find((e) => e.id === id) || null;
  }

  // ---- [_id] ----------------------------------------------------------------

  /** Force FID / ProductCode / CodePage so they match the mkgmap options. */
  setId({ fid, productCode, codePage }) {
    let sec = this.sections('_id')[0];
    if (!sec) {
      sec = { kind: 'section', name: '_id', headerLine: '[_id]', lines: [], endLine: '[end]' };
      const firstSec = this.items.findIndex((it) => it.kind === 'section' && it.name !== '_comments');
      this.items.splice(firstSec < 0 ? this.items.length : firstSec, 0, sec);
    }
    const keep = sec.lines.filter((l) => !/^\s*;?\s*(FID|ProductCode|PID|CodePage)\s*=/i.test(l));
    const add = [];
    if (fid != null) add.push(`FID=${fid}`);
    if (productCode != null) add.push(`ProductCode=${productCode}`);
    if (codePage != null) add.push(`CodePage=${codePage}`);
    sec.lines = [...add, ...keep];
  }

  getId() {
    const sec = this.sections('_id')[0];
    const out = {};
    if (!sec) return out;
    for (const l of sec.lines) {
      const m = l.match(/^\s*(FID|ProductCode|PID|CodePage)\s*=\s*(\S+)/i);
      if (m) out[m[1].toLowerCase()] = parseIntAuto(m[2]);
    }
    return out;
  }

  // ---- [_drawOrder] -----------------------------------------------------------

  /** Map<polygonType, level>. */
  get drawOrder() {
    const map = new Map();
    const sec = this.sections('_draworder')[0];
    if (!sec) return map;
    for (const l of sec.lines) {
      const m = l.match(/^\s*Type\s*=\s*(0x[0-9a-f]+|\d+)\s*,\s*(\d+)/i);
      if (m) map.set(parseIntAuto(m[1]), +m[2]);
    }
    return map;
  }

  /** Replace draw order. Entries with level <= 0 are removed (polygon hidden). */
  setDrawOrder(map) {
    let sec = this.sections('_draworder')[0];
    if (!sec) {
      sec = { kind: 'section', name: '_draworder', headerLine: '[_drawOrder]', lines: [], endLine: '[end]' };
      const firstEl = this.items.findIndex((it) => it.kind === 'section' && ELEMENT_KINDS.includes(it.name.slice(1)));
      this.items.splice(firstEl < 0 ? this.items.length : firstEl, 0, sec);
    }
    const entries = [...map.entries()].filter(([, lv]) => lv > 0).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const comments = sec.lines.filter((l) => /^\s*;/.test(l));
    sec.lines = [...comments, ...entries.map(([t, lv]) => `Type=${hex(t, 3)},${lv}`)];
  }

  setDrawLevel(type, level) {
    const m = this.drawOrder;
    m.set(type, level);
    this.setDrawOrder(m);
  }

  // ---- whole-document helpers ------------------------------------------------

  /** Apply a {key: name} dictionary (keys as TypElement.key). Returns count. */
  applyNames(dict) {
    let n = 0;
    for (const el of this.elements()) {
      const name = dict[el.key];
      if (name && el.name !== name) {
        el.setName(name);
        n++;
      }
    }
    return n;
  }

  toString() {
    const out = [];
    for (const it of this.items) {
      if (it.kind === 'raw') {
        // keep the coding header truthful: we always write UTF-8
        out.push(it.line.replace(/(-\*-\s*coding:\s*)[\w.-]+(\s*-\*-)/i, '$1UTF-8$2'));
      } else {
        out.push(it.headerLine, ...it.lines, it.endLine || '[end]');
      }
    }
    return out.join('\r\n');
  }

  toBytes() {
    return encodeTypText(this.toString());
  }

  clone() {
    return parseTyp(this.toString());
  }
}
