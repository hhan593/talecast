# 听书链路与项目弱点评估（2026-12-08）

- 评估对象：TaleCast v0.22.1（`main` @ `d6d77a2`）
- 范围：`src/` 全部分层 + `app/` 路由与阅读器组件；重点看「导入 → 分章 → 生成 → 播放 → 导出」中的**收听链**
- 方式：静态通读 + 关键调用点交叉核对（未运行 App；结论均可由代码位置复核）
- 结论：**制作链（不可变来源 / 冻结输入 / 内容寻址 / 幂等回执）是可靠的；收听链缺少"可恢复的收听会话"这一等公民模型，且接线层缺少测试，已有多处功能静默损坏或状态丢失。**

## 状态标记

| 标记 | 含义 |
| --- | --- |
| 🔴 | 用户可直接感知的错误结果（功能不可用 / 数据错 / 状态丢失） |
| 🟠 | 逻辑不完整或体验断层，不报错但行为不符合预期 |
| 🟡 | 长期风险（资源、性能、可维护性） |
| ✅ | 值得保留的既有设计，不建议在改上述问题时破坏 |

---

## 一、听书链路的缺陷（按严重度）

### 🔴 A1 章节 MP3 导出三层叠加故障

| # | 问题 | 位置 |
| --- | --- | --- |
| 1 | UI 把 `jobId` 当作 `chapterId` 传入；`GenerationProgress` 里本来就有 `chapterId` 字段 | `app/project/[id]/index.tsx:915`；`src/hooks/use-generation.ts:97-103`；`src/services/generation.ts:67-76` |
| 2 | 导出路径拼接重复目录：`cacheDirUri` 已是 `documentDirectory + 'exports/'`，服务再拼 `exports/`，实际写到 `exports/exports/`，且该目录从未 `mkdir` | `src/services/export.ts:41`；`src/adapters/audio-export.ts:12` |
| 3 | 选任务只看"最近一个 done 任务"，不比对当前 `inputHash`：换音色后新音色未生成完时导出，会静默导出旧音色音频 | `src/services/export.ts:22-30`（`find` 在 24） |

后果：导出入口在真机上必然返回 `noDoneAudio`（错误文案还是"本章没有已完成音频"），修好参数后仍会撞目录缺失；即使目录存在，导出的音色也可能与当前绑定不一致，且没有任何提示。

**修法**：`exportChapter(progress.chapterId)`；`doneSegmentPaths` 增加 `currentInputHash` 过滤（可复用 `generationService.resolveChapterInputHash`）；输出路径改为 `cacheDirUri + '<projectId>-<chapterId>.mp3'` 并在适配器内 `ensureDir`。

### 🔴 A2 收听位置落库但从不恢复

- `src/services/playback.ts:191-207`：`persistPosition` 每 1.5 秒写 `audioSegmentOrdinal` / `audioOffsetMs`。
- `src/services/reading.ts:33-44`：`restorePosition` 只返回 `{ chapterId, charOffset }`。
- 全仓除 SQLite 仓储与 fake 外**没有任何消费者读取这两个字段**（`grep audioSegmentOrdinal` 仅剩写入侧与测试桩）。

后果：App 重启 / 从书架重新进入后，点听书永远从本章第 1 段开始；"听书断点续听"在产品上不存在。这是收听链最核心的缺口，不是 UI 层能补的。

**修法**：`ReadingPosition` 扩展为 `{ chapterId, charOffset?, audioSegmentOrdinal?, audioOffsetMs? }`；进入工程时若存在音频位置，在听书面板/悬浮球上提供"继续收听"（以该段 + 偏移起播）；恢复前用 `resolveChapterInputHash` 校验音频仍对应当前音色，不匹配则回落到章首并提示。

### 🔴 A3 拖动段进度条后倍速丢失

`loadAndPlay` 在 `load` 之后补了 `setRate`（`src/services/playback.ts:174-176`），但 `seekToSegment` 在 `load` 之后直接 `play`（`src/services/playback.ts:426-449`，`load` 在 440 行），`playStandalone` 也一样（`src/services/playback.ts:454-476`）。

