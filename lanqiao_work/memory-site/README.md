# 蓝桥杯模板记忆站

这是一个纯静态网页，围绕你的 STC15 蓝桥杯模板做了这些功能：

- 按模块拆开模板，方便一块一块背
- 每块都有主线、易错点、口诀、建议默写版代码
- 提供抽认卡练习
- 提供填空默写练习
- 提供 7 天背模板计划和打卡

## 本地打开

直接打开这个文件就能用：

`D:\codex\lanqiao_work\memory-site\index.html`

## 部署到 GitHub Pages

仓库里已经准备好了 GitHub Actions 工作流：

`D:\codex\.github\workflows\deploy-memory-site.yml`

它会把这个目录自动部署成网页：

`lanqiao_work/memory-site`

### 你需要做的事

1. 在 GitHub 上新建一个仓库。
2. 把当前 `D:\codex` 这个仓库推到 GitHub。
3. 默认分支最好叫 `main`。如果你现在是别的分支名，可以改成 `main`，或者把工作流里的 `main` 改成你的实际分支名。
4. 打开 GitHub 仓库页面。
5. 进入 `Settings -> Pages`。
6. 在 `Build and deployment` 里把 `Source` 设成 `GitHub Actions`。
7. 回到仓库的 `Actions` 页面，等待 `Deploy Memory Site` 跑完。
8. 成功后会得到一个网址，通常像这样：
   `https://你的用户名.github.io/你的仓库名/`

### 工作流什么时候触发

- 当你修改 `lanqiao_work/memory-site` 里的文件并 push 到 `main`
- 或者你也可以在 GitHub 的 `Actions` 页面手动点 `Run workflow`

### 如果你想改网站内容

直接改下面这些文件再 push：

- `D:\codex\lanqiao_work\memory-site\index.html`
- `D:\codex\lanqiao_work\memory-site\styles.css`
- `D:\codex\lanqiao_work\memory-site\app.js`

## 后续可继续增强

- 更多填空题
- 逐行隐藏代码模式
- 错题本
- 真正按日期提醒的背诵计划
