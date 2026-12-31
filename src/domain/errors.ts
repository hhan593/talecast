/**
 * 错误文案表（issue #82）：err() 的文案键 → 双语文案。
 * 键由各服务以 errError('<key>') 引用；i18n 覆盖测试（errors.test.ts）
 * 保证每个键 zh/en 齐备且唯一。模板条目以函数承载参数插值。
 */
import { getLocale } from '@/i18n';

import type { CommandErrorCode } from './result';

type ErrorText = string | ((params: Record<string, string>) => string);

export interface ErrorEntry {
  code: CommandErrorCode;
  zh: ErrorText;
  en: ErrorText;
}

export const ERRORS = {
  // ---- 导入 / 来源（import.ts / source-url.ts）----
  urlInvalid: { code: 'invalid', zh: 'URL 格式不正确', en: 'Invalid URL format' },
  downloadEmpty: { code: 'invalid', zh: '下载内容为空', en: 'Downloaded content is empty' },
  urlFileTooLarge: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `文件超出 16MB 上限（${p.size}MB）`,
    en: (p: Record<string, string>) => `File exceeds the 16MB limit (${p.size}MB)`,
  },
  downloadFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `下载失败：${p.reason}`,
    en: (p: Record<string, string>) => `Download failed: ${p.reason}`,
  },
  emptyFile: { code: 'invalid', zh: '文件内容为空', en: 'File content is empty' },
  mobiParseFailed: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `MOBI 解析失败：${p.reason}`,
    en: (p: Record<string, string>) => `MOBI parse failed: ${p.reason}`,
  },
  epubParseFailed: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `EPUB 解析失败：${p.reason}`,
    en: (p: Record<string, string>) => `EPUB parse failed: ${p.reason}`,
  },
  importWriteFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `导入写入失败：${p.reason}`,
    en: (p: Record<string, string>) => `Import write failed: ${p.reason}`,
  },
  // ---- MOBI/AZW3 解析细节（domain/mobi 抛 CommandFailure）----
  mobiNotPalmDb: { code: 'invalid', zh: '文件过小，不是 PalmDB 格式', en: 'File is too small to be a PalmDB' },
  mobiRecordCountBad: { code: 'invalid', zh: 'PalmDB 记录数异常', en: 'PalmDB record count is abnormal' },
  mobiRecordTableCorrupt: { code: 'invalid', zh: 'PalmDB 记录表损坏', en: 'PalmDB record table is corrupt' },
  mobiRecordBoundsBad: { code: 'invalid', zh: 'PalmDB 记录边界异常', en: 'PalmDB record bounds are abnormal' },
  palmdocHeaderCorrupt: { code: 'invalid', zh: 'PalmDOC 头损坏', en: 'PalmDOC header is corrupt' },
  mobiEncrypted: {
    code: 'invalid',
    zh: '该 MOBI 文件已加密，暂不支持',
    en: 'This MOBI file is encrypted — not supported yet',
  },
  mobiTextLengthBad: {
    code: 'invalid',
    zh: 'MOBI 声明的正文长度异常（疑似损坏文件），已中止解析',
    en: 'MOBI declares an abnormal text length (file likely corrupt) — parsing aborted',
  },
  mobiHuffUnsupported: {
    code: 'invalid',
    zh: '该 MOBI 使用 HUFF/CDIC 压缩，暂不支持',
    en: 'This MOBI uses HUFF/CDIC compression — not supported yet',
  },
  mobiNoText: {
    code: 'invalid',
    zh: 'MOBI 内没有可提取的文本内容',
    en: 'No extractable text inside this MOBI',
  },
  // ---- EPUB 解析细节（domain/epub 与 adapters/epub 抛 CommandFailure）----
  epubMissingOpf: { code: 'invalid', zh: 'container.xml 缺少 OPF 路径', en: 'container.xml has no OPF path' },
  epubOpfInvalid: {
    code: 'invalid',
    zh: 'OPF 解析失败：缺少标题或 spine',
    en: 'OPF parse failed: missing title or spine',
  },
  epubEntryTooLarge: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `EPUB 单文件解压体积异常（${p.path}），已中止导入`,
    en: (p: Record<string, string>) => `EPUB entry decompresses to an abnormal size (${p.path}) — import aborted`,
  },
  epubTotalTooLarge: {
    code: 'invalid',
    zh: 'EPUB 总解压体积超出上限，疑似异常文件，已中止导入',
    en: 'EPUB total decompressed size exceeds the cap — file looks abnormal, import aborted',
  },
  epubNoText: {
    code: 'invalid',
    zh: 'EPUB 内没有可提取的文本内容',
    en: 'No extractable text inside this EPUB',
  },
  epubEntriesTooMany: {
    code: 'invalid',
    zh: 'EPUB 条目数超出上限，疑似异常文件',
    en: 'EPUB has more entries than the cap allows — file looks abnormal',
  },
  epubArchiveTooLarge: {
    code: 'invalid',
    zh: 'EPUB 总解压体积超出上限，疑似异常文件',
    en: 'EPUB total decompressed size exceeds the cap — file looks abnormal',
  },
  epubEntryMissing: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `EPUB 内缺少文件：${p.path}`,
    en: (p: Record<string, string>) => `File missing inside the EPUB: ${p.path}`,
  },
  fileTooLarge: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `文件超出首版 16MB 上限（当前 ${p.size}MB），请拆分后导入`,
    en: (p: Record<string, string>) => `File exceeds the 16MB import limit (${p.size}MB). Split it first`,
  },
  alreadyImported: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `本书已导入《${p.name}》。一本书只支持一份文本来源`,
    en: (p: Record<string, string>) => `This book already has "${p.name}" imported. One book supports a single text source`,
  },
  epubDisabled: { code: 'invalid', zh: 'EPUB 支持未启用', en: 'EPUB support is not enabled' },
  // ---- 分章 / 章节编辑 / 项目（split-review / projects / chapter-edits）----
  noText: { code: 'invalid', zh: '还没有导入文本，先导入 TXT', en: 'No text imported yet — import a TXT first' },
  bookMissing: { code: 'not_found', zh: '书籍不存在', en: 'Book not found' },
  proposalMissing: { code: 'not_found', zh: '候选不存在', en: 'Proposal not found' },
  proposalCorrupt: {
    code: 'storage',
    zh: '分章候选数据已损坏，请重新分章',
    en: 'Proposal data is corrupted — please re-split',
  },
  proposalNotPending: {
    code: 'conflict',
    zh: '该候选已被采用或撤销',
    en: 'This proposal was already applied or withdrawn',
  },
  proposalNotAdopted: {
    code: 'conflict',
    zh: '只有已采用的候选才能撤销',
    en: 'Only an applied proposal can be reverted',
  },
  revisionConflict: {
    code: 'conflict',
    zh: '书籍已被其他操作修改，请刷新后重试',
    en: 'The book was modified by another action — refresh and retry',
  },
  titleLength: {
    code: 'invalid',
    zh: '标题需为 1-60 个字符',
    en: 'Title must be 1-60 characters',
  },
  tagsUnsupported: {
    code: 'invalid',
    zh: '当前存储不支持标签',
    en: 'Tags are not supported by the current storage',
  },
  editLastChapterFixed: {
    code: 'invalid',
    zh: '末章收尾固定，不能调整边界',
    en: 'The last chapter closes the book — its boundary cannot be moved',
  },
  editBoundaryOutOfRange: {
    code: 'invalid',
    zh: '边界必须落在本章与下一章之间',
    en: 'The boundary must fall between this chapter and the next',
  },
  editSplitOutOfRange: {
    code: 'invalid',
    zh: '切分点必须落在章节内部',
    en: 'The split point must fall inside this chapter',
  },
  editLastChapterRemaining: {
    code: 'invalid',
    zh: '至少保留一个章节；如需整本重分请使用重新分章',
    en: 'At least one chapter must remain — use re-split to rebuild the whole book',
  },
  chapterEditFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `章节编辑失败：${p.reason}`,
    en: (p: Record<string, string>) => `Chapter edit failed: ${p.reason}`,
  },
  projectCreateFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `创建书籍失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not create the book: ${p.reason}`,
  },
  projectTagsFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `标签更新失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not update tags: ${p.reason}`,
  },
  projectDeleteFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `删除书籍失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not delete the book: ${p.reason}`,
  },
  // ---- URL 导入 SSRF 守卫（url-guard → source-url）----
  urlHostMissing: { code: 'invalid', zh: '缺少主机名', en: 'Host is missing' },
  urlProtocolUnsupported: {
    code: 'invalid',
    zh: '仅支持 http/https 链接',
    en: 'Only http/https links are supported',
  },
  urlCredentialsUnsupported: {
    code: 'invalid',
    zh: '不支持带用户名密码的链接',
    en: 'Links with embedded credentials are not supported',
  },
  urlLoopbackBlocked: { code: 'invalid', zh: '不允许访问本机地址', en: 'Localhost addresses are not allowed' },
  urlPrivateDomainBlocked: { code: 'invalid', zh: '不允许访问内网域名', en: 'Internal domains are not allowed' },
  urlPrivateAddressBlocked: {
    code: 'invalid',
    zh: '不允许访问私网/保留地址',
    en: 'Private/reserved addresses are not allowed',
  },
  urlNumericAddressUnsupported: {
    code: 'invalid',
    zh: '不允许访问数字形式的地址',
    en: 'Numeric-only host addresses are not allowed',
  },
  urlHexAddressUnsupported: {
    code: 'invalid',
    zh: '不允许访问十六进制形式的地址',
    en: 'Hex-form host addresses are not allowed',
  },
  urlShortAddressUnsupported: {
    code: 'invalid',
    zh: '不允许访问缩写形式的地址',
    en: 'Abbreviated host addresses are not allowed',
  },
  urlDnsPrivateBlocked: {
    code: 'invalid',
    zh: '域名解析到私网地址，已拦截',
    en: 'Host resolved to a private address — blocked',
  },
  // ---- 标注 / 搜索 / 阅读（annotations / search / reading）----
  chapterMissing: { code: 'not_found', zh: '章节不存在', en: 'Chapter not found' },
  annotationSpanInteger: {
    code: 'invalid',
    zh: '划线区间必须是整数偏移',
    en: 'Underline offsets must be integers',
  },
  annotationSpanInvalid: {
    code: 'invalid',
    zh: '划线区间无效（需 start < end）',
    en: 'Invalid underline range (start must be < end)',
  },
  annotationSpanTooLong: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `划线最长 ${p.max} 字，请分段划线`,
    en: (p: Record<string, string>) => `An underline can span at most ${p.max} characters — split it`,
  },
  annotationSpanOutOfRange: {
    code: 'invalid',
    zh: '划线超出章节范围',
    en: 'The underline extends past the chapter',
  },
  annotationNoteTooLong: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `笔记最长 ${p.max} 字`,
    en: (p: Record<string, string>) => `A note can hold at most ${p.max} characters`,
  },
  noSource: { code: 'invalid', zh: '书籍还没有导入来源', en: 'No text source imported for this book' },
  queryEmpty: { code: 'invalid', zh: '搜索词不能为空', en: 'Search query is empty' },
  annotationRemoveFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `删除标注失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not delete the annotation: ${p.reason}`,
  },
  bookmarkRemoveFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `删除书签失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not delete the bookmark: ${p.reason}`,
  },
  searchFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `搜索失败：${p.reason}`,
    en: (p: Record<string, string>) => `Search failed: ${p.reason}`,
  },
  // ---- 角色 / 绑定（characters / bindings）----
  noChapters: { code: 'invalid', zh: '还没有章节', en: 'No chapters yet' },
  characterMissing: { code: 'not_found', zh: '角色不存在', en: 'Character not found' },
  characterNameLength: {
    code: 'invalid',
    zh: '角色名需为 1-30 个字符',
    en: 'Character name must be 1-30 characters',
  },
  characterProtected: {
    code: 'busy',
    zh: '已确认角色受人工保护；请先在书籍内解除引用后再删除（P2 提供删除入口前，可直接改名）',
    en: 'Confirmed characters are protected; unbind it in the book first (rename it for now until a delete entry ships)',
  },
  characterTargetMissing: {
    code: 'invalid',
    zh: '角色绑定缺少目标角色',
    en: 'Character binding requires a target character',
  },
  characterUnconfirmed: {
    code: 'invalid',
    zh: '只有人工确认过的角色才能绑定音色',
    en: 'Only manually confirmed characters can bind a voice',
  },
  voiceBindingMissing: {
    code: 'busy',
    zh: '本章尚未绑定音色，请先在角色中心绑定',
    en: 'No voice is bound for this chapter — bind one in the character hub first',
  },
  voiceBindingParamsMissing: {
    code: 'invalid',
    zh: '请先绑定音色，再调节参数',
    en: 'Bind a voice before tuning its parameters',
  },
  voiceListFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `音色列表获取失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not fetch the voice list: ${p.reason}`,
  },
  bindingWriteFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `绑定写入失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not save the voice binding: ${p.reason}`,
  },
  characterParseFailed: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `角色抽取结果解析失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not parse the character extraction result: ${p.reason}`,
  },
  characterJsonUnparsable: {
    code: 'invalid',
    zh: '模型未返回可解析的 JSON',
    en: 'Model did not return parsable JSON',
  },
  llmHttpFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `文本模型请求失败：HTTP ${p.status}`,
    en: (p: Record<string, string>) => `Text model request failed: HTTP ${p.status}`,
  },
  llmNoStream: {
    code: 'network',
    zh: '文本模型响应缺少可读流',
    en: 'Text model response has no readable stream',
  },
  llmEmptyResponse: {
    code: 'network',
    zh: '文本模型没有返回内容',
    en: 'Text model returned no content',
  },
  // ---- 助手 / 导出（assistant / export）----
  scopeInvalid: {
    code: 'invalid',
    zh: '助手上下文范围无效：章节不存在或选区越界',
    en: 'Invalid assistant scope: chapter missing or selection out of bounds',
  },
  messageEmpty: { code: 'invalid', zh: '消息不能为空', en: 'Message is empty' },
  noDoneAudio: {
    code: 'invalid',
    zh: '本章还没有已完成的生成音频，请先点"生成本章"',
    en: 'No finished audio for this chapter yet — tap "Generate chapter" first',
  },
  llmNotConfigured: {
    code: 'invalid',
    zh: '未配置文本模型：请到 设置 → 服务连接 填写端点、模型与密钥',
    en: 'Text model not configured — fill in endpoint, model and key under Settings → Service',
  },
  llmFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `文本模型调用失败：${p.reason}`,
    en: (p: Record<string, string>) => `Text model call failed: ${p.reason}`,
  },
  exportFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `导出失败：${p.reason}`,
    en: (p: Record<string, string>) => `Export failed: ${p.reason}`,
  },
  shareFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `分享失败：${p.reason}`,
    en: (p: Record<string, string>) => `Share failed: ${p.reason}`,
  },
  // ---- 生成（generation）----
  chapterOrSourceMissing: {
    code: 'not_found',
    zh: '章节或来源不存在',
    en: 'Chapter or source not found',
  },
  chapterTooLarge: {
    code: 'invalid',
    zh: (p: Record<string, string>) => `本章 ${p.size} 字超出首版单章 3 万字上限，请拆章后生成`,
    en: (p: Record<string, string>) => `This chapter has ${p.size} chars, over the 30k per-chapter limit. Split it first`,
  },
  jobMissing: { code: 'not_found', zh: '任务不存在', en: 'Job not found' },
  jobRunning: { code: 'busy', zh: '任务仍在进行中，稍候刷新进度', en: 'Job is still running — refresh later' },
  staleGeneration: {
    code: 'invalid',
    zh: '音色或生成参数已变更，请重新生成',
    en: 'Voice or generation settings changed — regenerate this chapter',
  },
  voiceSwitchedCancelled: {
    code: 'invalid',
    zh: '音色已切换，任务已取消',
    en: 'Voice changed — the old generation job was cancelled',
  },
  jobFinished: { code: 'busy', zh: '任务已结束，无需取消', en: 'Job already finished — nothing to cancel' },
  chapterEmpty: { code: 'invalid', zh: '本章内容为空', en: 'Chapter content is empty' },
  jobCancelledPartial: {
    code: 'busy',
    zh: (p: Record<string, string>) =>
      `已取消：完成 ${p.progress}/${p.total} 段，已完成段保留，可重试续跑`,
    en: (p: Record<string, string>) =>
      `Cancelled: ${p.progress}/${p.total} segments finished and kept — retry to continue`,
  },
  segmentFailedPartial: {
    code: 'network',
    zh: (p: Record<string, string>) =>
      `第 ${p.ordinal} 段合成失败：${p.reason}（已完成 ${p.progress}/${p.total} 段已保留，重试只补缺失段）`,
    en: (p: Record<string, string>) =>
      `Segment ${p.ordinal} failed: ${p.reason} (${p.progress}/${p.total} segments kept — retry fills the rest)`,
  },
  previewFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `试听合成失败：${p.reason}`,
    en: (p: Record<string, string>) => `Preview synthesis failed: ${p.reason}`,
  },
  // ---- 备份（backup）----
  shareUnsupported: { code: 'invalid', zh: '当前环境不支持分享', en: 'Sharing is not supported here' },
  invalidJson: { code: 'invalid', zh: '备份文件不是有效的 JSON', en: 'Backup file is not valid JSON' },
  invalidFormat: { code: 'invalid', zh: '备份文件格式不正确', en: 'Backup file format is incorrect' },
  versionUnsupported: {
    code: 'invalid',
    zh: '备份版本不受支持，请升级应用后再导入',
    en: 'Backup version not supported — upgrade the app first',
  },
  missingSettings: { code: 'invalid', zh: '备份缺少设置项', en: 'Backup is missing settings' },
  importBackupFailed: {
    code: 'storage',
    zh: (p: Record<string, string>) => `备份恢复失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not restore the backup: ${p.reason}`,
  },
  importUnsupported: { code: 'invalid', zh: '当前环境不支持导入', en: 'Import is not supported here' },
  // ---- 播放（playback）----
  noAudioSegments: { code: 'invalid', zh: '本章没有可用音频段', en: 'No usable audio segments for this chapter' },
  noQueue: { code: 'invalid', zh: '当前没有播放队列', en: 'No playback queue' },
  queueInterrupted: {
    code: 'invalid',
    zh: '播放队列已更换，请重新开始播放',
    en: 'The playback queue changed — please start playback again',
  },
  seekNotReady: {
    code: 'invalid',
    zh: '目标位置音频尚未就绪，请稍后再试',
    en: 'Audio at that position is not ready yet — please retry',
  },
  sleepRange: { code: 'invalid', zh: '定时时长需为 1-240 分钟', en: 'Sleep timer must be 1-240 minutes' },
  rateRange: { code: 'invalid', zh: '倍速超出支持范围', en: 'Rate is out of the supported range' },
  audioWaitFailed: {
    code: 'network',
    zh: '等待音频生成超时或生成失败，请重试',
    en: 'Timed out waiting for audio generation — please retry',
  },
  autoNextFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `自动连播下一章失败：${p.reason}`,
    en: (p: Record<string, string>) => `Could not auto-play the next chapter: ${p.reason}`,
  },
  playbackFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `播放失败：${p.reason}`,
    en: (p: Record<string, string>) => `Playback failed: ${p.reason}`,
  },
  rateSetFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `倍速设置失败：${p.reason}`,
    en: (p: Record<string, string>) => `Rate change failed: ${p.reason}`,
  },
  pauseFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `暂停失败：${p.reason}`,
    en: (p: Record<string, string>) => `Pause failed: ${p.reason}`,
  },
  resumeFailed: {
    code: 'network',
    zh: (p: Record<string, string>) => `继续播放失败：${p.reason}`,
    en: (p: Record<string, string>) => `Resume failed: ${p.reason}`,
  },
  // ---- 更新（update）----
  inAppUnsupported: {
    code: 'invalid',
    zh: '当前版本不支持站内安装，请到 Release 页手动下载',
    en: 'In-app install is not supported in this version — download from the Release page',
  },
  missingApkAsset: {
    code: 'not_found',
    zh: '该 Release 缺少 Android APK 产物，请到 Release 页下载',
    en: 'This release has no Android APK asset — download from the Release page',
  },
  apkDownloadFailed: {
    code: 'network',
    zh: 'APK 下载失败，请检查网络后重试',
    en: 'APK download failed — check your network and retry',
  },
  checksumDownloadFailed: {
    code: 'network',
    zh: '校验和文件下载失败，请稍后重试',
    en: 'Checksum file download failed — retry later',
  },
  apkChecksumMismatch: {
    code: 'storage',
    zh: 'APK 校验失败，文件可能损坏，已放弃安装',
    en: 'APK checksum mismatch — file may be corrupted, install aborted',
  },
  installerLaunchFailed: {
    code: 'storage',
    zh: '无法拉起安装器，请到 Release 页手动下载',
    en: 'Could not launch the installer — download from the Release page',
  },
  // ---- 归属（dialogue-attribution）----
  attributionDisabled: { code: 'invalid', zh: 'LLM 归属未开启', en: 'LLM attribution is disabled' },
  attributionUnparsable: {
    code: 'invalid',
    zh: 'LLM 归属输出无法解析',
    en: 'LLM attribution output is unparsable',
  },
} as const;

export type ErrorKey = keyof typeof ERRORS;

/** 按**当前界面语言**解析错误文案；创建即显示，误差可忽略（issue #82 取舍） */
export function errorText(key: keyof typeof ERRORS, params?: Record<string, string>): string {
  const entry = ERRORS[key];
  const template = getLocale() === 'en' ? entry.en : entry.zh;
  return typeof template === 'function' ? template(params ?? {}) : template;
}

/**
 * 跨层错误载体：domain/services 抛出或返回时只带「键 + 参数」，
 * 由上层服务用 errError/errorText 落地文案——避免中文散落各处（B7）。
 */
export class CommandFailure extends Error {
  constructor(
    readonly key: keyof typeof ERRORS,
    readonly params?: Record<string, string>,
  ) {
    super(errorText(key, params));
    this.name = 'CommandFailure';
  }
}