后果：UI 上倍速仍显示 1.5×，实际播放已回到 1.0×；用户只能再点一次倍速按钮"碰"回来。这是"状态显示与实际不一致"的典型缺陷。

**修法**：抽 `applyPlayerSettings()`（rate/volume），`loadAndPlay` / `seekToSegment` / `playStandalone` 共用唯一出口；`setRate` 也走同一处。

### ✅ A4 "边生成边播"静默卡死 30 秒（已修）

- `playChapter` 允许把尚未生成的段放进队列（`allowRunningJob: true`，`src/services/playback.ts:337-355`）。
- `ensureItemFilePath` 最多等 30 秒（`waitForSegmentReady` 默认超时，`src/services/generation.ts:453`），等不到只把状态置为 `idle`（`src/services/playback.ts:142-148`, `157-160`）。
- 但 `playChapter` 仍然返回 `ok`，UI 的 `playWithAlert` 只在 `!ok` 时提示（`app/project/[id]/index.tsx:358-368`）。

后果：点了播放，没声音，也没有任何解释；失败任务留下的 `filePath: null` 段会一直挂在队列里，后续 seek 会继续等 30 秒。

**修法**：新增显式 `waiting` 状态（UI 显示"正在合成第 N 段…"）；等待超时转为 `error` 并返回失败；`buildQueue` 过滤 `status === 'failed'` 的段。

**已修**：三条修法全部落地，并补上"段尾不干等"这一层。

- 显式等待态：`PlaybackState.status` 增加 `'waiting'`，并新增 `pendingSegmentIndex`（等待中的段下标）。听书面板在等待时显示 `reader.waitingSegment`（"正在合成第 {index}/{total} 段…"，zh/en 齐备），听书悬浮球同样切到等待图标；等待结束/失败/暂停/停止、以及换音色后队列作废（`handleBindingsChanged` 早退分支）都会清空 `pendingSegmentIndex`，不会在空队列上卡成永久"正在合成第 N 段"。
- 段尾预取（本轮补齐的核心）：起播某段时就为下一段订阅"段就绪"事件（`startPrefetch`，窗口 `PREFETCH_TIMEOUT_MS = 30s`）。段尾 `onPlaybackEnd → loadAndPlay(next)` 直接复用这次等待，正常情况下下一段已在后台等好；复用等待再收一个 `SEEK_WAIT_MS = 10s` 的上限（`waitWithLimit`），随后只做一次即时复查就落回 `audioWaitFailed`——段尾的无声等待上限由旧行为的 30 秒降为 10 秒，且大多数情况下为 0。
- 错误化而非静默：`waitForSegmentReady` 返回 `null` 时 `playChapter` 返回 `errError('audioWaitFailed')`（`'network'` 码），状态回落 `idle` 且 `state.error` 经页面 toast 透出；`buildQueue` 过滤 `status === 'failed'` 与 `filePath === null` 的段，失败段不会再挂在队列里被 seek 反复等 30 秒。

残余：跳段/进度定位（`seekToSegment`）的前台等待仍走 `waitForSegmentReady`，但窗口已从默认 30 秒收敛到 `SEEK_WAIT_MS = 10s`（先即时查一次、未就绪再等一次，不叠加两次），未就绪即返回 `seekNotReady`——比原先"拖了没反应"短，但仍不是"边生成边播"意义上的零等待；真零等待需生成侧按段优先级重排（属 A15 的成本问题）。

### 🔴 A5 自动连播遇到"下一章没生成"静默停止

`autoNextChapter` 中 `await playChapter(...)` 的返回值被直接丢弃（`src/services/playback.ts:317-330`，丢弃在 329）。下一章无 done 音频时 `playChapter` 返回 `noDoneAudio`，没有任何 toast，也没有"去生成下一章"的引导。

后果：整本书连播最常见的断点，表现为"播完这章就不动了"。与 A4 不同的是这里连等待都没有。

