# 发布到 DSH 插件市场

npm 包名：`dsh-cost-attendant`（已确认 npm 上未被占用）。
Cordis 条目 id / 设置命名空间：`cost-attendant`（避免与社区已有插件 `dsh-turn-price` 的 `turn-cost` 冲突）。

## 只剩这三步需要你亲自做

1. 登录 npm 并发布：

   ```powershell
   npm login
   npm publish --access public
   ```

2. 仓库已就位：<https://github.com/Fuyukun-zju/dsh-cost-attendant>（`package.json` 的 `repository` / `homepage` / `bugs` 已填好，`origin` 已设置并推送 `main`）。

3. 向 `awesome-dsh-plugin/awesome-dsh-plugin` 提 PR，在 README 的「Usage & Billing」分类下加一行：

   ```markdown
   - [Fuyukun-zju/dsh-cost-attendant](https://github.com/Fuyukun-zju/dsh-cost-attendant) - 每轮回复下方显示估算花费（主会话 + 子智能体），展开可看 token 明细并内联选预设/改价，价格表持久化到 profile。
   ```

   合并后 dsh-market 与官方 Discover 索引会在约一天内自动收录。

## 已替你完成的准备

- 唯一化的包名、条目 id 与插槽 id：`dsh-cost-attendant` / `cost-attendant`；`lib/client.js` 的 `SETTINGS_NS` 已同步改为 `cost-attendant`。
- `LICENSE`（MIT）、`README.md`（含安装说明与已知限制）、`icon.svg`、`locale/zh.json`、`locale/en.json`。
- `cordis.patch.yml`、`package.json`（`dsh.bundle.patch`、`dsh.client`、`exports`、`files`、`engines.dsh`、keywords、check 脚本）。
- 本地 git 仓库与首个提交。
