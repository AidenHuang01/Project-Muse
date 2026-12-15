# 参考实现与许可记录

按下列提交核对仓库、源文件与许可文本。本项目沿用 Muse 的 alphaTab 模型和 Beam Search，独立编写改进逻辑。没有复制这五个项目的实现、规则库、测试数据或资源，也没有把它们加入依赖。

| 参考资料 | 许可依据 | 应用到本项目的思路 |
|---|---|---|
| [To-Sheet-Music-Skill 的谱面审核](https://github.com/kiri603/To-Sheet-Music-Skill/blob/8776444b1ca002aa64790cf55868e6d985493cf1/scripts/score_tools.py) 和 [保真度检查](https://github.com/kiri603/To-Sheet-Music-Skill/blob/8776444b1ca002aa64790cf55868e6d985493cf1/scripts/fidelity_audit.py) | [MIT](https://github.com/kiri603/To-Sheet-Music-Skill/blob/8776444b1ca002aa64790cf55868e6d985493cf1/LICENSE) | 把难度评估和音乐一致性拆开。导出前后用哈希绑定报告，并核验实际改动集合 |
| [fretpath 的指型路径搜索](https://github.com/knoguchi/fretpath/blob/5e4fb42ae88fb480fd090e6b65a8d5954caac232/fingering_core.js) | [GPL v3](https://github.com/knoguchi/fretpath/blob/5e4fb42ae88fb480fd090e6b65a8d5954caac232/LICENSE) | 研究 Viterbi 的指型和把位联合状态。Muse 维护食指可行区间、短期跨度和路径回溯 |
| [gtrsnipe 的事件映射](https://github.com/scottvr/gtrsnipe/blob/a1326f75845f11d78a742ae51c648d045d207281/gtrsnipe/guitar/mapper.py) | [PolyForm Noncommercial 1.0.0](https://github.com/scottvr/gtrsnipe/blob/a1326f75845f11d78a742ae51c648d045d207281/LICENSE.md) 与 [单独的商业条款](https://github.com/scottvr/gtrsnipe/blob/a1326f75845f11d78a742ae51c648d045d207281/LICENSE-COMMERCIAL.md) | 注意可移动的时间和无解和弦。保留特殊奏法，跳过不安全位置，不推测或新添奏法 |
| [AI-Musician-Skills 的吉他流程](https://github.com/jassary08/AI-Musician-Skills/blob/d6982da274b811ffbbc34cd2a5157489c91a6835/guitar-arrange-skill/SKILL.md) 与 [规则校验](https://github.com/jassary08/AI-Musician-Skills/blob/d6982da274b811ffbbc34cd2a5157489c91a6835/guitar-arrange-skill/scripts/validate_rules.py) | [MIT](https://github.com/jassary08/AI-Musician-Skills/blob/d6982da274b811ffbbc34cd2a5157489c91a6835/LICENSE) | Codex 提炼演奏意图，程序验证参数并执行。禁止移调、改和弦和调整变调夹 |
| [midi2tab 的和弦候选与序列规划](https://github.com/stephenmthomas/midi2tab/blob/0e97f93096a7f51ea0b7ebcf52e34c3189a7889a/index.html#L498-L525) | [README 内 MIT](https://github.com/stephenmthomas/midi2tab/blob/0e97f93096a7f51ea0b7ebcf52e34c3189a7889a/README.md#mit-license) | 先筛选合法指型，再做跨拍搜索。禁止丢弃不易安排的音或以 MIDI 取代 GP 模型 |

## 依赖检查

独立技能锁文件只引入与主工程同版本的 [alphaTab 1.9.0](https://www.npmjs.com/package/@coderline/alphatab/v/1.9.0) 和 [tsx 4.23.16](https://www.npmjs.com/package/tsx/v/4.23.16) 及其传递依赖。alphaTab 为 MPL-2.0，tsx 和该锁文件其余包标注 MIT。未修改 alphaTab 源文件。项目沿用 alphaTab 官方 GP7 导出器。

根目录锁文件的第三方条目也已按包核对 license 字段。包含 MIT、ISC、BSD-3-Clause、Apache-2.0、MPL-2.0（alphaTab 和 Vite 插件）、OFL-1.1（Geist 字体）和 CC-BY-4.0（caniuse-lite 数据）。没有新增 Web 依赖。此清单针对代码依赖。分发应用时仍须保留相应声明并单独核对附带的音源、字体、用户乐谱等资源。
