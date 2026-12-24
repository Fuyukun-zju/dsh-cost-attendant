# 发布到 DSH 插件市场

npm 包名：`dsh-cost-attendant`（已确认 npm 上未被占用）。
Cordis 条目 id / 设置命名空间：`cost-attendant`（避免与社区已有插件 `dsh-turn-price` 的 `turn-cost` 冲突）。

## 只剩这三步需要你亲自做

1. 登录 npm 并发布：

   ```powershell
   npm login
   npm publish --access public
   ```

2. 在 GitHub 网页新建一个空仓库（例如 `dsh-cost-attendant`），然后把本目录推上去：
   本目录已初始化好 git 并生成了首个提交；填入你的 GitHub 用户名后执行：

   ```powershell
   git remote add origin https://github.com/<你的GitHub用户名>/dsh-cost-attendant.git
   git push -u origin main
   ```

   可选：在 `package.json` 里补上 `repository` / `homepage` 字段后再提交一次，便于市场展示仓库链接。

3. 向 `awesome-dsh-plugin/awesome-dsh-plugin` 提 PR，在 README 的「Usage & Billing」分类下加一行：

   ```markdown
   - [<你的GitHub用户名>/dsh-cost-attendant](https://github.com/<你的GitHub用户名>/dsh-cost-attendant) - 每轮回复下方显示估算花费（主会话 + 子智能体），展开可看 token 明细并内联选预设/改价，价格表持久化到 profile。
   ```

   合并后 dsh-market 与官方 Discover 索引会在约一天内自动收录。

## 已替你完成的准备

- 唯一化的包名、条目 id 与插槽 id：`dsh-cost-attendant` / `cost-attendant`；`lib/client.js` 的 `SETTINGS_NS` 已同步改为 `cost-attendant`。
- `LICENSE`（MIT）、`README.md`（含安装说明与已知限制）、`icon.svg`、`locale/zh.json`、`locale/en.json`。
- `cordis.patch.yml`、`package.json`（`dsh.bundle.patch`、`dsh.client`、`exports`、`files`、`engines.dsh`、keywords、check 脚本）。
- 本地 git 仓库与首个提交。
