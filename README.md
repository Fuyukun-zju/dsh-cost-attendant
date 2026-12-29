# dsh-cost-attendant

> 兼容性：`engines.dsh` 支持 DSH 0.2.2-rc.5（0.2.x）与 DSH 0.4.0-rc.1（0.4.x）。0.4 起桌面/Web 客户端运行 React 19、`connection` 服务不再提供 `requestRejection()`（改为 `webServer` 路由默认鉴权并把已认证的 `peer` 作为处理函数第三个参数传入），本插件同时保留旧版 `requestRejection()` 检查和 0.4 的 `peer`/`admit()` 兼容路径；Client 侧仅使用当前版本仍然保留的 `slots`、`configForms`、`sessions`、`settings.section`、`conversation.chat.turnTail` 接口，不依赖任何 React 18 专用 API。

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
- 子智能体与父回合共用同一份价格表；面板底部的内联改价区改的是父回合主模型在当前来源下的自定义单价，官方默认价保留不变；若子智能体用了未配置单价的其他模型，会显示「子智能体部分未计价」。

## 按来源统计与自定义单价（设置 → 花费统计）

- 新增 `settings.section` 设置页「花费统计」：Host 侧通过 `sessionQuery` 只读扫描本机全部会话日志，按 API 来源（`provider`）与模型汇总四类 token（未缓存输入 / 缓存命中 / 缓存写入 / 输出）、样本数、会话数与估算花费；首次扫描在后台进行，设置页会显示进度并自动刷新。
- **缓存与增量刷新**：每个会话的折叠样本按持久化版本号（`sessionPersistence` 的 revision）缓存在内存并落盘到 `~/.dsh/cost-attendant/usage-cache.json`。之后**打开设置页直接显示缓存结果，不重新扫描**（DSH 重启后也直接读盘缓存）；点「刷新统计」才会校验各会话 revision，只重新读取新增、变化或仍在本进程活跃（live）的会话，未变化的历史会话跳过；改价或保存价格只重算已有样本，不重读会话日志。首次安装/无缓存时会先全量扫描一次。
- **价格规则**：价格表中 `provider: ''` 的条目是官方默认价，对所有来源生效；每个来源默认套用官方默认价。需要时可在设置页为某个来源的某个模型设置自定义单价（写入 `provider: '<来源>'` 的条目），其他来源和官方默认价不受影响；也可以随时点「恢复官方价」或选择「跟随官方默认价」并保存，删除该来源的自定义条目。
- **DeepSeek Flash 全版本同价**：`deepseek-flash`、`deepseek-v4.1-flash-1214`、`deepseek-v4.1-flash-1017`、`deepseek-v4.1-flash-free`、`deepseek-v4-flash-0731` 以及后续 `deepseek-v?-flash-*` 版本自动回退到同一份 DeepSeek Flash 官方价（输入 1 / 缓存命中 0.02 / 输出 4 元每百万 tokens）并共用高峰规则（工作日 09:00–12:00、14:00–18:00 时输入/缓存/输出均 ×2，其余时段按低谷价 ×1）；按回合结束时刻（UTC+8）判定高峰。`deepseek-v4-pro` 等 Pro 型号不在此列，需单独配置单价。
- **历史内部代理来源归并**：`native-video`（原本地视频理解代理，配置为 `http://127.0.0.1:8799` 转发到 `https://tokenrhythm.studio`，使用 `JIYUANLVDONG_API_KEY`）和 `modlens-jiyuanlvdong`（其响应里 `provider` 即 `jiyuanlvdong`）在统计与每轮花费中均按 `jiyuanlvdong`（基元律动）归并计费，并使用基元律动名下的自定义单价。
- 估算花费在 Host 侧按当前价格表（含 DeepSeek 模型的时段规则）逐条样本计算；未配置单价的模型只统计 token 并在 UI 中标为「未配置单价」，不会静默按 0 计费。
- 历史花费不会丢失：每轮花费面板与来源统计共用同一份价格表；修改任何来源的单价后，所有回合和统计结果都会按新价重算。
- 设置页只请求本插件在本机注册的同源接口 `/cost-attendant/api/stats`（`webServer` prefix route，受 `connection` 同源校验保护），不访问外部网络、不调用模型、不读取或上传凭据。
