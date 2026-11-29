---
target: UI 代码审查（特别是 UI，参考 reactbits.dev）
total_score: 22
max_score: 40
na_heuristics: 
p0_count: 2
p1_count: 3
timestamp: 2026-11-29T13-48-50Z
slug: src-components-app
---
# TaleCast UI 评审（Impeccable critique · src/components + app）

Method: dual-agent (A: 设计评审子代理 · B: 扫描+取证子代理)

## Design Health Score

| # | 启发式 | 分 | 关键问题 |
|---|-----------|-------|-----------|
| 1 | 系统状态可见 | 2 | 生成启动/成功用打断式系统 Alert（project/[id]/index.tsx:283-287）；进度条无补间裸跳（:849-853），无 ETA |
| 2 | 贴合真实世界 | 1.5 | `revision 0`/`(rev N)`/input_hash 说明外露（(tabs)/index.tsx:238,267、i18n:284-286）；「对话分声」「旁白」零解释 |
| 3 | 用户控制 | 2.5 | 睡眠定时 6 档单向循环，倒选要转 5 圈（project/[id]/index.tsx:384-411）；语速/音量同病 |
| 4 | 一致性与标准 | 2 | tab 栏 indigo #6366f1 撞色朱砂体系（(tabs)/_layout.tsx:14；截图实锤）；顶栏触达 31-36dp vs 主按钮 44dp |
| 5 | 错误预防 | 2.5 | 拆章/边界裸输字符偏移无前后文预览（:322-323）；笔记/书签删除零确认 |
| 6 | 识别优于回忆 | 2 | 长按承载 80% 功能（删书/章节制作/听书面板），界面零暗示 |
| 7 | 灵活高效 | 2.5 | 音量键翻页、位置恢复、拖动跳章预览好；「生成本章」埋在抽屉第 2 项 |
| 8 | 美学极简 | 3 | 克制统一；书架头部 4 层控件堆叠略密（截图实锤：菜单+标题+副题+搜索+添加） |
| 9 | 错误恢复 | 3 | bg-danger-soft 就地报错 + error-boundary 兜底页质量高 |
| 10 | 帮助文档 | 1 | 全 App 仅设置页 4 行脚注 |
| **Total** | | **22/40** | **Acceptable（可用，但需要显著改进才能让用户满意）** |

## 设计特异性判词

**LLM 评估：Token 层特制，层外泄漏。** 墨纸+朱砂+衬线在书架标题、阅读四主题上有真实性格；但三处破口：① tab tint 用 Tailwind indigo，与朱砂冲突（截图确认 Shelf/Settings 激活态均为蓝紫色）；② 界面图标清一色 Ionicons，「自绘墨纸图标」只有品牌 glyph；③ 最该有工坊感的角色/音色页是一页纯按钮+文字——换任何 TTS 工具的设置页都成立。开发者词汇（revision/input_hash）直接打断墨纸叙事。

**确定性扫描：0 告警，但不构成干净证明。** 扫描器 9 类规则族全部匹配 CSS/Tailwind 语法（font-family:/border-left:/text-gray-500），对 RN 的 camelCase StyleSheet（fontFamily/borderLeftWidth）零覆盖；阳性对照（注入违规 CSS）正常报 3 条，引擎工作正常。结论：本代码库从该扫描器得不到信号。

**实机证据（v0.21.1 @ Pixel_8 模拟器，4 屏截图 /tmp/critique-shots/）**：确认 indigo 撞色、revision 外露、头部堆叠、章节行无状态维度；阅读器衬线排版与底栏「图标+文字」是实机亮点；新发现：设置页统计行「· Today 0 min」行首突兀中点、书架「Refresh」纯文本无按钮形态、菜单按钮 82×83px≈31dp / Grid chip 高 65px≈25dp（<44dp）、书卡日期 toLocaleString('zh-CN') 硬编码与界面语言脱钩。「TestBook2TestBook2」经代码核实为历史测试数据字面值，非渲染 bug。

## 总体印象

底盘（token 纪律、a11y 覆盖、阅读器交互工程化）是超类的；缺口全部集中在「时刻设计」——产品的存在理由（把文字变成有声书）恰恰是庆祝感最弱的流程。最大机会：让「生成」成为主角（行内状态+行内入口+toast+完成时刻），让「声音」在选音色页发出声音。

## 做得好的 3 点

1. **读者页交互铁律被真正工程化**：z 层严格分层且有注释守卫（reader-view.tsx:1690-1700）、点屏唤出+3s auto-hide（:283-287）、面板打开时点正文=关面板不翻页（:541-547）——用户口味的逐条落地。
2. **语义 token 纪律**：全屏走 bg-paper/text-ink/accent+dark 成对变体，错态统一 bg-danger-soft；reader 内联色也经 hex token 中转（reader-theme.ts:30-37）。
3. **触达与可访问性底盘**：主按钮 ≈44pt、accessibilityRole/Label/State 覆盖率极高、haptic 统一封装、disabled 视觉态。

