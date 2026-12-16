# Muse · 本地吉他谱工作站

用 alphaTab 1.9 解析、显示、合成和导出 Guitar Pro 乐谱。React + Vite 提供桌面浏览器界面。Node CLI 和网页共用 TypeScript 乐谱处理逻辑。运行时不需要账号、云服务或模型密钥。

## 启动

安装 Node.js 22.12 或更高的 22.x LTS 版本和近期 Chrome。Windows 双击 **start.cmd**，首次会安装依赖并自动打开浏览器。也可在项目目录运行

```sh
npm ci
npm start
```

PowerShell 若禁用脚本可使用 npm.cmd。终端会显示实际的 127.0.0.1 地址，保持终端打开，Ctrl+C 退出。首次安装需要联网。安装后字体、合成器、SoundFont 均由本机提供。建议只在本机使用，不要把 Vite 服务开放到公网。

## 使用

1. 拖入或选择 .gp3、.gp4、.gp5、.gpx、.gp 文件。也接受 .gp7 和 .gp8 扩展名。单次上限 64 MB。通过 [alphaTab 导入器](https://docs.alphatab.net/docs/features/import-load/guitar-pro) 识别内容。GP7、GP8 都常用 .gp。
2. 左侧单击轨名切换谱面，S 独奏、M 静音，滑块调整相对音量。播放器默认混合各轨。打击乐自动使用标准记谱。双谱、六线谱、五线谱和缩放位于谱面上方。
3. 音源加载后播放。点谱面跳转、拖底部进度条定位。输入起止小节后点「循环练习」，用底部循环按钮退出。遇到重复段按 alphaTab 的实际播放顺序从首次出现的位置循环。可调 25% 至 200% 速度，支持节拍器和预备拍。
4. 「指法优化」使用当前音轨和选定小节。可点「全曲」。确认后自动生成新 GP7 版本，再查看成本、可疑和弦和保留原因。橙色标明弦品变化，点击改动明细可以跳转。原谱和当前版本可分别试听，并排时左侧原谱供对照，右侧负责播放。两侧按相对滚动位置跟随，排版差异可能导致小节不完全对齐。
5. 点铅笔进入编辑模式，再点音符或休止符。可移动弦品、往现有拍位增删音符，或改整个拍位的时值。每次确认自动保存。手动编辑可改变音乐，请自行检查小节总时值、跨声部冲突和连线。暂不自动重排跨小节音符或重写和弦图。
6. 用撤销和重做切换本次编辑历史。右上角历史可载入之前的完整版本；「恢复小节」将当前轨的选区从导入原件复制到新版本。刷新页面默认打开最新文件。通过「导出 GP7」下载正在试听的版本。

谱面上方的「和弦图」默认开启，点击可关闭自动标注。扫弦开始或和弦、按法改变时，在该拍上方显示和弦名与指型。重复扫弦、整拍延音不重复标记。图中从左到右为低音弦到高音弦，× 表示不弹，○ 表示空弦。高把位图左侧数字为起始品。变调夹下和弦名按实际音高识别，图中按法相对变调夹。

优先使用原谱标注。无标注时通过 [Tonal](https://github.com/tonaljs/tonal/tree/main/packages/chord-detect) 按同一声部同拍的音高及低音推断，再由 [alphaTab](https://alphatab.net/docs/alphatex/score-metadata) 绘制。和弦名称可能有多种解释。单音、不能匹配的组合和超出五品图范围的按法不自动画图。自动标注只作用于显示，不写入 GP 或影响优化。

在谱面上方点击「一键对比」即可查看本次优化前的指法，再点一次返回。已验证的指法版本切换时会保持播放进度和循环。新优化报告记录输入文件名和校验值，旧报告用前一版本核对音乐内容和改动数量。找不到匹配版本时，按钮在导入原谱和当前版本之间切换。

黄色标记与改动明细使用同一组版本。「本次优化」只标出这一次优化前后弦品发生变化的音符。「相对原谱」用于原谱、并排及没有优化记录的版本，对照最初导入的文件。

| 快捷键 | 功能 |
| --- | --- |
| 空格、Home | 播放或暂停、停止 |
| 左右方向键 | 前后小节 |
| [ 和 ] | 速度减或加 5% |
| L、M、F | 循环、节拍器、全屏 |
| Q | 一键对比 |
| Ctrl+Z、Ctrl+Shift+Z | 撤销、重做 |

## 用 THR 跟谱练习

1. 吉他接 THR，THR 通过 USB 接电脑。用 Chrome 或 Edge 打开本机页面，点顶部「吉他输入」→「授权并连接」，允许浏览器访问麦克风。已授权时直接点「连接」。
2. 检查设备栏是否显示 `Digital Audio Interface (Yamaha THR10II)` 或你的 THR 型号。找不到 THR 时需要手选输入。首次授权可能短暂打开系统默认输入来获取设备名称，只有选定的设备会用于分析。
3. 先用干净音色拨一个单音，观察峰值、音名、频率和音分。标准调弦下五弦空弦是 A2，约 110 Hz。若频繁提示接近削波，请降低送入电脑的信号电平。
4. 选中要练习的吉他轨，可以按 M 静音该轨，放慢速度循环播放。面板对照播放光标处的单音，误差在 ±15 音分内显示「音准吻合」。和弦、休止、延音续接、推弦、滑音和泛音等位置不判对错。失真和多弦共振会影响识别。当前不评估节奏、弦品或整段表现。

音频只在本机实时分析，不保存、不上传、不回放。请通过音箱直接监听。点「断开」或关闭输入面板即可释放设备。

### 等待演奏

选中主音吉他轨，连接输入，点谱面选起点，或先设置「循环练习」的小节范围。点「等待演奏」后伴奏暂停，光标停在要弹的音上。面板显示音名、弦品、下一音和进度。这里按吉他手习惯从最细弦算 1 弦，和 CLI 内部编号相反。

- 连续两次检测到目标音高且偏差在 ±30 音分以内，就前进到下一个单音。弹错时光标停留。连续同音需要重新拨弦，若未识别到第二次起音，请先止音。
- 自动跳过和弦、休止、延音续接和上述特殊奏法。按音高判断，无法区分同音异弦，也不要求按原速演奏。建议用干净音色并制住其他弦。
- 开启循环时练到末尾会回到范围内的第一个单音。非循环时练完会显示完成提示。点「重新练习」回到本次起点。点「退出等待」、切轨、重新定位或恢复播放会结束等待，吉他输入保持连接。

## 数据和外部修改

谱库在项目下的 **.library/曲目ID/**。info.json 记录标题，original.* 是导入文件的逐字节副本，编辑与优化只创建新文件。备份整个 .library。项目忽略该目录及 .local、GP 文件和自动复制的音源资源。默认每 2.5 秒检查谱库内容。CLI 输出到同一曲目目录即可触发刷新。锁定历史版本时点「返回最新版本」。网页不能跟踪下载目录中的源文件。

完整命令和索引规则见 [AGENTS.md](AGENTS.md)。以下示例在仓库根目录执行。文件名换成实际路径，每次输出都需要新文件名。

```sh
npm run tab -- inspect song.gp
npm run tab -- tracks song.gp
npm run tab -- read song.gp --track 0 --bars 16-32 --text
npm run tab -- read song.gp --track 0 --bars 16-32 --out excerpt.json
npm run tab -- analyze song.gp --track 0 --bars 16-32 --options practice.json
npm run tab -- optimize song.gp --track 0 --bars 16-32 --options practice.json --out take.gp --report take.gp.json
npm run tab -- diff song.gp take.gp
npm run tab -- validate song.gp take.gp
npm run tab -- model song.gp --out score.json
npm run tab -- export score.json --out copy.gp
```

## 电吉他指法与 Codex Skill

打开「指法优化」选择初级、中级或高级、声部及曲风。默认处理当前音轨，可勾选所有识别出的电吉他轨。「全曲」仅设定小节范围。点「演奏成本权重」可细调换把、换弦、跳弦、跨度、速度、音色、空弦和改动。保存后展开「左手指法与修改理由」，选择小节，取消「只看改动」即可查看整段指号。报告中弦号 1 为最低音弦。按 Q 在本次优化前后切换。撤销按版本进行，恢复小节仅影响当前音轨。

```sh
npm run --silent tab -- analyze song.gp --track all --out preview.json
npm run --silent tab -- optimize song.gp --track 0,1 --bars 16-32 --options practice.json --out rock.gp --report rock.gp.json
npm run --silent tab -- validate song.gp rock.gp --track 0,1 --bars 16-32 --patterns
```

`--track all` 根据音色、轨名和弦乐谱表识别电吉他，排除常见的贝斯、鼓、人声及原声吉他。先核对 tracks，命名不明确时用逗号列出轨号。多轨报告按 optimization.tracks 分组。默认 J-Rock，J-Pop 加强音色连续性，Anime Rock 加强快奏时的移动代价。难度是基于速度和动作估算的相对分数，越低越容易。左手指号保存在报告中，GP 保留已有的手指标记，只改变经过验证的弦品。

[技能目录](skills/guitar-fingering-optimizer/SKILL.md) 内含独立 Node CLI、优化器、验证器、三档预设与测试。工作站和 Skill 共享这里的代码。安装到其他机器时将该目录复制到 `~/.codex/skills/guitar-fingering-optimizer`，在复制后的目录运行 `npm ci` 和 `npm test`。在 Codex 新会话输入「用 $guitar-fingering-optimizer 优化这首歌的主音吉他 16–32 小节，保留推弦，尽可能在四品内演奏」。Codex 读取模型、分析乐句、设置分段参数，Node 本地计算和校验。应用按钮可直接运行确定性优化。

- [参数、乐句 JSON 和评分](skills/guitar-fingering-optimizer/references/parameters.md)
- [五个参考实现与依赖许可记录](skills/guitar-fingering-optimizer/references/research.md)

### 整段扫弦和重复 riff

连续扫同一和弦时，整段沿用一个指型。选区只覆盖一部分、奏法受保护或没有可共用的指型时整段保留。重复 riff 先按完整小节匹配，再识别至少四个有音拍位的重复片段，根据各处的前后文共同选择弦品和建议把位。想统一全曲时请一次选择「全曲」。不同节奏、移调或变奏可能分开处理。

优化报告展开「连续扫弦与重复 riff」可跳到各次出现的位置。GP7 导出后会重新检查分组。独立 CLI 复核用 validate 加 --patterns 和相同范围。

### 优化与验证边界

- 每条 staff 按调弦、变调夹和移调枚举同音位置。和弦内使用不同弦，限制按弦跨度，估计横按与用指数量。每个拍位最多保留 48 个低成本组合及合法原指法，搜索最多保留 32 条候选路径。计算时参考选区前后各最多 7 个拍位，报告只统计选区。
- 默认优先小跨度。span 为 3 时，食指至小指可覆盖第 9 至 12 品。乐句跨度取最近最多 8 个有音符的拍位中最高与最低按弦品位之差，跨小节，时间窗口为四个四分音符。二分音符或更长的音结束后重新计算窗口，长休止（至少一个四分音符）也会重置手位。空弦不占品位且不会让换把距离归零。和弦跨度只计算同时发音的音符。
- 换把距离根据可行的食指位置区间估算。同一把位内换手指不计换把，超出舒适跨度的连续音会增加成本。跨弦距离使用各目标音到上一组最近弦的距离均值之和。综合成本还包括目标把位、空弦、跨度和变化代价。算法确定性可复现，不保证全局最优或适合每双手。
- 无解、组合过多、特殊技巧、和弦图、同一谱表的重叠声部等情况采用保守策略。保留原指法的音可能超出所设范围。不同谱表独立优化。analysis 结果用于辅助人工复核，无法证明人体工学可行性或真实音色等价。
- 使用 [官方 GP7 导出器](https://docs.alphatab.net/docs/guides/exporter) 写出再重读。优化必须同时通过与输入及预期模型的校验，检查轨道、调弦、变调夹、拍号、速度、节拍起点、时值、逐拍音高多重集、主要技巧和 alphaTab 生成的 MIDI 音符开关与控制事件。验证失败拒绝写出。明细列出弦品及拍位时长变化。附加文字和元数据有单独警告。
- 验证以 alphaTab 能读出的内容为限。GP8 专属功能、版面、嵌入资源和未映射的演奏信息可能在读取或转成 GP7 时丢失。成功验证不保证与原始文件逐字段相同。保留原件用于复查。
- CLI 通过 JSON 和结构化编辑操作提供未来模型接入点。网页和 CLI 不请求外部模型。合并音轨和旋律改编需要 Codex 按具体要求操作 Score 并单独验证。没有实现原曲同步或自动单吉他改编。

## 开发与测试

```sh
npm run dev
npm test
npm run e2e
npm run build
npm run preview
```

- npm test 使用 Node 测试运行器。自带测试通过 alphaTab 从短小练习曲生成 GP7 二进制文件并重新读入。把实际文件复制到 .local/song.gp 即会附加真实文件测试，也可通过 GP_FILE 指定。默认取第 0 轨为吉他。
- npm run e2e 使用本机 Chrome 和隔离的 .local/e2e-* 谱库，端口 5199。使用 Playwright 的 Chromium 时先执行 npx playwright install chromium，再设置环境变量 CHROMIUM=1。存在 .local/song.gp 时会运行针对本次五轨样本的验收。其他歌曲或干净环境可设置 FIXTURE_ONLY=1 使用生成的测试谱。
- 构建输出在 dist。使用 preview 或 dev 启动，单独托管 dist 缺少本地谱库 API。[Vite 插件](https://docs.alphatab.net/docs/getting-started/installation-vite) 在启动和构建时生成 public/font 和 public/soundfont。
- src/player.tsx 封装 alphaTab 浏览器实例。src/score.ts 负责模型和校验，src/optimizer.ts 负责候选和搜索，src/revision.ts 负责编辑、恢复与写出前检查，src/library.ts 提供本地 API，src/cli.ts 是无浏览器入口。