**修法**：失败时置为 `paused` 或新增状态并通过事件通知 UI，提供"生成下一章并继续"一键操作。

### 🔴 A6 睡眠定时 UI 与服务状态脱节

- 服务层真相源：`sleepMode` / `sleepDeadline`（`src/services/playback.ts:29-31`）。
- UI 层自己维护 `sleepModeKey`，挂载恒为 `'off'`，从不读服务状态（`app/project/[id]/index.tsx:491-519`）。
- `sleepDeadline` 在全仓 `.tsx` 中零消费。

后果：离开阅读页再回来，显示"关"，但定时器仍在跑（到点仍会渐弱暂停）；分钟模式没有倒计时；"播完本章"是否生效只能靠循环按键猜。

**修法**：删除本地 `sleepModeKey`，直接由 `playback.state.sleepMode` / `sleepDeadline` 驱动标签与倒计时；页面重进时与服务对齐。

### 🔴 A7 换音色取消范围过大，且旧任务可被"重试"复活

- `cancelProjectActiveJobs` 遍历全书所有章节，把所有 pending/running 任务标失败（`src/services/generation.ts:438-450`）。
- `retryGeneration` 不重算计划，直接沿用段上存的旧 `voiceId` 重跑（`src/services/generation.ts:541-551`）。

后果：

1. 改一个**配角**音色，会连带杀掉其他章节的预生成，用户无感知；后面连播到这些章节时又撞上 A5。
2. 被取消的旧任务在 UI 显示失败并露出"重试"按钮；点重试会用旧音色合成出一批"播放永远选不中、但导出可能选中"的音频。

**修法**：只取消「当前播放章 + 预生成队列中同书任务」；`retryGeneration` 比较任务 `inputHash` 与当前 `resolveChapterInputHash`，不一致时返回明确错误（"音色已变更，请重新生成"），当前 UI 改为触发新任务。

### 🔴 A8 备份里的书签恢复不回来（数据丢失级）

- 导出：`bookmarks.map(...)` 不含 `id`（`src/services/backup.ts:82-88`）。
- 导入：校验要求 `typeof b.id === 'string'`，否则 `continue`（`src/services/backup.ts:163-172`）。

后果：**自己导出的备份，书签一条都恢复不了**；现有测试手工构造了带 `id` 的备份，恰好绕过了这个缺口（`src/services/backup.test.ts:217` 的导入用例）。

**修法**：导出带上 `id`；导入时 `id` 缺省则用 `projectId+chapterId+charOffset` 确定性生成（与仓储 `UNIQUE(project_id, chapter_id, char_offset)` 语义一致）；补一条"导出 → 导入"往返测试。

### 🟠 A9 试听转正的段永久缺少词级时间线

`previewSegment` 走 `synthesize`（无时间线，`src/services/generation.ts:565-593`）；整章生成时若发现该 `textHash` 的音频已存在就直接复用，不补写 `.words.json`（`src/services/generation.ts:391-404`；写入逻辑只在真正合成后，`src/services/generation.ts:273-284`）。

后果：卡拉 OK 高亮恰好在"试听过的第一段"失效，且无任何标记。

**修法**：`previewSegment` 改用 `synthesizeWithTimeline`（适配器已实现）；或在生成复用音频时检查伴生 JSON 缺失并补写（需额外一次请求，成本较高，建议前者）。

### ✅ A10 锁屏 / 通知栏信息缺失，远程控制不全（v0.22.x 已修复）

- 适配器支持 `meta.title/artist`（`src/adapters/audio-track-player.ts:88-98`），但播放服务调 `load(filePath)` 从不传。
- 组合根只注入了默认值 `defaultTitle: 'TaleCast'`（`src/container.tsx:78`）。
- 远程控制只开放 Play / Pause / SeekTo（`src/adapters/audio-track-player.ts:27-31`），没有上一段 / 下一段。

后果：锁屏只有 "TaleCast"，没有章节名；通勤场景下无法盲操跳段。

