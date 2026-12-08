// 米仓 4.5 · 导入合并的纯逻辑（不碰数据库，方便单元测试）
//
// 三种模式：
//   merge     合并：只加新的；ID 撞了内容不同的，同一条记录只留一份——
//             包里的更新时间更晚才采用包里的，否则保留本地。绝不另存第二份。
//   overwrite 覆盖同 ID：同 ID 的分类/标签/附件/记录用备份里的版本替换，
//             本地独有的东西保留（所以它不是「整库恢复」）。
//   replace   整库恢复：调用方先清空再写入，这里的逻辑等同 overwrite，
//             区别在数据库层（先拍快照、可回滚）。
//
// 返回值只描述「该写什么」，真正的读写由 backup.js 完成，二进制也由它搬。
import { normalizeRecord, normalizeCategory, normalizeTag } from './model.js';

export const IMPORT_MODES = ['merge', 'overwrite', 'replace'];

export function normalizeMode(mode) {
  if (mode === 'restore') return 'overwrite'; // 4.4 的旧名字，保持兼容
  return IMPORT_MODES.includes(mode) ? mode : 'merge';
}

/**
 * @param {object} input
 * @param {object} input.incoming  {records, categories, tags, assets}
 * @param {object} input.current   {records, categories, tags, assets}
 * @param {Set<string>} [input.currentBlobIds] 本地已存在的附件二进制 ID
 * @param {'merge'|'overwrite'|'replace'} [input.mode]
 * @param {() => string} [input.uid]
 */
