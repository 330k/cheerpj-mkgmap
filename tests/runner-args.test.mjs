import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMkgmapArgs, buildSplitterArgs } from '../js/runner.js';

const base = {
  mapName: 'OSM Japan', familyId: 6324, productId: 1, mapId: 63240001, overviewName: '63240000',
  codePage: 65001, maxNodes: 1600000, nameTagList: 'name:ja,name',
  route: true, index: true, addPois: true, generateSea: true, housenumbers: false, locationAutofill: true,
};

test('mkgmap args for defaults', () => {
  const a = buildMkgmapArgs(base);
  for (const x of ['--family-id=6324', '--code-page=65001', '--route', '--index', '--gmapsupp', '--drive-on=left',
    '--name-tag-list=name:ja,name', '--max-jobs=1']) assert.ok(a.includes(x), x);
  assert.ok(a.some((x) => x.startsWith('--generate-sea=')));
  assert.ok(!a.includes('--lower-case'));
  assert.ok(!a.includes('--housenumbers'));
});

test('precomp sea replaces generate-sea, extra args are normalized', () => {
  const a = buildMkgmapArgs({ ...base, precompSea: '/str/sea.zip', bounds: '/str/b.zip', codePage: 1252,
    extraArgs: 'min-size-polygon=8\n# comment\n  --make-opposite-cycleways \n' });
  assert.ok(a.includes('--precomp-sea=/str/sea.zip'));
  assert.ok(!a.some((x) => x.startsWith('--generate-sea')));
  assert.ok(a.includes('--bounds=/str/b.zip'));
  assert.ok(a.includes('--lower-case'));
  assert.ok(a.includes('--min-size-polygon=8'));
  assert.ok(a.includes('--make-opposite-cycleways'));
  assert.ok(!a.some((x) => x.includes('comment')));
});

test('splitter args', () => {
  const a = buildSplitterArgs(base);
  assert.ok(a.includes('--mapid=63240001'));
  assert.ok(a.includes('--max-nodes=1600000'));
  assert.ok(a.includes('--output=pbf'));
});