**已修**：`playChapter` / `loadAndPlay` 传章节标题与书名（`src/services/playback.ts:201`/`486`，队列项带 `title`/`artist`）；`playStandalone` 增加可选 `meta` 并透传，试听（首段/音色样例）也带锁屏元数据；适配器已实现 `onNextRequested`/`onPrevRequested` 并映射到段队列。

### ✅ A11 段级 seek 是唯一粒度，没有段内定位与拖动预览（已修）

- 听书面板的 slider `value={segmentIndex}`，`onPreview={() => undefined}`（`src/components/workbench/reader-view.tsx:1253-1271`）。
- `seekToSegment(index, offsetMs)` 其实已支持段内偏移（`src/services/playback.ts:426`），但没有任何调用方传非零值。

后果：一章内无法精确定位；进度条语义是"第几段"而不是"播了多少"，与用户对播放器的直觉不符。

**已修**：新增纯函数模块 `src/domain/listening.ts`（比例归一、章内进度映射、段内字符位移、偏移 → 段下标、`m:ss` 格式化），并把它接进播放服务与 UI：

- `PlaybackState` 增加 `segmentPositionMs` / `segmentDurationMs` / `chapterProgress`；段加载后回读 `getDuration()` 存进队列项（时长未知时退化为段起点，不拿 0 除出 `Infinity`）。
- 进度回调按「段偏移 + 段内字符位移」推进 `chapterProgress`，仅在数值变化时写状态（不每秒整树重渲）。
- 新 `seekToChapterOffset(projectId, chapterId, offset)`：按章内字符偏移二分反查段下标，再用段时长把字符比例换算回毫秒，委托 `seekToSegment(index, offsetMs)`；队列不属于该章时返回 `queueInterrupted`。
- 听书面板滑条改为章内进度条（拖动只更新预览标签，松手才提交定位），右侧显示"第 N/M 段 · 位置/时长"；`ReaderSlider` 拒绝父级夺权（在 ScrollView 内拖动不会被判成滚动）并放大触控区。

残余：段内毫秒仍由「字符比例 × 段时长」估算而非逐字时间戳反查（真值需 A9 的 `synthesizeWithTimeline` 路径），误差在 1 字以内。

### 🟠 A12 适配器端口能力过窄，把限制传导到业务层（部分已修）

`AudioPlayer` 端口缺少 position / duration 查询；回调是单槽位（`progressCb` / `endCb` 会被后来者覆盖，`src/adapters/audio-track-player.ts:124-138`）；`PlaybackQueueEnded` 只在 `event.position > 0` 时触发（`src/adapters/audio-track-player.ts:55-62`）。

后果：无法实现"整章进度条 / 剩余时长 / 段内 seek 展示"；任何新增订阅方都会挤掉已有回调；极短音频（position 恒为 0）可能不推进段。

**修法**：端口补 `getPosition()` / `getDuration()`；回调改多订阅者集合；`end` 判定改为"队列结束事件 + 状态为 Ended"双条件。

**已修**：音色切换热更新（A7）时补的 `getPosition()` / `getDuration()` 端口已被消费——A11 的段时长回读与章内进度都走它；`onProgress` / `onNextRequested` / `onPrevRequested` 已改多订阅者集合，`PlaybackQueueEnded` 已是双条件判定（v0.22.x，见 commit 历史）。

### 🟠 A13 段落偏移回定位可能漂移

`buildQueue` 用 `chapterText.indexOf(segment.text, cursor)` 回定位，找不到就回退到 `cursor`（`src/services/playback.ts:296-305`，`indexOf` 在 299）。重复句子、章节编辑后会产生累计漂移，进而影响高亮与阅读位置恢复。

**修法**：段计划阶段就把 `startOffset/endOffset` 持久化到 `generation_segments`（或在 job 上存一份段偏移表），播放时直接读取，不再反查文本。

### 🟠 A14 段落切分可能切断词语

超长单句按 `maxLength`（1200 字符）硬切（`src/domain/segmenter.ts:41-63`，硬切循环在 49-57），可能在词中间截断。中文没有空格，切在词中会让 TTS 的发音与停顿不自然。

