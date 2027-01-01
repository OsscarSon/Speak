import Dexie, { type Table } from 'dexie';

export interface StoredAudioRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
}

class SpeakAudioDB extends Dexie {
  audios!: Table<StoredAudioRecord, string>;

  constructor() {
    super('SpeakAudioDB');
    this.version(1).stores({
      audios: 'id, createdAt, sizeBytes',
    });
  }
}

const db = new SpeakAudioDB();

export async function saveAudioBlob(
  id: string,
  blob: Blob,
  createdAt: number = Date.now(),
): Promise<void> {
  const mimeType = blob.type || 'audio/webm';
  await db.audios.put({
    id,
    blob,
    mimeType,
    sizeBytes: blob.size,
    createdAt,
  });
}

export async function getAudioBlob(id: string): Promise<Blob | undefined> {
  const record = await db.audios.get(id);
  return record?.blob;
}

export async function deleteAudioBlob(id: string): Promise<void> {
  await db.audios.delete(id);
}

export async function deleteAudioBlobs(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.audios.bulkDelete(ids);
}

export async function clearAllAudioBlobs(): Promise<void> {
  await db.audios.clear();
}

export async function getAudioStorageStats(): Promise<{
  count: number;
  totalBytes: number;
  totalMB: number;
}> {
  const all = await db.audios.toArray();
  const totalBytes = all.reduce((sum, item) => sum + (item.sizeBytes || item.blob.size || 0), 0);
  return {
    count: all.length,
    totalBytes,
    totalMB: totalBytes / (1024 * 1024),
  };
}

/**
 * 7天 / 150MB（可配置）自动清理策略：
 * 同时检查过期时间与总字节上限，按最旧优先删除 Blob，返回被删除的 id 列表供 Store 同步置空 audioBlobId。
 */
export async function enforceAudioRetention(
  maxAudioDays: number,
  maxAudioMB: number,
): Promise<string[]> {
  const now = Date.now();
  const safeDays = Math.max(1, Number.isFinite(maxAudioDays) ? maxAudioDays : 7);
  const safeMB = Math.max(1, Number.isFinite(maxAudioMB) ? maxAudioMB : 150);
  const maxAgeMs = safeDays * 86_400_000;
  const maxBytes = safeMB * 1024 * 1024;

  const records = await db.audios.orderBy('createdAt').toArray();
  const toDelete: string[] = [];
  const kept: StoredAudioRecord[] = [];

  for (const rec of records) {
    if (now - rec.createdAt > maxAgeMs) {
      toDelete.push(rec.id);
    } else {
      kept.push(rec);
    }
  }

  let totalBytes = kept.reduce((sum, r) => sum + (r.sizeBytes || r.blob.size || 0), 0);
  while (kept.length > 0 && totalBytes > maxBytes) {
    const oldest = kept.shift();
    if (!oldest) break;
    toDelete.push(oldest.id);
    totalBytes -= oldest.sizeBytes || oldest.blob.size || 0;
  }

  if (toDelete.length > 0) {
    await db.audios.bulkDelete(toDelete);
  }

  return toDelete;
}