export function planMerge({ incoming, current, currentBlobIds = new Set(), mode = 'merge', uid }) {
  const resolved = normalizeMode(mode);
  const replaceAll = resolved === 'replace'; // 先清空再整体写入
  const replace = resolved !== 'merge';      // 覆盖同 ID（含整库恢复）
  const makeId = uid || (() => `id-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
  const existingR = new Map((current.records || []).map(x => [x.id, x]));
  const existingA = new Map((current.assets || []).map(x => [x.id, x]));
  const existingC = new Map((current.categories || []).map(x => [x.id, x]));
  const existingT = new Map((current.tags || []).map(x => [x.id, x]));

  const catMap = new Map();
  const tagMap = new Map();
  const assetMap = new Map();
  const cats = [];
  const tags = [];
  const assets = [];
  const records = [];
  const conflicts = [];
  const notes = [];
  // 提示只留前面几十条，免得导入几千条时刷屏、也免得把提示数组撑爆内存。
  const say = text => { if (notes.length < 30) notes.push(text); };
  const blobIds = new Set();
  let skipped = 0;
  let updated = 0;

  for (const c of incoming.categories || []) {
    const old = existingC.get(c.id);
    if (old && replace) {
      cats.push(c);
      updated += 1;
    } else if (old && (old.name !== c.name || old.parentId !== c.parentId)) {
      // 同一条分类只留一份：绝不复制出第二个同名分类，否则库越导越乱。
      say(`分类「${c.name}」本地已有且不同，保留本地版本。`);
    } else if (!old) {
      cats.push(c);
    }
  }
  for (const c of cats) if (c.parentId) c.parentId = catMap.get(c.parentId) || c.parentId;

  for (const t of incoming.tags || []) {
    const old = existingT.get(t.id);
    if (old && replace) {
      tags.push(t);
      updated += 1;
    } else if (old && (old.name !== t.name || old.group !== t.group)) {
      say(`标签「${t.name}」本地已有且不同，保留本地版本。`);
    } else if (!old) {
      tags.push(t);
    }
  }

  for (const a of incoming.assets || []) {
    const old = existingA.get(a.id);
    // 整库恢复会先清空，所以每一条都要写、每个二进制都要搬，不能因为「本地一样」就跳过。
    if (replaceAll) {
      assets.push(a);
      assetMap.set(a.id, a.id);
      blobIds.add(a.id);
      if (old) updated += 1;
      continue;
    }
    if (!old) {
      assets.push(a);
      assetMap.set(a.id, a.id);
      blobIds.add(a.id);
      continue;
    }
    const sameHash = Boolean(old.sha256 && a.sha256 && old.sha256 === a.sha256);
    // 老备份（4.0 之前）里没有 sha256：退回「同名同大小同类型」判断，
    // 否则同一个文件每次重导都会被当成新文件，库里凭空多出一堆副本。
    const sameSign = !old.sha256 || !a.sha256
      ? old.name === a.name && old.size === a.size && old.mime === a.mime
      : false;
    const same = sameHash || sameSign;
    const hasLocalBlob = currentBlobIds.has(a.id);
    if (same && hasLocalBlob) {
      assetMap.set(a.id, a.id);
      skipped += 1;
      continue;
    }
    // 元数据一致但本地二进制丢了：这次要把备份里的文件重新写回去，
    // 否则「恢复」永远修不好缺文件的问题。
    if (same && !hasLocalBlob) {
      assetMap.set(a.id, a.id);
      blobIds.add(a.id);
      say(`附件「${a.name}」本地文件缺失，已从备份补回。`);
      continue;
    }
    if (replace) {
      assets.push(a);
      assetMap.set(a.id, a.id);
      blobIds.add(a.id);
      updated += 1;
      continue;
    }
    // 二进制不同也只保留本地那份：导入备份不该把库里的原件换成旧副本。
    assetMap.set(a.id, a.id);
    say(`附件「${a.name}」本地已有不同版本，保留本地文件。`);
  }

  for (const raw of incoming.records || []) {
    const r = normalizeRecord(raw);
    r.categoryId = catMap.get(r.categoryId) || r.categoryId;
    r.tagIds = r.tagIds.map(id => tagMap.get(id) || id);
    r.assetIds = r.assetIds.map(id => assetMap.get(id) || id);
    r.coverAssetId = assetMap.get(r.coverAssetId) || r.coverAssetId;
    const old = existingR.get(r.id);
    if (old && replaceAll) {
      records.push(r);
      updated += 1;
      continue;
    }
    if (old) {
      // 只比内容，不比时间戳：同一个备份重导一次不应该因为 updatedAt 不同就多出一条。
      const comparable = x => JSON.stringify({ ...x, updatedAt: null, createdAt: null });
      if (comparable(old) === comparable(r)) {
        skipped += 1;
        continue;
      }
      if (replace) {
        records.push(r);
        updated += 1;
        continue;
      }
      // 合并：同一条记录只留一份。重导一份旧备份不该让库里多出一条孪生记录；
      // 只有包里的版本确实更新，才用它覆盖。
      const localTime = Date.parse(old.updatedAt || old.createdAt || 0) || 0;
      const incomingTime = Date.parse(r.updatedAt || r.createdAt || 0) || 0;
      if (incomingTime > localTime) {
        records.push(r);
        updated += 1;
        say(`「${r.title}」用了包里较新的版本。`);
      } else {
        skipped += 1;
        say(`「${r.title}」本地已有，保留本地版本。`);
      }
      continue;
    }
    records.push(r);
  }

  const validCatIds = new Set([...existingC.keys(), ...cats.map(x => x.id)]);
  const validTagIds = new Set([...existingT.keys(), ...tags.map(x => x.id)]);
  const validAssetIds = new Set([...existingA.keys(), ...assets.map(x => x.id)]);
  for (const c of cats) {
    if (c.parentId && !validCatIds.has(c.parentId)) {
      c.parentId = null;
      say(`分类「${c.name}」的上级不存在，已调整为一级分类。`);
    }
  }
  for (const r of records) {
    if (r.categoryId && !validCatIds.has(r.categoryId)) {
      r.categoryId = null;
      say(`记录「${r.title}」引用了不存在的分类，已设为未分类。`);
    }
    r.tagIds = r.tagIds.filter(id => validTagIds.has(id));
    r.assetIds = r.assetIds.filter(id => validAssetIds.has(id));
    if (r.coverAssetId && !r.assetIds.includes(r.coverAssetId)) r.coverAssetId = r.assetIds[0] || null;
  }

  return {
    categories: cats,
    tags,
    assets,
    records,
    catMap,
    tagMap,
    assetMap,
    blobIds,
    conflicts,
    notes,
    skipped,
    updated,
    mode: normalizeMode(mode),
  };
}

// 只保留真正会被写入的二进制（含缩略图），避免把没引用的文件塞进数据库。
export function pickBlobs(incoming, plan) {
  const outgoing = new Map();
  const wanted = plan.blobIds;
  const byOriginal = new Map();
  for (const [id, blob] of incoming.blobs || []) byOriginal.set(id, blob);
  for (const [original, mapped] of plan.assetMap.entries()) {
    if (!wanted.has(mapped)) continue;
    if (byOriginal.has(original)) outgoing.set(mapped, byOriginal.get(original));
  }
  for (const [id, blob] of incoming.thumbs || []) {
    const mapped = plan.assetMap.get(id) || id;
    if (wanted.has(mapped)) outgoing.set(`thumb:${mapped}`, blob);
  }
  return outgoing;
}