**修法**：硬切前先找最近的标点/逗号/分号；找不到再退化为按括号/引号；最后才是字符级硬切。

### 🟡 A15 预生成与生成循环的成本

- 预生成泵每 250 ms 轮询一次任务状态（`src/services/generation.ts:124-135`，`setTimeout` 在 131）。
- `pregenUpcomingChapters` 对每章调用 `resolveChapterInputHash`，而它会重算整章计划（含可能的 LLM 归属调用）（`src/services/generation.ts:508-530`）。
- 所有 SQLite 调用为同步 API，落在 JS 线程；生成期间每段、播放期间每 1.5 秒都写库。

后果：预生成 10 章时反复全量计划，长章节上叠加 UI 动画会出现可感知卡顿。

**修法**：泵改为事件驱动（复用已有的 `jobActivityListeners`）；`inputHash` 按 `(chapterTextSha, bindingRevision, voicePlanJson)` 缓存；批量写入合并。

### 🟡 A16 次要代码卫生（部分已修）

- `queueOffsets` 在 `PlaybackState` 中定义并写入，但**只有测试在读**（`src/services/playback.test.ts`）；UI 与播放逻辑零消费。删除会破坏测试断言，保留待后续评估。
- ~~`EXPORTS_DIR_URI` 注释写"cache 沙盒内"，实际取 `documentDirectory`~~：注释已更正为 `documentDirectory/exports，非 cacheDirectory`。
- ~~`src/services/generation.ts` 的 `// 命令 id 即任务 id` 注释重复~~：已归一为单处。
- ~~`src/services/backup.ts` 的 `kind: a.kind === 'underline' ? 'underline' : 'underline'`~~：已改为 `kind: a.kind ?? 'underline'`。

这些不影响功能，但属于"看代码时先被误导"的成本，建议随相邻修复顺手清掉。

---

## 二、跨功能的项目级弱点

### 🔴 B1 文本净化（replacement-rules）是死功能

- `createReadingService` 支持 `settingsRepository?`，未注入则跳过净化（`src/services/reading.ts:16`, `89-103`）。
- 组合根**没有传** `settingsRepository`（`src/container.tsx:165-168`）。
- 全仓没有任何规则编辑 UI（`grep replacement` 在 `app/` 零命中）。

后果：README 里程碑写"文本净化"已发布，实际不生效。更危险的是"半接通"的形态：一旦补上注入，阅读高亮偏移（基于净化后文本）与音频段偏移（基于原文）会立刻分叉，需要同步处理生成侧是否净化。

**修法**：先明确产品语义——净化只影响阅读展示，还是也影响 TTS 文本。若只影响展示，需为净化建立"原文偏移 ↔ 展示偏移"映射并在高亮/书签/标注处换算；若影响 TTS，则 `chapterTextSha256` 必须基于净化后文本，且要有规则变更使旧任务失效的机制。在此之前建议**从 README 移除或标注"未启用"**。

### 🔴 B2 删除书籍留下孤儿数据

`projectRepository.delete` 只清 SQLite 表（`src/adapters/sqlite/repos/projects.ts:86-111`），且遗漏了 `bookmarks` 与 `annotations`（无 `FOREIGN KEY ... ON DELETE CASCADE`，代码也未显式删除）。

同时不清：`audio/` 下的音频文件、封面文件、`audio-done:<id>` / `cover:<id>` / `speaker-attribution:<id>:*` 等 settings 键。

后果：删书后书签/标注仍在库中，且会在下一次备份里被导出（导入时因项目不存在被跳过）；音频与封面永久占空间。内容寻址的音频本可以跨书复用，但没有任何引用计数或 GC，只能单调增长。

**修法**：删除时显式清两张表 + settings 前缀键；文件层加"按存活引用回收"的启动维护任务（或至少提供设置页的"清理未使用音频"）。

### 🟠 B3 封面写在 `cacheDirectory`

`src/adapters/files.ts:64`：`cover-<projectId>.<ext>` 写入缓存目录。系统清理缓存后封面消失，书架出现空白，且不会自愈。

