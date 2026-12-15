---
name: guitar-fingering-optimizer
description: Optimize existing Guitar Pro electric guitar tabs for playable left-hand positions, small stretches and string crossings, including J-Pop, J-Rock and Anime Rock lead or rhythm. Use for 吉他指法优化、统一重复 riff、整段扫弦、缩小跨度、换把、指定小节重排弦品、练习指号 and verifying same-music GP exports. Contains a local alphaTab CLI, search, validator, presets and tests.
---

# Guitar Fingering Optimizer

在原有谱面上优化左手。保留曲速、调弦、变调夹、轨道、声部、所有音高、发声时刻、时值、和弦和技巧。保留原文件及已有手指标注。不要转调、补音、重新编配或使用 edit、export、--adapt 绕过验证。

## 连续扫弦和重复 riff

- 同一和弦连续扫弦要么整段同一按法，要么整段保留。先检查选区两侧，跨小节时把完整扫弦纳入用户允许的范围。范围切断扫弦时保留，不主动扩大编辑范围。
- 先扫描同轨的 patterns 并核对同一 riff 的所有出现位置。处理全曲时只运行一次全轨搜索，避免将每次出现分开优化。局部修改只统一选区内的重复。注意变奏尾音、延音线和滑音。遇到不同受保护指法造成的冲突，报告小节和原因。
- 优先检查 patterns 中的 shared、kept、conflict 和 guide 中对应的弦品与手指。最佳方案需兼顾每次进入、离开乐句的成本，原谱第一遍不一定最合适。相同音高但不同节奏不强制同一指法。修复已分裂的旧版时，同时用初始原谱核验音乐内容。
- 用 `validate 原谱.gp 新谱.gp --track all --patterns` 检查扫弦和 riff 一致性。针对局部优化使用与优化相同的轨号和小节范围。

## 运行

在 Muse 工作区根目录用 `npm run --silent tab --` 加下方命令。其他目录将前缀换为 `npm --prefix "<本技能目录>" run --silent tab --`，所有输入输出使用绝对路径。Windows 可用 npm.cmd。Node 22.12+。首次缺依赖时在技能目录运行 `npm ci`。在该目录运行 `npm test` 自检。无需浏览器或网络模型。

1. 运行 `inspect song.gp`、`tracks song.gp`。核对目标版本、主音与节奏轨、定弦、移调和变调夹。轨、谱表、声部、拍位和音符从 0 开始，小节从 1 开始，范围含两端。**alphaTab 弦 1 是最低音弦**。向吉他手报告时注明弦号方向，或用总弦数 + 1 减去内部弦号换成常规编号。
2. 运行 `read song.gp --track 0 --bars 15-33 --text` 读含前后小节的短片段。省略 --text 可取带技巧、和弦和连线的结构化数据。长曲分段读取，先用 analyze 定位跨度与技巧警告。禁止从截图推断弦品。
3. 由 Codex 判断乐句和音色需求。主奏快速上行优先相邻四品和下一处固定推弦的落点，节奏吉他关注重复扫弦、制音、八度与开放和弦。将决定写入新的本地 JSON，参见 [参数和乐句](references/parameters.md)。对不宜移动的标志性乐句用 lock。让确定性程序选择具体音位和手指。
4. `analyze song.gp --track 0 --bars 16-32 --options intent.json --out preview.json` 试算。省略 --bars 处理整轨，--track 0,1 同时处理两轨，--track all 自动识别电吉他，先核对范围。检查 before、after、guide、warnings、skipped。对比相同配置下的难度、跨度、跳弦和换把，查看得失。若成本升高，检查是否源于原谱指法分裂。用户要求统一时，报告一致性和移动成本的取舍。
5. 用户要求实际优化时运行 `optimize song.gp --track 0 --bars 16-32 --options intent.json --out take.gp --report take.gp.json`。使用全新文件名。Muse 谱库内放在与输入相同的曲目目录，避免以 original. 命名。报告按文件哈希匹配，网页可一键切换。仅分析时不写 GP。
6. 必须检查退出码为 0、accepted、roundtrip.valid、validation.valid 都为 true，再独立运行 `validate song.gp take.gp --track 0 --bars 16-32 --patterns` 核验同一选区。用 `diff song.gp take.gp` 检查实际变化。退出码 2 表示音乐一致性或范围校验失败，1 表示命令错误。失败时不交付为成功优化，报告具体错误。多轨结果在 optimization.tracks 内。
7. 汇报文件、范围、评分变化、弦品与指号例子、取舍、无法安全处理的位置和格式警告。指号在报告中，GP7 只写弦品。提醒用户试听或实弹转换最难的小节。禁止上传私人谱面。

算法依据及许可记录见 [项目调研](references/research.md)。
