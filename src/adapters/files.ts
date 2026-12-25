import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

import { base64ToBytes, bytesToBase64 } from '@/domain/base64';
import type { AudioFileStore, FilePicker, SourceFileStore } from '@/domain/ports';

/**
 * 文件能力适配（docs/plan.md 3.1 文件）：iOS Files / Android SAF 导入，沙盒内持久化。
 * 沙盒布局：
 * - documentDirectory/sources/<raw_sha256>.raw 与 .txt（按内容寻址，不可变）
 * - documentDirectory/audio/<text_hash>.mp3（生成与试听共用 → 试听转正零成本）
 * SDK 58 起 expo-file-system 的旧 API 移至 expo-file-system/legacy，content:// 读取走旧 API。
 */

const SOURCES_DIR = 'sources';
const AUDIO_DIR = 'audio';
const COVERS_DIR = 'covers';
const COVER_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif'] as const;

/** 解码文本缓存：键为内容哈希、值不可变；生成/播放/阅读/助手 6 个场景共用（M-4） */
const decodedTextCache = new Map<string, string>();

/** 系统文件选择器实现：只接受文本类文件；用户取消返回 null */
export const documentPickerFilePicker: FilePicker = {
  async pickTextFile() {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['text/plain', 'application/octet-stream', 'application/epub+zip'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || result.assets.length === 0) return null;
    const asset = result.assets[0];
    const base64 = await FileSystem.readAsStringAsync(asset.uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return { name: asset.name ?? 'import.txt', bytes: base64ToBytes(base64) };
  },
};

function directoryUri(name: string): string {
  return `${FileSystem.documentDirectory ?? ''}${name}/`;
}

/** makeDirectoryAsync(intermediates) 对已存在目录幂等，无需预检存在性（TOCTOU） */
async function ensureDir(dir: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return dir;
}

/** 先写临时文件再原子改名，避免半写文件占据正式路径 */
async function writeFileAtomically(targetPath: string, data: string, encoding: FileSystem.EncodingType): Promise<void> {
  const temp = `${targetPath}.tmp`;
  await FileSystem.writeAsStringAsync(temp, data, { encoding });
  await FileSystem.moveAsync({ from: temp, to: targetPath });
}

function sourcesDirectoryUri(): string {
  return directoryUri(SOURCES_DIR);
}

/** 沙盒按内容寻址存储实现：写后不可变；同哈希重复导入直接复用 */
/** 书籍封面（v0.14.0）：写持久文档目录，路径存 settings `cover:<projectId>` */
export const coverFileStore = {
  async write(projectId: string, bytes: Uint8Array, mime: string): Promise<string> {
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg';
    // 文档目录在原生端稳定存在；Web 预览没有沙盒文件系统，返回空串让书架用占位封面
    if (!FileSystem.documentDirectory) return '';
    const dir = await ensureDir(directoryUri(COVERS_DIR));
    const fileUri = `${dir}${projectId}.${ext}`;
    // 同书换封面时清掉其他扩展名的旧文件，避免换格式后留下孤儿文件
    for (const other of COVER_EXTENSIONS) {
      if (other === ext) continue;
      const stale = `${dir}${projectId}.${other}`;
      const info = await FileSystem.getInfoAsync(stale);
      if (info.exists) await FileSystem.deleteAsync(stale, { idempotent: true });
    }
    // 分块 base64：一次性展开整张封面字节会撞引擎参数上限（~64KB）且极慢（issue #30）
    let binary = '';
    const CHUNK = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
    }
    const base64 = btoa(binary);
    await FileSystem.writeAsStringAsync(fileUri, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return fileUri;
  },

  /**
   * 升级兼容（B3）：旧版本把封面写在 cacheDirectory，系统清缓存后文件会消失。
   * 首次读取时把旧文件搬进 documentDirectory/covers/；文件已不存在则返回 null 让书架回退占位封面。
   */
  async ensureDurable(projectId: string, storedPath: string | null): Promise<string | null> {
    if (!storedPath) return null;
    const documentRoot = FileSystem.documentDirectory ?? '';
    // 无文档目录（Web）时没有迁移目标，保持原路径
    if (!documentRoot) return storedPath;
    if (storedPath.startsWith(documentRoot)) {
      // 已迁移但文件被外部清理：返回 null，让书架回退占位封面
      const current = await FileSystem.getInfoAsync(storedPath);
      return current.exists ? storedPath : null;
    }
    const legacy = await FileSystem.getInfoAsync(storedPath);
    if (!legacy.exists) return null;
    const match = storedPath.match(/\.(png|webp|gif|jpe?g)$/i);
    const ext = (match?.[1] ?? 'jpg').toLowerCase();
    const target = `${await ensureDir(directoryUri(COVERS_DIR))}${projectId}.${ext}`;
    const existing = await FileSystem.getInfoAsync(target);
    if (!existing.exists) {
      await FileSystem.moveAsync({ from: storedPath, to: target });
    } else {
      await FileSystem.deleteAsync(storedPath, { idempotent: true });
    }
    return target;
  },

  /** 删书时清理封面文件（含可能残留的旧缓存路径） */
  async remove(projectId: string): Promise<void> {
    const durableDir = `${FileSystem.documentDirectory ?? ''}${COVERS_DIR}/`;
    const cacheDir = FileSystem.cacheDirectory ?? '';
    const targets = [
      ...(FileSystem.documentDirectory ? COVER_EXTENSIONS.map((ext) => `${durableDir}${projectId}.${ext}`) : []),
      ...(cacheDir ? COVER_EXTENSIONS.map((ext) => `${cacheDir}cover-${projectId}.${ext}`) : []),
    ];
    for (const target of targets) {
      const info = await FileSystem.getInfoAsync(target);
      if (info.exists) await FileSystem.deleteAsync(target, { idempotent: true });
    }
  },
};

/** 文本文件写缓存目录并调起系统分享（v0.10.0 备份 / v0.12.0 笔记导出共用） */
export const shareTextFile = async (name: string, content: string, mimeType = 'application/json'): Promise<void> => {
  const fileUri = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.writeAsStringAsync(fileUri, content, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  const Sharing = await import('expo-sharing');
  await Sharing.shareAsync(fileUri, { mimeType });
};

/** 备份文件选取：复用文档选择器，读 UTF-8 字节（v0.10.0，容器注入 backup.pickBackupFile） */
export const documentPickerBackupFile = async (): Promise<{ name: string; bytes: Uint8Array } | null> => {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', 'application/octet-stream'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  const base64 = await FileSystem.readAsStringAsync(asset.uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { name: asset.name ?? 'talecast-backup.json', bytes };
};

export const sandboxSourceFileStore: SourceFileStore = {
  async writeRawBytes(sha256, bytes) {
    const dir = await ensureDir(directoryUri(SOURCES_DIR));
    const target = `${dir}${sha256}.raw`;
    const info = await FileSystem.getInfoAsync(target);
    if (!info.exists) {
      await writeFileAtomically(target, bytesToBase64(bytes), FileSystem.EncodingType.Base64);
    }
  },

  async writeDecodedText(sha256, text) {
    const dir = await ensureDir(directoryUri(SOURCES_DIR));
    const target = `${dir}${sha256}.txt`;
    const info = await FileSystem.getInfoAsync(target);
    if (!info.exists) {
      await FileSystem.writeAsStringAsync(target, text, {
        encoding: FileSystem.EncodingType.UTF8,
      });
    }
  },

  async readDecodedText(sha256) {
    const cached = decodedTextCache.get(sha256);
    if (cached !== undefined) return cached;
    const target = `${sourcesDirectoryUri()}${sha256}.txt`;
    const text = await FileSystem.readAsStringAsync(target, { encoding: FileSystem.EncodingType.UTF8 });
    // 键是内容哈希（写后不可变），缓存无失效问题；仅保留最近 2 份防内存膨胀
    decodedTextCache.set(sha256, text);
    if (decodedTextCache.size > 2) {
      const oldest = decodedTextCache.keys().next().value;
      if (oldest !== undefined) decodedTextCache.delete(oldest);
    }
    return text;
  },
};

function audioDirectoryUri(): string {
  return directoryUri(AUDIO_DIR);
}

/** 生成与试听共用的音频存储：同一 text_hash 只有一份文件（重试零请求、试听直接转正） */
export const sandboxAudioFileStore: AudioFileStore = {
  pathFor(textHash) {
    return `${audioDirectoryUri()}${textHash}.mp3`;
  },

  async exists(textHash) {
    const info = await FileSystem.getInfoAsync(this.pathFor(textHash));
    return info.exists;
  },

  async write(textHash, bytes) {
    const dir = await ensureDir(directoryUri(AUDIO_DIR));
    const target = `${dir}${textHash}.mp3`;
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists) return target;
    await writeFileAtomically(target, bytesToBase64(bytes), FileSystem.EncodingType.Base64);
    return target;
  },

  async writeText(path: string, content: string): Promise<void> {
    await FileSystem.writeAsStringAsync(`${path}.words.json`, content, {
      encoding: FileSystem.EncodingType.UTF8,
    });
  },

  async readText(path: string): Promise<string> {
    return FileSystem.readAsStringAsync(`${path}.words.json`, {
      encoding: FileSystem.EncodingType.UTF8,
    });
  },

  /**
   * 孤儿音频回收（B2 资源 GC）：audio/ 按内容寻址共享，删书后不再被任何任务段引用的
   * <hash>.mp3 与 <hash>.mp3.words.json 一并清理；目录不存在或 Web 无沙盒时静默跳过。
   */
  async pruneUnreferenced(referencedHashes: ReadonlySet<string>): Promise<number> {
    if (!FileSystem.documentDirectory) return 0;
    const dir = audioDirectoryUri();
    let entries: string[];
    try {
      entries = await FileSystem.readDirectoryAsync(dir);
    } catch {
      return 0;
    }
    let removed = 0;
    const WORD_SUFFIX = '.mp3.words.json';
    for (const entry of entries) {
      const hash = entry.endsWith(WORD_SUFFIX)
        ? entry.slice(0, -WORD_SUFFIX.length)
        : entry.endsWith('.mp3')
          ? entry.slice(0, -4)
          : null;
      if (!hash || referencedHashes.has(hash)) continue;
      await FileSystem.deleteAsync(`${dir}${entry}`, { idempotent: true });
      removed += 1;
    }
    return removed;
  },
};
