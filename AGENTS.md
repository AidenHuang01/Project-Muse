# 本地乐谱工作流程

在仓库根目录运行 npm ci。Node 22.12+，Windows 可使用 npm.cmd。所有命令独立于浏览器。用 npm run --silent tab -- 避免 npm 标头污染标准输出。路径带空格时加引号。

1. 找到用户指定的文件。网页谱库位于 .library/<id>/，info.json 含曲名，original.* 是不可覆盖的原件。修改从当前指定版本开始，输出到同目录全新文件名。不要提交、上传或清理用户乐谱。
2. 先运行 npm run tab -- inspect "song.gp" 和 npm run tab -- tracks "song.gp"。识别吉他、调弦、变调夹、移调和打击乐。音轨、staff、voice、beat、note 从 0 开始，小节从 1 开始且包含两端。alphaTab 弦号 1 是最低音弦，tuning 数组从高到低，空弦是 0 品。pitch 是实际 MIDI 音高，包含变调夹和移调。tick 是谱面绝对播放位置，length 是播放时值，duration 是记谱分母。
3. npm run tab -- read song.gp --track 0 --bars 16-32 --text 可速览。去掉 --text 得到 JSON，检查多声部、和弦和技巧。读取相邻小节确认过渡。不要从截图猜音符。需要完整模型时运行 npm run tab -- model song.gp --out score.json。用 src/score.ts 的 parse、json 和 alphaTab model API 维护对象引用。摘录只用于分析。
4. 修改文件为按顺序执行的 JSON 数组，例如 [{"op":"move","track":0,"staff":0,"bar":16,"voice":0,"beat":0,"note":0,"string":3,"fret":5}]。move 要同时给弦和品，add 同样指定弦品，delete 指明音符，duration 给 duration 数字，作用于整个 beat。增删后注意索引变化。npm run tab -- edit song.gp ops.json --out revision.gp。默认必须通过等价验证。用户明确允许改编时才加 --adapt 或直接改完整模型。合并两轨时先依 tick 对齐，解决同时发音和持续音弦冲突，再用 alphaTab 模型增删轨并重建索引。单独说明舍弃的音和节奏变化。
5. npm run tab -- export score.json --out revision.gp 导出完整模型。export 只与输入模型比较，手工修改后务必再运行 npm run tab -- diff song.gp revision.gp 和 npm run tab -- validate song.gp revision.gp。退出码 2 表示检测到不一致，1 表示执行失败。before 和 after 依次是弦号、品位、音高。未经授权禁止将改变音乐内容的结果作为优化交付。
6. 对用户说明调整范围、参数、修改量、无法处理的原因、测试和听检建议。网页自动发现新 .gp 文件，选择历史固定版本后可在版本历史中切换。文件名不要以 original. 开头。

## 录音复盘

用 `.library/recordings/<id>/recording.json` 的 `recordedAt` 转换成本机时间定位录音。未连接播放器时，标题和 `bpm` 可能只是录音时打开的谱和转谱设置，不可据此判断演奏内容或速度。不要提交或上传录音和报告。复盘命令在项目根目录运行，不需要浏览器。

1. 用 `npm run --silent tab -- review "<录音目录>" --text` 读取整体密度。只在确定稳定等分时用 `--seconds 10-15 --subdivision 4` 等参数估算局部速度，说明每拍音数假设。
2. 对参考谱先做 inspect、tracks，再用 `npm run --silent tab -- review "<录音目录>" "song.gp" --track 0 --text`。无伴奏用 `--mode free` 自动定位，核对后可用 `--bars 20-24` 评估完整选区。跟谱时用 `--mode playback` 并按实际设备延迟选填 `--latency 60`。同目录 WAV 用于核实滑弦、推弦和部分八度误检。
3. 去掉 `--text` 输出结构化数据，`--out` 只能写新文件。关注 `warnings`、`comparison.reliable`、`bars`、`figures`、`events` 和 `extra`。引用时间和小节，让演奏者复听。不可用未检出数直接断言漏弹，不可把相对局部节奏的偏差解释成绝对抢拍或拖拍。记录里的 1 弦最细。

