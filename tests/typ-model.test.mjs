import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseTyp, decodeTypBytes } from '../js/typ/typ-model.js';
import { JA_NAMES } from '../js/typ/ja-names.js';

const mapnikPath = fileURLToPath(new URL('../typ/mapnik.txt', import.meta.url));
const mapnikText = () => decodeTypBytes(readFileSync(mapnikPath));

test('round trip keeps every line', () => {
  const text = mapnikText();
  const doc = parseTyp(text);
  const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  assert.equal(norm(doc.toString()), norm(text));
});

test('element counts and ids', () => {
  const doc = parseTyp(mapnikText());
  assert.equal(doc.elements('polygon').length, 53);
  assert.equal(doc.elements('line').length, 39);
  assert.equal(doc.elements('point').length, 134);
  const rest = doc.find('point', 0x2a00);
  assert.equal(rest.name, 'Restaurant');
  assert.equal(rest.typeLabel, '0x2a/0x00');
  assert.equal(doc.find('line', 0x10801).kind, 'line');
});

test('xpm colours parse, including tab separators and cpp=0', () => {
  const doc = parseTyp(mapnikText());
  const motorway = doc.find('line', 0x01);
  const x = motorway.xpm;
  assert.equal(x.ncolors, 2);
  assert.deepEqual(x.colors.map((c) => c.value), ['#E892A2', '#FF008B']);
  assert.deepEqual(motorway.colorRoles(), ['線', '縁']);
  const city = doc.find('point', 0x0100);
  assert.equal(city.xpm.width, 11);
  assert.equal(city.xpm.rows.length, 11);
  assert.deepEqual(city.xpm.colors.map((c) => [c.key, c.value]), [['!', '#737373'], [' ', 'none']]);
});

test('setColor / setName / widths', () => {
  const doc = parseTyp(mapnikText());
  const m = doc.find('line', 0x01);
  m.setColor(0, '#123456');
  m.setName('高速道路');
  m.lineWidth = 5;
  assert.equal(m.xpm.colors[0].value, '#123456');
  assert.equal(m.name, '高速道路');
  assert.equal(m.englishName, 'Motorway');
  assert.equal(m.lineWidth, 5);

  // border off -> colour table shrinks, on again -> grows
  m.borderWidth = 0;
  assert.equal(m.xpm.ncolors, 1);
  assert.deepEqual(m.colorRoles(), ['線']);
  m.borderWidth = 2;
  assert.equal(m.xpm.ncolors, 2);
  assert.equal(m.borderWidth, 2);

  // re-parse gives the same values
  const again = parseTyp(doc.toString()).find('line', 0x01);
  assert.equal(again.name, '高速道路');
  assert.equal(again.xpm.colors[0].value, '#123456');
});

test('draw order edit and id section', () => {
  const doc = parseTyp(mapnikText());
  assert.equal(doc.drawOrder.get(0x4b), 1);
  doc.setDrawLevel(0x4b, 3);
  doc.setDrawLevel(0x02, 0); // hide
  const d = parseTyp(doc.toString()).drawOrder;
  assert.equal(d.get(0x4b), 3);
  assert.equal(d.has(0x02), false);
  doc.setId({ fid: 6324, productCode: 1, codePage: 65001 });
  assert.deepEqual(parseTyp(doc.toString()).getId(), { fid: 6324, productcode: 1, codepage: 65001 });
});

test('Japanese dictionary covers all mapnik lines and polygons', () => {
  const doc = parseTyp(mapnikText());
  for (const el of [...doc.elements('polygon'), ...doc.elements('line')]) {
    assert.ok(JA_NAMES[el.key], `missing ${el.key} ${el.name}`);
  }
  const n = doc.applyNames(JA_NAMES);
  assert.ok(n > 200, `applied ${n}`);
});

test('decode Shift_JIS without BOM', () => {
  const sjis = new Uint8Array([0x5b, 0x5f, 0x69, 0x64, 0x5d, 0x0a, 0x3b, 0x93, 0xfa, 0x96, 0x7b, 0x0a]); // "[_id]\n;日本\n"
  assert.match(decodeTypBytes(sjis), /日本/);
});
