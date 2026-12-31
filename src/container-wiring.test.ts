import { readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * B8 接线守卫：A1（导出传 jobId）与 B1（未注入 settingsRepository）都是
 * 「类型都是 string / 可选依赖」放行、运行时才炸的接线错误。这里把关键装配
 * 断言编码成测试，避免修一处坏另一处。
 */
const root = join(__dirname, '..');
const readSource = (path: string) => readFile(join(root, path), 'utf-8');

describe('组合根与 UI 接线守卫（B8）', () => {
  it('组合根给生成服务注入 settingsRepository', async () => {
    const source = await readSource('src/container.tsx');
    expect(source).toMatch(
      /const generationService = createGenerationService\(\{[\s\S]*?settingsRepository: adapters\.settingsRepository/,
    );
  });

  it('组合根给播放服务注入 projectRepository（锁屏书名）', async () => {
    const source = await readSource('src/container.tsx');
    expect(source).toMatch(
      /const playbackService = createPlaybackService\(\{[\s\S]*?projectRepository: adapters\.projectRepository/,
    );
  });

  it('书架导出传 chapterId 而不是 jobId（A1）', async () => {
    const source = await readSource('app/project/[id]/index.tsx');
    expect(source).toContain('generation.exportChapter(generation.progress!.chapterId)');
    expect(source).not.toMatch(/exportChapter\([^)]*job\.id/);
  });

  it('播放导出按章节 id 选当前音色任务（A1）', async () => {
    const source = await readSource('src/services/export.ts');
    expect(source).toContain('listJobsByChapter(projectId, chapterId)');
  });

  it('试听入口传锁屏元数据（A10）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toMatch(/generation\.preview\([\s\S]*?{ title:[\s\S]*?artist: project\?\.title/);
    expect(workbench).toMatch(/generation\.previewVoice\([\s\S]*?artist: project\?\.title/);
    const hook = await readSource('src/hooks/use-generation.ts');
    expect(hook).toContain('playStandalone(result.value.filePath, meta)');
  });

  it('听书面板接章内进度条（A11）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    // 进度条按章内字符偏移定位：值/范围来自章节偏移，松手走 seekToChapterOffset
    expect(workbench).toMatch(/progressMin={current\.chapter\.startOffset}/);
    expect(workbench).toMatch(/progressMax={current\.chapter\.endOffset}/);
    expect(workbench).toMatch(/onSeekProgress={\(offset\) => void playback\.seekToChapterOffset\(/);
    const view = await readSource('src/components/workbench/reader-view.tsx');
    expect(view).toContain('props.onSeekProgress(props.progressMin + offset)');
    const hook = await readSource('src/hooks/use-playback.ts');
    expect(hook).toContain('services.playback.seekToChapterOffset(projectId, chapterId, offset)');
  });

  it('听书面板接段尾等待态与待合成段号（A4）', async () => {
    const view = await readSource('src/components/workbench/reader-view.tsx');
    // 等待态渲染用带段号的文案，而不是笼统的"等待音频就绪"
    expect(view).toContain("t('reader.waitingSegment'");
    expect(view).toContain('props.pendingSegmentIndex + 1');
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain('pendingSegmentIndex={playback.state.pendingSegmentIndex}');
    const service = await readSource('src/services/playback.ts');
    expect(service).toContain('pendingSegmentIndex');
    // 段尾预取：起播时就订阅下一段就绪，段尾推进复用该等待（不再从零等 30 秒）
    expect(service).toMatch(/function startPrefetch/);
    expect(service).toMatch(/startPrefetch\(index\)/);
    const i18n = await readSource('src/i18n/index.ts');
    expect(i18n).toContain("'reader.waitingSegment'");
  });

  it('阅读器正文/面板只用阅读主题 token，不混用跟随系统明暗的全局语义色（issue #238 / #248）', async () => {
    const view = await readSource('src/components/workbench/reader-view.tsx');
    // 注释可以提"不再用 dark:"，只检查代码本体
    const code = view.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // 阅读器底色由 theme.bg / theme.surface 决定，全局语义色跟随系统明暗会错配
    // （系统浅色 + 护眼/纯白主题时 text-faint 压面板底对比度不足 2.1）。
    const forbidden = /\b(?:text|bg|border)-(?:ink|muted|faint|line|card|raised|paper)(?:-[a-z]+)?\b/g;
    expect(code.match(forbidden) ?? []).toEqual([]);
    expect(code).not.toMatch(/\bdark:/);
  });

  it('笔记保存两条入口都检查 Result：失败必须有反馈（issue #33 / #252）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    const hook = await readSource('src/hooks/use-annotations.ts');
    // 长按选区 → 笔记：失败走 Alert（#33）
    expect(workbench).toMatch(/annotations\s*\.add\([^)]*\)\s*\.then\(\(result\) => \{[\s\S]*?noteSaveFailed/);
    // 目录笔记页 → 编辑笔记：失败同样走 Alert，不能 void 丢弃（#252）
    expect(workbench).not.toMatch(/void annotations\.setNote\([^)]*\)\s*;/);
    expect(workbench).toMatch(/annotations\.setNote\([^)]*\)\.then\(\(result\) => \{[\s\S]*?noteSaveFailed/);
    expect(workbench).toContain("t('workbench.noteSaveFailed')");
    // hook 必须把 Result 透给调用方
    expect(hook).toContain('const result = await services.annotations.setNote(');
    expect(hook).toMatch(/return result;/);
  });

  it('写操作失败不可被 refresh 擦掉错误（issue #254）', async () => {
    // refresh 成功路径会 setError(null)：失败分支必须先 return，不能继续 await refresh()
    for (const path of ['src/hooks/use-characters.ts', 'src/hooks/use-projects.ts']) {
      const source = await readSource(path);
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      const blocks = [...code.matchAll(/if \(!result\.ok\) \{([\s\S]*?)\n\s*\}/g)];
      expect(blocks.length).toBeGreaterThan(0);
      for (const [, body] of blocks) {
        expect(body, `${path} 的 if (!result.ok) 分支缺少 return：${body}`).toMatch(/\breturn\b/);
      }
    }
  });

  it('分章候选负载不走裸 JSON.parse（issue #256）', async () => {
    for (const path of ['src/services/split-review.ts', 'src/hooks/use-proposal.ts']) {
      const source = await readSource(path);
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, path).not.toMatch(/JSON\.parse\(/);
      expect(code, path).toContain('parseChapterDrafts(');
    }
  });

  it('generation / characters 写操作失败必须给反馈，不得 void 丢弃（issue #258）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    // 试听首段 / 重试 / 导出 / 取消 / 音色刷新 / 旁白绑定：失败走 toastOnFailure（Result 透出）
    expect(workbench).toContain('const toastOnFailure = useCallback(');
    expect(workbench).toContain('.preview(chapterMenu.id, { title: chapterMenu.title, artist: project?.title }).then(toastOnFailure)');
    expect(workbench).toContain('generation.retry(generation.progress!.jobId).then(toastOnFailure)');
    expect(workbench).toContain('generation.exportChapter(generation.progress!.chapterId).then(toastOnFailure)');
    expect(workbench).toContain('generation.cancel(generation.progress!.jobId).then(toastOnFailure)');
    expect(workbench).toContain('bookVoices.refreshVoices().then(toastOnFailure)');
    expect(workbench).toContain('generation.previewVoice(voiceId, {');
    expect(workbench).toContain('}).then(toastOnFailure)');
    for (const path of ['app/project/[id]/characters/index.tsx', 'app/project/[id]/characters/[characterId].tsx']) {
      const page = await readSource(path);
      expect(page, path).toMatch(
        /previewVoice\(voice\.voiceId,[\s\S]{0,200}?\.then\(\(result\) => \{[\s\S]{0,120}?setToastMsg\(result\.error\.message\)/,
      );
      expect(page, path).toContain('<Toast message={toastMsg}');
    }
  });

  it('全文搜索截断必须透到 UI 提示（issue #260）', async () => {
    const service = await readSource('src/services/search.ts');
    expect(service).toContain('searchBookWithMeta(');
    expect(service).toMatch(/return ok\(\{[\s\S]*?truncated,/);
    const hook = await readSource('src/hooks/use-book-search.ts');
    expect(hook).toContain('setTruncated(result.value.truncated)');
    expect(hook).toContain('setTruncated(false)');
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain("t('workbench.searchTruncated')");
      expect(workbench).toMatch(/bookSearch\.truncated \?/);
  });

  it('角色删除失败不得返回上一页：remove 透出 Result（issue #262）', async () => {
    const hook = await readSource('src/hooks/use-characters.ts');
    const code = hook.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).toMatch(/deleteCharacter\(characterId\)[\s\S]{0,200}?if \(!result\.ok\) \{[\s\S]{0,160}?return result;/);
    const detail = await readSource('app/project/[id]/characters/[characterId].tsx');
    expect(detail).toMatch(/characters\.remove\(character\.id\)\.then\(\(result\) => \{[\s\S]{0,80}?if \(result\?\.ok\) router\.back\(\)/);
    expect(detail).not.toContain('characters.remove(character.id).then(() => router.back())');
  });

  it('内联颜色不得硬编码浅色十六进制，必须经 palette.inlineColor 随明暗取色（issue #264）', async () => {
    const literal = /#(?:B5442D|D4633F|8C8272|9C917E|EAE3D5|2C2822)\b/;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name)) files.push(full);
      }
    };
    walk(join(root, 'app'));
    walk(join(root, 'src/components'));
    expect(files.length).toBeGreaterThan(10);
    const offenders: string[] = [];
    for (const file of files) {
      const code = readFileSync(file, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      if (literal.test(code)) offenders.push(file.replace(root, '').replace(/\\/g, '/'));
    }
    expect(offenders).toEqual([]);
    // placeholderTextColor 必须是取色结果，不能再是字符串字面量
    const placeholder = /placeholderTextColor=\"#/;
    for (const file of files) {
      const source = readFileSync(file, 'utf-8');
      expect(source, file).not.toMatch(placeholder);
    }
  });

  it('播放写操作失败必须可达用户：无无人消费的 hook error，调用点透 Result（issue #266）', async () => {
    const hook = await readSource('src/hooks/use-playback.ts');
    const hookCode = hook.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    // hook 级 error 已删除：不得再写 setError，也不得有 error 状态对外暴露
    expect(hookCode).not.toMatch(/\bsetError\(/);
    expect(hookCode).not.toMatch(/useState<string \| null>/);
    expect(hookCode).not.toMatch(/\berror\b\s*[,}]/);
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain('void playback.setRate(next).then(toastOnFailure)');
    expect(workbench).toContain('playback.seekToChapterOffset(current.chapter.id, offset).then(toastOnFailure)');
    const session = await readSource('src/hooks/use-listening-session.ts');
    expect(session).toMatch(/const result =[\s\S]{0,300}?await playback\.setSleepTimer\(/);
    expect(session).toMatch(/if \(!result\.ok\) options\.onToast\(result\.error\.message\)/);
  });

  it('笔记导出失败/分享抛错必须可达用户：走服务 Result + toast（issue #268）', async () => {
    const service = await readSource('src/services/annotations.ts');
    expect(service).toContain('exportMarkdownAndShare(');
    expect(service).toMatch(/if \(!deps\.share\) return errError\('shareUnsupported'\)/);
    expect(service).toMatch(/catch \(error\) \{\s*return errError\('shareFailed', \{ reason: errorMessage\(error\) \}\);/);
    const container = await readSource('src/container.tsx');
    // 组合根给 annotations 注入 share；页面不再直接调用适配器出口 shareTextFile
    expect(container).toMatch(/createAnnotationsService\(\{[\s\S]{0,400}?share: \(file\) => shareTextFile\(file\.name, file\.content, file\.mimeType\)/);
    expect(container).not.toContain('  shareTextFile,\n};');
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain('exportMarkdownAndShare(projectId, project?.title ?? t(\'workbench.notesFallback\'))');
    expect(workbench).toMatch(/exportMarkdownAndShare\([\s\S]{0,160}?\.then\(toastOnFailure\)/);
    expect(workbench).not.toContain('services.shareTextFile(');
  });

  it('语义色文本/状态点必须有 dark 孪生，夜读 token 对比度达标（issue #270）', async () => {
    // 色表对齐：faint-night 提到 #8A8173、ok-night 新增 #86B072（旧值暗底仅 2.75–3.30）
    const config = await readSource('tailwind.config.js');
    expect(config).toMatch(/faint: \{ DEFAULT: '#B3A992', night: '#8A8173' \}/);
    expect(config).toMatch(/ok: \{ DEFAULT: '#4A6B3F', night: '#86B072'/);
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name) && !name.endsWith('.test.tsx')) files.push(full);
      }
    };
    walk(join(root, 'app'));
    walk(join(root, 'src/components'));
    const pattern = /className=(?:"([^"]*)"|\{`([^`]*)`\}|\{\s*"([^"]*)"\s*\})/g;
    const tokens = ['text-faint', 'text-muted', 'text-accent', 'text-danger', 'text-ok', 'bg-ok'];
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith('reader-view.tsx')) continue; // 阅读器走阅读主题 token（#238/#248 已有守卫）
      const source = readFileSync(file, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of source.matchAll(pattern)) {
        const cls = match[1] ?? match[2] ?? match[3] ?? '';
        for (const token of tokens) {
          const present = new RegExp(`(?<![\\w-])${token}(?![\\w-])`).test(cls);
          if (!present) continue;
          const [family, key] = token.split('-');
          const dark = `${family}-${key === 'ok' ? 'ok' : key}-night`;
          if (!new RegExp(`dark:${dark}(?![\\w-])`).test(cls)) {
            offenders.push(`${file.replace(root, '').replace(/\\\\/g, '/')} → ${token}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('useGeneration 复合操作的两段都必须检查 Result（issue #272）', async () => {
    const hook = await readSource('src/hooks/use-generation.ts');
    // 导出：share 失败要 setError 并返回 share 的 Result，不能直接丢弃
    expect(hook).toMatch(/const shared = await services\.export\.share\(result\.value\.uri\);/);
    expect(hook).toMatch(/if \(!shared\.ok\) \{[\s\S]{0,120}?setError\(shared\.error\.message\);/);
    // 试听：起播失败要 setError 并返回 playStandalone 的 Result
    const played = hook.match(/const played = await services\.playback\.playStandalone\(result\.value\.filePath, meta\);/g) ?? [];
    expect(played.length).toBe(2);
    expect(hook).toMatch(/if \(!played\.ok\) \{[\s\S]{0,120}?setError\(played\.error\.message\);/);
    // 反向：不得再有丢弃第二步结果的旧写法
    expect(hook).not.toMatch(/^\s*await services\.export\.share\(result\.value\.uri\);/m);
    expect(hook).not.toMatch(/if \(result\.ok\) await services\.playback\.playStandalone\(/);
  });

  it('本章剩余时长必须用展示坐标换算章末（issue #274）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    // 正例：endOffset 经 offsetMap.toDisplay 后才能和展示偏移 currentOffset 相减
    expect(workbench).toMatch(
      /const remaining = Math\.max\(0, current\.offsetMap\.toDisplay\(current\.chapter\.endOffset\) - currentOffset\);/,
    );
    // 反向：禁止把原文全书偏移直接和展示偏移相减
    expect(workbench).not.toMatch(/current\.chapter\.endOffset - currentOffset/);
  });

  it('工作台三个视图分支都必须挂载 Toast（issue #276）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    // 助手视图早退分支曾漏挂 Toast：playback.state.error 被 clearError 清空前无处展示
    const assistantBranch = workbench.slice(workbench.indexOf("if (view === 'assistant')"));
    const branchEnd = assistantBranch.indexOf('// ------------------------------------------------------------------ 目录视图');
    expect(branchEnd).toBeGreaterThan(0);
    expect(assistantBranch.slice(0, branchEnd)).toContain('<Toast message={toastMsg}');
    // 阅读器 + 目录 + 助手 = 三处 Toast 挂载
    const toasts = workbench.match(/<Toast message=\{toastMsg\}/g) ?? [];
    expect(toasts.length).toBe(3);
  });

  it('阅读器滑块必须有无障碍语义与三处 label（issue #278）', async () => {
    const slider = await readSource('src/components/workbench/reader-slider.tsx');
    expect(slider).toContain('accessibilityRole="adjustable"');
    expect(slider).toContain('accessibilityValue={{ min: 0, max: Math.max(props.max, 0), now: activeIndex }}');
    expect(slider).toContain('accessibilityState={{ disabled: props.max <= 0 }}');
    expect(slider).toContain("accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}");
    expect(slider).toContain("onAccessibilityAction={(event) => {");
    expect(slider).toMatch(/actionName === 'increment'\)\s*commitByStep\(1\)/);
    expect(slider).toMatch(/actionName === 'decrement'\)\s*commitByStep\(-1\)/);
    expect(slider).toContain('commitByStep');
    // 三处调用点（亮度 / 段进度 / 章节导航）都必须传 accessibilityLabel
    const view = await readSource('src/components/workbench/reader-view.tsx');
    const labelled = view.match(/<ReaderSlider\s+accessibilityLabel=\{t\('/g) ?? [];
    expect(labelled.length).toBe(3);
    expect(view).toContain("reader.a11yBrightness");
    expect(view).toContain("reader.a11yChapter");
    expect(view).toContain("reader.a11yProgress");
  });

  it('「确认并绑定」第二步必须由 confirm 的 Result 门控（issue #280）', async () => {
    const hook = await readSource('src/hooks/use-characters.ts');
    // confirm / bindCharacter 都要把 Result 透给调用方（此前只 setError 后 return undefined）
    expect(hook).toMatch(/const confirm = useCallback\([\s\S]*?if \(!result\.ok\) \{[\s\S]*?return result;[\s\S]*?return result;[\s\S]*?\[refresh, run, services\],/);
    expect(hook).toMatch(/if \(!result\.ok\) \{[\s\S]*?return result;[\s\S]*?await refresh\(\);[\s\S]*?return result;[\s\S]*?\[projectId, refresh, run, services\],/);
    // 页面：confirm 成功才 bind，禁止无门控的 `.then(() => { ... bindCharacter`
    const page = await readSource('app/project/[id]/characters/index.tsx');
    expect(page).toMatch(/characters\.confirm\(pickerTarget\.characterId\)\.then\(\(result\) => \{[\s\S]{0,160}?if \(result\?\.ok\) void characters\.bindCharacter\(/);
    expect(page).not.toMatch(/characters\.confirm\([^)]*\)\.then\(\(\) => \{/);
  });

  it('pause / resume 失败必须透出 Result 并经 toast 可见（issue #282）', async () => {
    const service = await readSource('src/services/playback.ts');
    // 两个写操作都改为 Result：不得再有 Promise<void> 形态
    expect(service).toContain('async pause(): Promise<Result<null>>');
    expect(service).toContain('async resume(): Promise<Result<null>>');
    expect(service).not.toMatch(/async pause\(\): Promise<void>/);
    expect(service).not.toMatch(/async resume\(\): Promise<void>/);
    // pause 抛错 → pauseFailed；resume 抛错 → resumeFailed
    expect(service).toMatch(/if \(!loaded\.ok\) return loaded;/);
    expect(service).toContain("errError('pauseFailed', { reason: errorMessage(error) })");
    expect(service).toContain("errError('resumeFailed', { reason: errorMessage(error) })");
    const errors = await readSource('src/domain/errors.ts');
    expect(errors).toContain('pauseFailed:');
    expect(errors).toContain('resumeFailed:');
    // 工作台 6 处调用点（阅读器播放按钮 / 阅读器抽屉 / 目录抽屉 × pause+resume）都接 toastOnFailure
    const workbench = await readSource('app/project/[id]/index.tsx');
    const pauseCalls = workbench.match(/void playback\.pause\(\)\.then\(toastOnFailure\)/g) ?? [];
    const resumeCalls = workbench.match(/void playback\.resume\(\)\.then\(toastOnFailure\)/g) ?? [];
    expect(pauseCalls.length).toBe(3);
    expect(resumeCalls.length).toBe(3);
    // 反向：不得再有裸 void 丢弃（Promise 拒绝无人接）
    expect(workbench).not.toMatch(/void playback\.(pause|resume)\(\)(?!\.then)/);
  });

  it('openChapter 失败必须 toast 可见，不得只写目录视图渲染的 library.error（issue #284）', async () => {
    const workbench = await readSource('app/project/[id]/index.tsx');
    const start = workbench.indexOf('const openChapter = useCallback(');
    const end = workbench.indexOf('openChapterRef.current = openChapter;');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = workbench.slice(start, end);
    // 不得再把失败写进只在目录视图渲染的 library.error
    expect(body).not.toContain('library.setError');
    // getChapterText 抛错（源文件缺失）必须 catch 转 toast，不能 void 吞掉
    expect(body).toMatch(/try \{\s*result = await services\.reading\.getChapterText\(projectId, chapterId\);\s*\} catch \(error\) \{[\s\S]{0,180}?setToastMsg\(errorMessage\(error\)\);/);
    // Result 失败走 toastOnFailure（三视图均挂载 Toast，见 #276）
    expect(body).toMatch(/if \(!result\.ok\) \{[\s\S]{0,180}?toastOnFailure\(result\);/);
    // 依赖改为 toastOnFailure，不再依赖 library
    expect(body).toContain('[projectId, services, toastOnFailure]');
    expect(body).not.toMatch(/\[projectId, services, library\]/);
  });

  it('金色按钮对比度达 AA，按压态走 gold-deep 而非 amber-600（issue #286）', async () => {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const tailwind = require(join(root, 'tailwind.config.js')) as {
      theme: { extend: { colors: Record<string, Record<string, string>> } };
    };
    const gold = tailwind.theme.extend.colors.gold;
    expect(gold.DEFAULT).toBe('#86692F');
    expect(gold.deep).toBe('#6E5626');
    expect(gold.night).toBe('#C9A96A');
    const luminance = (hex: string): number => {
      const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const contrast = (a: string, b: string): number => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    // 白字压 gold / gold.deep 必须 ≥ 4.5（WCAG AA 小字）
    expect(contrast(gold.DEFAULT, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(gold.deep, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    // 三处 bg-gold 按钮仍在，按压态回退到 gold-deep
    const review = await readSource('app/project/[id]/review.tsx');
    expect(review).toContain('bg-gold py-2.5 active:bg-gold-deep');
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain('rounded-lg bg-gold px-3 py-1.5');
    const assistant = await readSource('src/components/workbench/assistant-view.tsx');
    expect(assistant).toContain('bg-gold px-3 py-1.5');
    // 反向：app / components 中不得再用 amber-600 当按压态（白字 3.19:1）
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx$/.test(name) && !name.endsWith('.test.tsx')) files.push(full);
      }
    };
    walk(join(root, 'app'));
    walk(join(root, 'src/components'));
    for (const file of files) {
      expect(readFileSync(file, 'utf-8'), file).not.toContain('amber-600');
    }
  });

  it('删除标注 / 书签失败必须透出 Result 并经 toast 可见（issue #288）', async () => {
    const annotations = await readSource('src/services/annotations.ts');
    expect(annotations).toContain('async removeAnnotation(annotationId: string): Promise<Result<null>>');
    expect(annotations).toContain("errError('annotationRemoveFailed', { reason: errorMessage(error) })");
    const bookmarks = await readSource('src/services/bookmarks.ts');
    expect(bookmarks).toContain("errError('bookmarkRemoveFailed', { reason: errorMessage(error) })");
    const errors = await readSource('src/domain/errors.ts');
    expect(errors).toContain('annotationRemoveFailed:');
    expect(errors).toContain('bookmarkRemoveFailed:');
    // 两个 hook 都检查 Result 并把失败透给调用方；零消费的 lastError 死状态已删除
    const annHook = await readSource('src/hooks/use-annotations.ts');
    expect(annHook).not.toContain('lastError');
    expect(annHook).toMatch(/const result = await services\.annotations\.removeAnnotation\(annotationId\);/);
    expect(annHook).toMatch(/if \(!result\.ok\) return result;/);
    const bmHook = await readSource('src/hooks/use-bookmarks.ts');
    expect(bmHook).toMatch(/const result = await services\.bookmarks\.removeBookmark\(bookmarkId\);/);
    // 工作台 4 处删除调用点（阅读器标注/书签 + 目录书签/笔记列表）都接 toastOnFailure
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect((workbench.match(/annotations\.remove\([^)]*\)\.then\(toastOnFailure\)/g) ?? []).length).toBe(2);
    expect((workbench.match(/bookmarks\.remove\([^)]*\)\.then\(toastOnFailure\)/g) ?? []).length).toBe(2);
    expect(workbench).not.toMatch(/void (annotations|bookmarks)\.remove\([^)]*\)(?!\.then)/);
  });

  it('搜索失败必须收敛为 Result 并进入错误态（issue #290）', async () => {
    const service = await readSource('src/services/search.ts');
    expect(service).toContain("errError('searchFailed', { reason: errorMessage(error) })");
    expect(service).toMatch(/async searchBook\([\s\S]*?try \{[\s\S]*?\} catch \(error\) \{/);
    const errors = await readSource('src/domain/errors.ts');
    expect(errors).toContain('searchFailed:');
    const hook = await readSource('src/hooks/use-book-search.ts');
    expect(hook).toMatch(/\} catch \(error\) \{[\s\S]{0,200}?setError\(errorMessage\(error\)\);/);
    expect(hook).toContain('if (guardRef.current.isCurrent(token))');
  });

  it('数据入口 hook 的异步脚手架必须 catch 服务抛错并落错误态（issue #292）', async () => {
    const library = await readSource('src/hooks/use-library.ts');
    // run + runCommand 两处都要把抛错收敛为错误条
    expect(library).toMatch(/catch \(error\) \{[\s\S]{0,200}?const message = errorMessage\(error\);\s*setError\(message\);\s*return err\('unknown', message\);/);
    expect((library.match(/return err\('unknown', message\);/g) ?? []).length).toBe(2);
    const generation = await readSource('src/hooks/use-generation.ts');
    // runGuarded + exportChapter
    expect((generation.match(/return err\('unknown', message\);/g) ?? []).length).toBe(2);
    const characters = await readSource('src/hooks/use-characters.ts');
    expect(characters).toMatch(/catch \(error\) \{[\s\S]{0,200}?setError\(errorMessage\(error\)\);\s*return undefined;/);
    const proposal = await readSource('src/hooks/use-proposal.ts');
    // adopt + undo
    expect((proposal.match(/return err\('unknown', message\);/g) ?? []).length).toBe(2);
    const assistant = await readSource('src/hooks/use-assistant.ts');
    expect(assistant).toMatch(/catch \(error\) \{[\s\S]{0,200}?setError\(message\);\s*return err\('unknown', message\);/);
  });

  it('助手会话加载（reloadLatest / loadEarlier）必须 catch 并落错误态（issue #294）', async () => {
    const assistant = await readSource('src/hooks/use-assistant.ts');
    // send + reloadLatest + loadEarlier 三处 catch
    expect((assistant.match(/catch \(error\) \{/g) ?? []).length).toBe(3);
    expect(assistant).toMatch(/const reloadLatest = useCallback\(async \(\) => \{\s*try \{[\s\S]{0,200}?\} catch \(error\) \{[\s\S]{0,140}?setError\(errorMessage\(error\)\);/);
    expect(assistant).toMatch(/const loadEarlier = useCallback\(async \(\) => \{[\s\S]{0,200}?try \{[\s\S]{0,420}?\} catch \(error\) \{[\s\S]{0,140}?setError\(errorMessage\(error\)\);/);
  });

  it('LLM 配置页读取/保存失败必须落提示态且 loading 必复位（issue #296）', async () => {
    const page = await readSource('app/settings/llm.tsx');
    expect((page.match(/catch \(error\) \{/g) ?? []).length).toBe(2);
    expect(page).toContain('setNotice(errorMessage(error));');
    expect(page).toMatch(/finally \{\s*setLoading\(false\);/);
  });

  it('备份导入失败必须收敛为 Result（issue #298）', async () => {
    const backup = await readSource('src/services/backup.ts');
    expect((backup.match(/errError\('importBackupFailed', \{ reason: errorMessage\(error\) \}\)/g) ?? []).length).toBe(2);
    const errors = await readSource('src/domain/errors.ts');
    expect(errors).toContain('importBackupFailed:');
  });

  it('音色选择弹层关闭时必须清空搜索词（issue #300）', async () => {
    const sheet = await readSource('src/components/voice-picker-sheet.tsx');
    expect(sheet).toMatch(/const close = \(\) => \{[\s\S]{0,120}?setQuery\(''\);[\s\S]{0,40}?props\.onClose\(\);/);
    // 关闭入口（背景/关闭按钮/选中/系统返回）统一走 close，不得再直接 props.onClose()
    expect(sheet).not.toMatch(/onRequestClose=\{props\.onClose\}/);
    expect((sheet.match(/onPress=\{close\}/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(sheet).toMatch(/props\.onSelect\(item\);\s*close\(\);/);
  });

  it('审阅页正文预览 effect 必须 catch 源读取异常（issue #302）', async () => {
    const review = await readSource('app/project/[id]/review.tsx');
    expect(review).toMatch(/void \(async \(\) => \{\s*try \{\s*const chapters = await services\.libraryQuery\.listChapters\(projectId\);[\s\S]{0,900}?\} catch \{/);
  });

  it('useCharacters.rename / updateParams 必须透出 Result（issue #304）', async () => {
    const hook = await readSource('src/hooks/use-characters.ts');
    const renameStart = hook.indexOf('const rename = useCallback(');
    const renameEnd = hook.indexOf('const remove = useCallback(', renameStart);
    const renameBody = hook.slice(renameStart, renameEnd);
    expect(renameBody).toMatch(/if \(!result\.ok\) \{[\s\S]{0,160}?return result;/);
    expect(renameBody).toMatch(/await refresh\(\);\s*return result;/);
    const paramsStart = hook.indexOf('const updateParams = useCallback(');
    const paramsBody = hook.slice(paramsStart);
    expect(paramsBody).toMatch(/return errError\('voiceBindingParamsMissing'\)/);
    expect(paramsBody).toMatch(/if \(!result\.ok\) \{[\s\S]{0,160}?return result;/);
    expect(paramsBody).toMatch(/await refresh\(\);\s*return result;/);
  });

  it('音色试听预览态必须持续到播放结束（issue #306）', async () => {
    const hook = await readSource('src/hooks/use-generation.ts');
    expect(hook).toMatch(/services\.playback\.subscribe\(\(state\) => \{[\s\S]{0,260}?state\.status === 'done' \|\| state\.status === 'idle'/);
    expect(hook).toMatch(/state\.projectId !== null && \(state\.status === 'playing' \|\| state\.status === 'waiting'\)/);
    // 反向：不得再在 playStandalone 返回后立刻 .finally 清预览态
    expect(hook).not.toMatch(/playStandalone\([\s\S]{0,400}?\}\)\.finally\(\(\) => setPreviewingVoiceId/);
  });

  it('设置页读取/写入/语言切换失败必须可见且回滚，i18n 初始化不泄漏拒绝（issue #308）', async () => {
    const settings = await readSource('app/(tabs)/settings.tsx');
    // reload catch + toggle 回滚 + 语言切换
    expect(settings).toMatch(/const reload = useCallback\(async \(\) => \{\s*try \{/);
    expect(settings).toMatch(/void services\.settings\.setSetting\(key, next \? 'on' : 'off'\)\.catch\(\(error: unknown\) => \{[\s\S]{0,120}?setter\(!next\);/);
    expect(settings).toContain('void changeLanguage(lang)');
    expect(settings).toContain('.then(() => setAppLanguage(lang))');
    expect((settings.match(/setLoadError\(errorMessage\(error\)\)/g) ?? []).length).toBe(3);
    const i18n = await readSource('src/hooks/use-i18n.ts');
    expect(i18n).toMatch(/\.getSetting\('app-language'\)[\s\S]{0,420}?\.catch\(\(\) => undefined\);/);
  });

  it('useProposal.reload 必须 catch 仓储抛错并落错误态（issue #310）', async () => {
    const hook = await readSource('src/hooks/use-proposal.ts');
    expect(hook).toMatch(/const reload = useCallback\(async \(\) => \{\s*try \{[\s\S]{0,420}?\} catch \(error\) \{[\s\S]{0,160}?setError\(errorMessage\(error\)\);/);
  });

  it('useProject 读取失败不得误报为书籍不存在（issue #312）', async () => {
    const hook = await readSource('src/hooks/use-project.ts');
    expect(hook).toMatch(/catch \(e\) \{[\s\S]{0,260}?setError\(errorMessage\(e\)\);/);
    expect(hook).toContain('notFound: !loading && project === null && error === null');
    const workbench = await readSource('app/project/[id]/index.tsx');
    expect(workbench).toContain('error: projectError');
    expect(workbench).toContain("{projectError ?? t('workbench.missingBook')}");
  });

  it('useReaderPreferences 全部异步链路必须 catch，不得泄漏未处理拒绝（issue #314）', async () => {
    const hook = await readSource('src/hooks/use-reader-preferences.ts');
    // 16 处设置读取走永不 reject 的 readSetting（失败按 null 走默认值）
    expect(hook).toContain('const readSetting = (key: string) => services.settings.getSetting(key).catch(() => null);');
    expect((hook.match(/\bvoid readSetting\(/g) ?? []).length).toBe(16);
    // 其余 21 条 void 异步链（恢复偏好 / 写入 / 方向锁 / 音量键）各自带 .catch(() => undefined)
    expect((hook.match(/\.catch\(\(\) => undefined\)/g) ?? []).length).toBe(21);
    expect(hook).toMatch(/void orientation\.allowAll\(\)\.catch\(\(\) => undefined\)/);
    expect(hook).toMatch(/void VolumeManager\.setVolume\([^)]*\)\.catch\(\(\) => undefined\)/);
  });
});
