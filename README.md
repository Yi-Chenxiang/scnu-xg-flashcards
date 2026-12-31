# 华南师范大学（汕尾校区）· 习概 2026 秋冲刺台

面向 **2027 年 1 月 4 日闭卷考试** 的离线优先 PWA。内容来自：

- 4 套《习近平新时代中国特色社会主义思想概论》期末真题（2023–2024 A/B、2024–2025 A、2025–2026 A）
- 老师提供的《思政课1》2026 年秋季复习提纲（含知识点，32 个必背点）
- 每套真题卷末的参考答案

> 非官方学习工具，仅供个人复习使用。答案按原卷参考答案整理；主观题答案为得分点归纳，不是阅卷标准。

## 功能

- **试卷**：100 分制总览，单选 30 / 多选 20 / 辨析 20 / 材料 30；按题型、专题、试卷筛选；显示错题。
- **翻卡**：32 张提纲必背卡 + 16 张秒杀速配卡 + 错题卡。点击翻面，支持空格、方向键、1/2 快捷键，手机左右滑动。没记住的卡片会回流。
- **刷题**：176 道结构化真题（120 单、40 多、8 辨析、8 材料）。单选点选即判，多选提交后判，主观题对照参考答案自评。
- **模考**：4 套历年原卷 + 1 套智能模拟卷。120 分钟计时，客观题自动判分，主观题输入自评分数后汇总。
- **离线 PWA**：安装到手机/电脑桌面；核心静态资源缓存后离线可用。
- **进度**：题目、卡片、错题、模考成绩保存在浏览器 `localStorage`。
- **原始资料**：`source-materials/` 下有用户提供的 4 套 PDF 原卷，页面中可打开。

## 本地运行

```powershell
cd C:\Users\16510\Documents\deepseek-harness\default-workspace\scnu-xg-pwa
python -m http.server 8788 --bind 127.0.0.1
```

浏览器打开 `http://127.0.0.1:8788/`。PWA 安装与 Service Worker 需要 `http://` 或 `https://`，直接双击 `index.html` 也能做题，但离线安装不可用。

## 部署到 GitHub Pages

1. 在 GitHub 新建一个名为 `scnu-xg-flashcards` 的公开仓库（或任意名字）。
2. 将本目录全部文件推到仓库默认分支（`main`）。
3. Settings → Pages → Build and deployment → Source 选 `Deploy from a branch`，Branch 选 `main` / `/(root)`，保存。
4. 等待 Actions 完成后，链接为：

```text
https://<你的 GitHub 用户名>.github.io/<仓库名>/
```

仓库已包含 `.nojekyll`，无需额外构建。

也可以使用仓库里的发布脚本（需要自己在本地完成 GitHub 授权）：

```powershell
# 授权后脚本会读取当前 GitHub 账号并创建公开仓库
$env:GITHUB_REPO = "scnu-xg-flashcards"
# 不要在聊天里发送 token；只在本地终端设置
$env:GITHUB_TOKEN = "<你的 token>"
node scripts/deploy-github.mjs
```

脚本不会覆盖已有非空仓库，除非显式设置 `REPLACE_EXISTING=1`。

## 数据结构

- `data/meta.js`：学校、考试日期、100 分题型规则。
- `data/outline.js`：32 个提纲正文。
- `data/cards.js`：32 张提纲卡 + 16 张速配卡。
- `data/papers/*.js`：4 套真题的结构化题干、选项、原卷答案和参考答案。
- `app.js` / `styles.css`：页面逻辑与样式，无框架、无构建步骤。

## 界面参考

整体交互参考了 [nuki019/xg-flashcards-pwa](https://github.com/nuki019/xg-flashcards-pwa) 的“试卷 / 翻卡 / 刷题 / 模考”结构；本仓库按华南师大汕尾校区的 100 分制四题型重新制作了页面、题库和模考逻辑。

## 隐私与边界

- 所有题库、进度都保存在本地浏览器，没有后端、没有账号系统，不会自动上传你的学习记录。
- 页面没有接入 AI 阅卷服务；主观题采用“对照参考答案自评”。
- 原卷 PDF 来自你提供的文件，公开展示前请确认学校资料的使用范围。