网页复盘记录在录音子目录的 reviews/*.json，最新时间戳优先。先核对 take、window、reference、options、comparison.mode 和 reliable，必要时根据用户指定的 GP 重算。逐音信息在 comparison.events，额外起音在 extra，逐拍速度在 beats，重复音型在 figures。命中率包含未检出与待核对的目标，不能用它直接判定演奏水平。不要上传或提交录音和复盘文件。

跟谱录音有多段时还要查看 comparison.segments，pass 是原始播放分段编号，切片后不重排。complete 只表示被录下的播放时钟是否覆盖了选区内的全部循环目标，不能据此判定弹对。完整循环的速度更适合做纵向比较。比较同一乐句前先核对版本、音轨、首尾 tick 和目标数。

## 指法优化

处理电吉他时参考 [guitar-fingering-optimizer](skills/guitar-fingering-optimizer/SKILL.md)。核心代码在技能的 scripts 下，src 下的 CLI、score 和 optimizer 入口直接复用它们。维护代码时保持已安装的本地技能与工作区版本同步。Codex 阅读乐句、声部和技巧后，以 [phrases 参数](skills/guitar-fingering-optimizer/references/parameters.md) 表达意图，优先标注要保护的乐句。禁止为优化使用 --adapt。

--track all 选择自动识别的电吉他，--track 0,1 可精确指定多个轨道。先检查 tracks。read 仍逐轨调用。多轨分析报告查看 tracks，导出报告查看 optimization.tracks。每轨 guide 给出逐音弦品、把位、手指及修改原因。对用户说明数字 1 指最低音弦，finger 1–4 表示食指到小指。新增指号仅作为报告建议，原始指号受保护。validate 可传相同 --track 和 --bars 核对改动范围。

连续扫弦必须统一整段指型或整段保留。重复 riff 优先一次覆盖全部出现的位置一起搜索，避免逐小节独立优化。核对 patterns、guide 与 skipped，尤其留意局部范围切断扫弦和技巧冲突。优化后用 validate 带相同 --track、--bars 和 --patterns 重新检查弦品一致性。

用户优先要求小跨度、方便左手演奏。默认使用 practice.json 的 span=3，尽量把连续旋律安排在相邻四品内。检查空弦两侧的实际按弦位置及前后小节，避免用空弦掩盖大幅换把。maxSpan 是选区内的滚动乐句跨度，maxChordSpan 是同时按弦的跨度。核对 warnings 中的超限位置，受保护的滑音、延音等应保留并说明原因。

先用 npm run tab -- analyze song.gp --track 0 --bars 16-32 --options practice.json 试算。analyze 不改文件。浏览 warnings 与 skipped，核对跨度、声部冲突、技巧及前后小节。优化用 npm run tab -- optimize song.gp --track 0 --bars 16-32 --options practice.json --out take.gp --report take.gp.json。报告与 GP 相邻且以 .gp.json 结尾时，网页按 SHA-256 检查是否匹配。省略 --bars 处理整轨。输出已存在会报错。严格检查命令退出码和 accepted，失败时查 roundtrip 和 validation，不要绕开验证。

参数文件是 UTF-8 JSON 对象，均可省略。difficulty 可选 beginner、intermediate、advanced。min 和 max 为闭区间品位，span 为按弦最大品距，target 为软目标。open 偏好空弦，avoidHigh 回避高把位，keep 尽量保留原弦。shift、cross、skip、change 分别是换把、换弦、跳弦和改变原指法的成本权重。比如集中在 5 至 9 品可用 {"min":5,"max":9,"target":7,"span":4,"keep":false,"cross":3}。超出范围且无解或技巧受保护的音须保留，报告给用户。与原谱比较同一组权重下的指标，勿跨权重直接比较总分。

改动逻辑后运行 npm test、npm run e2e 与 npm run build。保持用户 GP 和报告在 .library 或 .local 下，仅将无私人内容的源码和测试提交到仓库。每完成一个功能并验证通过后，单独创建一次 Git commit，只包含该功能相关改动。