## 优先问题

**[P0] 制作主流程藏在长按 Alert 第 4/5 项**
Why：TTS 有声书是产品存在理由，核心动作=「长按→数到第 5 项」；章节行无「已生成/生成中/未制作」状态维度（截图实锤），千章一律。
Fix：目录行右侧加「生成」小按钮+状态点；长按 7 项 Alert 收敛为 ≤4 项 ActionSheet（复用 voice-picker-sheet 的 Modal 底部升起模式），编辑类进二级。

**[P0] 正向时刻用打断式系统 Alert**
Why：peak-end 双杀——起点被 Alert 打断（:283-287）、终点无庆祝（只是文字变 done，:831-839）；进度条裸跳无补间（:849-853）。
Fix：非阻塞 toast 浮层（复用 settings notice 样式）；进度条 withTiming 补间+数字 tween；完成时进度卡一次性高光扫过。

**[P1] 音色盲选**
Why：选声音是本品类最高频决策，现状是「盲选→生成→听→再改」赌博循环；voiceId 原文外露。
Fix：行内试听钮接既有 generation.previewSegment（use-generation.ts:120）；已绑定项 checkmark+accent 描边；voiceId 降为辅助行。

**[P1] 开发者术语外露**
Why：`revision 0`（书卡+详情头，截图实锤）、`(rev N)`、input_hash 说明——中文用户零理解，打断墨纸叙事。
Fix：书卡改「x/y 章已生成」；rev 信息移入设置页脚注或删除；revisionHint 改一句话。

**[P1] 加固包（4 个实锤小缺陷）**
① assistant-view.tsx:104 返回箭头硬编码 #2C2822，暗色模式不可见（真 bug）；② 菜单钮 31dp/Grid chip 25dp/顶栏书签 36pt <44dp；③ 笔记/书签删除零确认；④ proposal history 点击弹「请重新发起」占位 Alert（:1179-1186）——不可用功能不该有可点入口。

P2：拆章/边界裸输偏移量无前后文预览；睡眠定时 6 档循环改弹层直选；tab 朱砂化（一处改动拿回品牌一致性）；设置统计行中点、Refresh 按钮形态、日期 locale 跟随 UI 语言。

## Persona 红旗

- **Casey（单手/分心）**：听书悬浮球 top:'42%'（reader-view.tsx:1704-1706）单手够不到且随机遮挡正文，应锚右下拇指区；菜单钮 31dp/Grid chip 25dp 实测低于底线；350ms 长按划线与滚动易误触（:639）。
- **Jordan（首次）**：书架空态两步指引+直达导入按钮，5 秒路径成立；红旗是术语墙——旁白/候选/采用/审阅/对话分声/边界无一有新手解释；助手「只建议不修改」的定位藏在 assistant.empty 长文里。
- **Riley（压力）**：0 章/超长标题/中断恢复均好；红旗：删除零确认、偏移量可输负数仅一行报错、占位 Alert 可点击、暗色不可见返回箭头。

## reactbits 动效机会（reanimated 4.7.1 已装未用，全部 RN 可行）

1. 进度条 CountUp+补间（reactbits Counter 理念）→ 直接修复情绪谷底，投入最低
2. 完成时刻 ShinyText 高光扫过（expo-linear-gradient 一次性 translateX）→ 给 peak 一个句点
3. 书架入场 stagger（FadeInDown.delay(i*40)，限 i<8）
4. ActionSheet/抽屉 spring 物理（withSpring damping 18；side-drawer 1.1x 离屏逻辑是踩坑成果勿动）
5. 音色试听波形：行内 3 根正弦柱随 preview 跳动——品牌差异化最高的一笔
6. 明确不做：SpotlightCard/TiltedCard/Magnet/Aurora/Particles——Operate 型阅读工具上表达欲过剩，与墨纸克制美学相克

## 次要观察

审阅列表只有标题+offset 无正文预览「名不副实」（review.tsx:82-91）；EditDialog 失败反馈依赖父级误差行；书架 grid 卡 revision 行信息量为零。

## 挑衅性问题

1. 「生成本章」是 App 的存在理由，为什么它埋在长按菜单第 5 项，而完成时刻只是一行状态字？
2. 用户为「角色开口说话」而来，为什么选音色的界面里没有一个字节的声音？
3. 遮住衬线标题和朱砂色之后，这套界面与任意 RN 模板的剩余差异还剩几像素？

## Run Notes

- slug: src-components-app；ignore 列表：无
- 评估独立性：A/B 双子代理隔离运行，A 完成后才接触 B 输出
- 确定性扫描：已运行（19 文件），0 findings；阳性对照通过；覆盖缺口已声明（规则族不含 RN camelCase）
- 浏览器/模拟器：B 因模拟器残留 0.1.0 debug 包（无 bundle）失败；父级补装 v0.21.1 后实机截图 4 屏成功
- live server：未使用；临时文件：APK 已删；截图保留 /tmp/critique-shots/
