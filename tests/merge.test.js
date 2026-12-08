import test from 'node:test';
import assert from 'node:assert/strict';
import { planMerge, pickBlobs, normalizeMode } from '../src/merge.js';
import { normalizeRecord } from '../src/model.js';

const rec = (id, over = {}) => normalizeRecord({
  id, type: 'image', title: `记录 ${id}`, assetIds: [], tagIds: [], links: [],
  content: { status: 'record', rating: 0, rights: 'unmarked' }, ...over,
});
const cat = (id, name, parentId = null) => ({ id, name, parentId });
const tag = (id, name, group = '未分组') => ({ id, name, group });
const asset = (id, over = {}) => ({ id, name: `${id}.jpg`, mime: 'image/jpeg', size: 10, sha256: `hash-${id}`, ...over });

function ids(list) { return list.map(x => x.id).sort(); }

test('normalizeMode 兼容 4.4 的 restore 名字', () => {
  assert.equal(normalizeMode('restore'), 'overwrite');
  assert.equal(normalizeMode('replace'), 'replace');
  assert.equal(normalizeMode('nonsense'), 'merge');
  assert.equal(normalizeMode(undefined), 'merge');
});

test('合并模式：同 ID 只留一份，不另存孪生记录', () => {
  const current = { records: [rec('a'), rec('b', { title: '本地改过', updatedAt: new Date(Date.now() + 60000).toISOString() })], categories: [], tags: [], assets: [] };
  const incoming = {
    records: [rec('a'), rec('b', { title: '新标题' }), rec('c')],
    categories: [], tags: [], assets: [],
  };
  const plan = planMerge({ incoming, current, mode: 'merge', uid: () => 'new-id' });
  assert.equal(plan.skipped, 2);
  assert.deepEqual(ids(plan.records), ['c']);
  assert.ok(plan.notes.some(x => x.includes('保留本地')));
});

test('合并模式：包里的版本确实更新时才采用包里的', () => {
  const current = { records: [rec('a', { title: '本地旧' })], categories: [], tags: [], assets: [] };
  const incoming = {
    records: [rec('a', { title: '包里的新', updatedAt: new Date(Date.now() + 60000).toISOString() })],
    categories: [], tags: [], assets: [],
  };
  const plan = planMerge({ incoming, current, mode: 'merge' });
  assert.deepEqual(ids(plan.records), ['a']);
  assert.equal(plan.records[0].title, '包里的新');
  assert.equal(plan.updated, 1);
});

test('覆盖模式：同 ID 记录被替换，本地独有记录不受影响', () => {
  const current = { records: [rec('a', { title: '旧' }), rec('local')], categories: [], tags: [], assets: [] };
  const incoming = { records: [rec('a', { title: '备份' })], categories: [], tags: [], assets: [] };
  const plan = planMerge({ incoming, current, mode: 'overwrite' });
  assert.equal(plan.updated, 1);
  assert.deepEqual(ids(plan.records), ['a']);
  assert.equal(plan.records[0].title, '备份');
});

test('附件哈希相同但本地二进制丢了：这次要把文件写回去', () => {
  const current = { records: [], categories: [], tags: [], assets: [asset('x')] };
  const incoming = { records: [], categories: [], tags: [], assets: [asset('x')] };
  const missing = planMerge({ incoming, current, mode: 'merge', currentBlobIds: new Set() });
  assert.ok(missing.blobIds.has('x'));
  assert.ok(missing.notes.some(n => n.includes('本地文件缺失')));

  const present = planMerge({ incoming, current, mode: 'merge', currentBlobIds: new Set(['x']) });
  assert.equal(present.blobIds.size, 0);
  assert.equal(present.skipped, 1);
});

test('合并模式里同 ID 但哈希不同的附件保留本地，不再复制一份', () => {
  const current = { records: [], categories: [], tags: [], assets: [asset('x', { sha256: 'old' })] };
  const incoming = { records: [], categories: [], tags: [], assets: [asset('x', { sha256: 'new' })] };
  const plan = planMerge({ incoming, current, mode: 'merge', uid: () => 'copy', currentBlobIds: new Set(['x']) });
  assert.deepEqual(ids(plan.assets), []);
  assert.equal(plan.blobIds.size, 0);
  assert.ok(plan.notes.some(n => n.includes('保留本地文件')));
});

test('没有 sha256 的老备份：同名同大小视为同一个文件，不会重复入库', () => {
  const current = { records: [], categories: [], tags: [], assets: [asset('x', { sha256: '' })] };
  const incoming = { records: [], categories: [], tags: [], assets: [asset('x', { sha256: '' })] };
  const plan = planMerge({ incoming, current, mode: 'merge', currentBlobIds: new Set(['x']) });
  assert.deepEqual(ids(plan.assets), []);
  assert.equal(plan.skipped, 1);
});

test('分类父级丢失时降为一级，记录里的无效引用被清掉', () => {
  const incoming = {
    records: [rec('r', { categoryId: 'ghost', tagIds: ['nope'] })],
    categories: [cat('child', '子类', 'missing-parent')],
    tags: [], assets: [],
  };
  const plan = planMerge({ incoming, current: { records: [], categories: [], tags: [], assets: [] }, mode: 'merge' });
  assert.equal(plan.categories[0].parentId, null);
  assert.equal(plan.records[0].categoryId, null);
  assert.deepEqual(plan.records[0].tagIds, []);
});

test('pickBlobs 只取真正要写的二进制，缩略图键加 thumb 前缀', () => {
  const incoming = {
    assets: [asset('a'), asset('b')],
    blobs: new Map([['a', new Blob(['A'])], ['b', new Blob(['B'])]]),
    thumbs: new Map([['a', new Blob(['TA'])]]),
  };
  const plan = planMerge({ incoming, current: { records: [], categories: [], tags: [], assets: [] }, mode: 'merge' });
  plan.blobIds = new Set(['a']);
  const picked = pickBlobs(incoming, plan);
  assert.deepEqual([...picked.keys()].sort(), ['a', 'thumb:a']);
});

test('整库恢复：内容一模一样的记录也要写回去（因为库已经清空）', () => {
  const current = { records: [rec('a')], categories: [], tags: [], assets: [asset('x')] };
  const incoming = { records: [rec('a')], categories: [], tags: [], assets: [asset('x')] };
  const plan = planMerge({ incoming, current, mode: 'replace', currentBlobIds: new Set(['x']) });
  assert.deepEqual(ids(plan.records), ['a']);
  assert.equal(plan.skipped, 0);
  assert.ok(plan.blobIds.has('x'), '本地已有的文件也要一起搬，否则清空后就成了空壳');
});

test('覆盖模式仍然跳过完全相同的记录，也不重复搬二进制', () => {
  const current = { records: [rec('a')], categories: [], tags: [], assets: [asset('x')] };
  const incoming = { records: [rec('a')], categories: [], tags: [], assets: [asset('x')] };
  const plan = planMerge({ incoming, current, mode: 'overwrite', currentBlobIds: new Set(['x']) });
  assert.deepEqual(ids(plan.records), []);
  assert.equal(plan.blobIds.size, 0);
});
