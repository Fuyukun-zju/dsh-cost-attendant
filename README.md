# dsh-cost-attendant

DeepSeek Harness 0.2.2-rc.5 的「每轮花费」插件。

## 安装

```sh
dsh plugin add dsh-cost-attendant
```

或在 DSH「插件 → 添加插件」中填入包名 `dsh-cost-attendant`（或本地目录路径）。安装后重启 DSH；价格表保存在 profile 的 `cordis.patch.yml` 中 `id: cost-attendant` 条目的 `config.models`，可在展开的费用面板底部内联修改。

- 在每轮已完成的助手回复下方显示一行「本轮花费 ¥x.xxxx ▼」（金额为估算，不是账单）。
- 点击展开：模型（provider / model）、计费时刻、token 来源说明、未缓存输入 / 缓存命中 / 缓存写入 / 输出四类 token 的 tokens、单价、金额与合计。
- 展开面板底部可直接选择价格预设（DeepSeek Flash 官方价 / DeepSeek Flash 高峰价 / Qwen4-Max / Kimi K3.1 Pro / GLM-5.4 / MiniMax-M4 / 自定义）、填写输入/缓存命中/输出价格并「保存并重算」。
- 未配置单价的模型显示「本轮花费 未配置单价 ▼」，展开后可填价保存。
- 只使用 `conversation.chat.turnTail` 插槽；不向 `conversation.composer.dock` 注入任何内容，不改动输入框下方的原生 Token 统计行。
- 不调用模型、不发外部网络请求、不额外消耗 token；只读取本机会话事件投影（子智能体用量通过本机会话投影读取）。
- 会自动计入本轮派生的子智能体（含后代）会话中已经产生的模型用量，并在明细里单独列出每个子智能体会话的模型、四类 token 和金额。
- 价格表持久化到 profile 的 `cordis.patch.yml` 中 `cost-attendant` 条目的 `config.models`。

## 默认价格（元 / 每百万 tokens：输入 / 缓存命中 / 输出）

| 模型 | 输入 | 缓存命中 | 输出 | 备注 |
|---|---:|---:|---:|---|
| deepseek-flash | 1 | 0.02 | 4 | 工作日 9:00–12:00、14:00–18:00 高峰 ×2 |
| deepseek-v4.1-flash-1214 | 1 | 0.02 | 4 | 同 DeepSeek 官方价，高峰 ×2 |
| qwen4-max | 10 | 0.5 | 30 | |
| kimi-k3.1-pro | 13 | 1.3 | 68 | |
| glm-5.4 | 8 | 2 | 28 | |
| MiniMax/MiniMax-M4 | 5 | 0.5 | 20 | |

缓存写入默认按 0 计费。

## 已知限制

- 金额是估算，不是账单；实际费用以服务商账单为准。
- 缓存写入默认 0（价格表未提供该项输入）。
- 只累加会话事件中每步 `assistant-step` 的 usage；缺失 `cacheReadTokens` / `cacheWriteTokens` 记 0，缺失 `totalTokens` 不影响；整轮一个样本都没有时不显示金额。
- 被中断的轮次尽量显示已经产生的 usage。
- 同一轮经过多个模型路由时按各路由分别计价并汇总；面板会列出多个路由。
- 峰谷规则按「回合结束时刻」（UTC+8）判定，不按每个 token 的实际产生时刻拆分。
- 未产生 `assistant/message` 的失败/重试尝试可能没有 usage 样本，因此不计入。
- 子智能体：只统计有本机会话记录的本地子智能体（external / 无本地会话的子代理无法统计）；子智能体更后续的续聊轮次也会归到创建它的父回合；最多读取 64 个子会话、深度 5 层，超出会截断并在面板标注。
- 子智能体与父回合共用同一份价格表；面板底部的内联改价区改的是父回合主模型的单价，若子智能体用了未配置单价的其他模型，会显示「子智能体部分未计价」。