**修法**：移到 `documentDirectory/covers/`；导入迁移时做一次旧路径搬迁。

### 🟠 B4 阅读统计按 UTC 切日

`src/services/stats.ts:58`：`new Date().toISOString().slice(0, 10)`。UTC+8 用户每天早上 8 点"今天"清零，前一天的阅读时长被记到错误日期。

**修法**：按本地时区格式化（`toLocaleDateString('sv-SE')` 或手写 `getFullYear/getMonth/getDate`）。

另外 `charsRead = 偏移差`（`app/project/[id]/index.tsx:184-186`）在回翻、跳章时为 0 或负数（已 `Math.max(0, …)` 兜底），但不等于真实阅读量；作为"估算"可接受，需要在设置页文案里说明。

### 🟠 B5 单点依赖 Edge TTS，且是未公开协议

`src/container.tsx:70` 只装配 `EdgeTtsGateway`；README 中"官方 provider 作为后备位"并未实现。Edge 的 Sec-MS-GEC 令牌已经迁移过一次（v0.17.1）。

**修法**：至少把 provider 选择下沉为可配置（端口已抽象，缺的是第二个实现与选择策略）；失败时的错误文案要能让用户理解是"服务方变更"而非"本书有问题"。

### 🟡 B6 巨型组件，逻辑正确性只能靠人眼

- `app/project/[id]/index.tsx`：1371 行（播放 / 阅读 / 生成 / 标注 / 设置 / 抽屉全在一屏）。
- `src/components/workbench/reader-view.tsx`：1820 行。

**修法**：按"收听会话（playback controller）"、"阅读器状态（排版/翻页）"、"制作面板（生成/导出）"三条变更轴拆分；播放相关逻辑收敛成 `useListeningSession` hook，既降低文件规模，也让 A2–A6 的修复有明确落点。

### ✅ B7 i18n 漏网（v0.22.x 已修复）

绕过错误码表的中文硬编码：`'音色已切换，任务已取消'`（`src/services/generation.ts:447`）、`'播放失败：...'`（`src/services/playback.ts:474`，`err('network', ...)` 直接给中文串）。英文用户会看到中文。

**已修**：`src/services` 与 `src/domain` 的界面错误文案全量迁入 `src/domain/errors.ts` 的 `ERRORS` 表（zh/en 双语）+ `errError`/`errorText`；适配器/领域层抛错改用 `CommandFailure(key, params)`（如 MOBI/EPUB 解析、LLM 网关）。lint 规则 `no-restricted-syntax` 已禁止 `err()` 的 message 参数含 CJK；`errors.test.ts` 保证每个键 zh/en 齐备。残余仅适配器内部断言与 fakes 的中文桩（用户不可见）。

### 🟠 B8 接线层零测试（部分已补）

275 个测试集中在 domain / services（内存 fake），没有任何覆盖「组合根 → 服务 → 适配器」的装配正确性或 UI 调用参数正确性的测试。A1（jobId 当 chapterId）、B1（未注入 settingsRepository）都属于这一类：类型系统因为两边都是 `string` / 可选依赖而放行。

**修法**：

1. ~~组合根冒烟测试~~：已新增 `src/container-wiring.test.ts`，把关键装配与 UI 调用参数（`settingsRepository` 注入、导出传 `chapterId`、播放按章节选任务、试听带锁屏元数据）编码成回归断言；完整的「导入 → 生成 → 播放 → 导出」冒烟仍待补。
2. 关键 ID 上 branded type（`ChapterId` / `JobId` / `ProjectId`），让 A1 这类错误在编译期暴露。
3. 可选依赖改为"构造时断言"或由守卫测试检查组合根是否传入了必需能力。

---

## 三、保留项（修复时不要破坏）

