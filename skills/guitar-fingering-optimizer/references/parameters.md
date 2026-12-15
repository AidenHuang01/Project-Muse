# 演奏意图

可直接使用 config/lead.json 或 config/rhythm.json，也可创建下面这样的 JSON。小节须存在，乐句限定在同一个已选轨内且同轨不得重叠。局部参数覆盖全局值。不要为未知段落编造技巧或歌曲结构。

```json
{
  "difficulty": "intermediate",
  "style": "anime-rock",
  "role": "auto",
  "span": 3,
  "speed": 1.4,
  "phrases": [
    {"track": 0, "from": 16, "to": 19, "label": "副歌快速上行", "target": 9, "role": "lead", "open": false},
    {"track": 0, "from": 20, "to": 20, "label": "保留推弦收尾", "lock": true}
  ]
}
```

| 参数 | 含义 |
|---|---|
| difficulty | beginner、intermediate、advanced。实际预设见 config/presets.json，单项显式值优先 |
| role | auto 按轨名，lead 偏好快速旋律的音色连贯，rhythm 加强扫弦相邻性 |
| style | j-pop 强调音色，j-rock 提高节奏轨换弦成本，anime-rock 加强快速音群换把成本。这些是可调偏好 |
| min / max | 可用候选品位闭区间 0 至 36。min 大于 0 排除空弦 |
| span | 同时按弦的最大品差。连续乐句使用软惩罚。默认 3，覆盖四品 |
| target / avoidHigh | 目标品位偏好和回避 12 品以上的额外代价 |
| keep / change | 保持原弦的偏好与权重 |
| open / openWeight | 优先空弦与空弦奖励或代价权重 |
| shift / cross / skip | 预计换把距离、换弦距离和跨越中间弦的二次惩罚 |
| stretch / speed / timbre | 和弦与连续伸展、快奏下的动作、换弦与空弦的音色差异估计 |
| phrases | 每项需 track、from、to、label，可选 lock、role、style、target、open |

权重为 0 至 100。使用 0 可关闭相应偏好。风格和音色基于经验权重，无法分析真实拾音器音色。速度按谱面 BPM、拍位间隔与变速点估算。长音降低跳弦成本，足够长的休止重置把位。搜索保留 32 条路径，检查选区外上下文。有限束宽不保证数学全局最优。

难度为 0–100 的相对估计，越低越容易。每个有音拍位累加换把、换弦、跳弦、滚动跨度、和弦跨度、横按和指头数量的负担，再按速度放大。平均负担 E 映射为 100E/(10+E)。换把受 span 影响。比较同一段、同一套参数。综合成本还包含风格与原弦偏好。

guide 中 moved 表示弦品改变，before/after 有 string、fret、position（食指把位）和 finger（0 拇指，1–4 食指至小指，null 空弦或没有安全建议）。通过回溯确定可行把位，按品位顺序在四指中选择接近一品一指的组合，横按不得压住应响的空弦或较低品。已有手指、击勾弦、推弦、滑音、泛音、连音线、延音、掌根制音、重叠声部与和弦图等采取保守锁定。查看 skipped 与 warnings。无解时原指法可能超出范围。

验证以 alphaTab 可读的模型和生成的 MIDI 事件为限。格式转换可能丢失版式、文字、音源、嵌入媒体或未支持的 GP 特性。保留原始输入。