- ✅ 端口 / 适配器分层与 `src/architecture.test.ts` 的 6 条守卫。
- ✅ 命令回执 `resolveIdempotent`：所有写操作幂等。
- ✅ 内容寻址音频：`audio/<text_hash>.mp3` 使试听零成本转正、重试零重复请求。
- ✅ `input_hash` 冻结输入：来源 / 绑定版本 / 音色 / 韵律 / 分段器版本 / 语音计划全部参与哈希。
- ✅ 取消保留已完成段、重试只补缺失段。
- ✅ 睡眠渐弱竞态处理（`fadeGeneration` 代次链 + `invalidateFadeForNewPlayback`，issue #28）——这是全仓最扎实的一段并发代码，重写播放层时应原样保留其思路。
- ✅ 播放代次 `playbackEpoch` / `switchToken` 防止旧异步链覆盖新播放。

---

## 四、建议的修复顺序

按"用户可感知 → 数据安全 → 体验 → 结构"排序，每一步都可独立发版：

| 顺序 | 内容 | 涉及条目 | 预估风险 |
| --- | --- | --- | --- |
| 1 | 修导出三处（参数 / 路径 / inputHash） | A1 | 低，纯 bug |
| 2 | 修备份书签往返 + 删除书籍级联清理 | A8, B2 | 低，数据安全 |
| 3 | 收听会话落库与恢复（含"继续收听"入口） | A2 | 中，涉及阅读/播放两侧 |
| 4 | 倍速统一应用点 + 睡眠定时单一真相源 | A3, A6 | 低 |
| 5 | ~~生成中播放的显式状态与失败提示~~（A4 已修：waiting + 待合成段号 + 段尾预取 + 失败错误化）/ 自动连播失败提示 | A4, A5 | 中，涉及状态机 |
| 6 | 换音色影响面收敛 + 过期任务重试保护 | A7 | 中，涉及生成服务 |
| 7 | 试听时间线 + 段落偏移持久化 + 硬切优化 | A9, A13, A14 | 中 |
| 8 | ~~端口补 position/duration、多订阅者、锁屏元数据~~（A10/A12 端口与多订阅者已落地，A11 章内进度条与段内定位已修） | A10, A11, A12 | 中高，涉及原生适配器 |
| 9 | 净化语义定案（展示映射 or 生成侧接入） | B1 | 高，需要产品决策 |
| 10 | ~~组合根冒烟测试 + branded ID + lint 规则~~（B7 错误码化 + 关键接线守卫已落地，branded ID 与全链路冒烟待续） | B8, B7 | 低，但收益最大 |
| 11 | 资源 GC、封面目录、预生成性能 | A15, A16, B3 | 低 |

第 1、2 项建议先做成两个独立 PR；第 3 项开始建议先补第 10 项的冒烟测试，避免修一处坏另一处。

---

## 附：本次已经确认的关键调用点

| 结论 | 证据 |
| --- | --- |
| 导出传错参数 | `app/project/[id]/index.tsx:915` 传 `progress.jobId`；`src/hooks/use-generation.ts:97` 形参名 `chapterId` |
| 导出忽略音色 | `src/services/export.ts:24` `jobs.find(job => job.status === 'done')` |
| 音频位置无消费者 | `grep audioSegmentOrdinal`：仅 `playback.ts:203` 写入、`reading-state.ts` 仓储、fake |
| seek 丢倍速 | `src/services/playback.ts:440` 之后无 `setRate`；对比 `:176` |
| 连播失败静默 | `src/services/playback.ts:329` `await playChapter(...)` 返回值丢弃 |
| 睡眠 UI 脱节 | `app/project/[id]/index.tsx:492` 本地 `useState('off')`；`sleepDeadline` 在 `.tsx` 零引用 |
| 净化未接线 | `src/container.tsx:165-168` 未传 `settingsRepository`；`src/services/reading.ts:16` 为可选 |
| 书签 id 丢失 | `src/services/backup.ts:82-88` 导出无 `id`；`:170` 导入要求 `id` |
| 删除不级联 | `src/adapters/sqlite/repos/projects.ts:86-111` 无 `bookmarks` / `annotations` 删除 |
| 试听无时间线 | `src/services/generation.ts:580` 用 `synthesize`；复用分支 `:391-404` |
