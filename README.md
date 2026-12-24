# Reel Diary

> 影视剧记录 · 记录想看、在看、看过的每一部

Reel Diary 是一个纯前端的影视剧记录网页：标记想看 / 在看 / 看过，海报墙浏览，观影统计与年度片单图。没有后端、没有账号，**所有数据只保存在你的浏览器本地（localStorage）**，部署到 GitHub Pages 即可免费使用。

## 预览

<p align="center">
  <img src="docs/screenshot-home-dark.png" width="260" alt="深色影院风海报墙主页">
  <img src="docs/screenshot-stats.png" width="260" alt="观影统计：片单海报条与年度最佳">
  <img src="docs/screenshot-annual.png" width="260" alt="年度片单图">
  <img src="docs/screenshot-home-light.png" width="260" alt="浅色模式主页">
</p>

<p align="center"><sub>深色影院风主页 · 观影统计 · 年度片单图 · 浅色模式（截图为演示数据）</sub></p>

## 功能

- **首页**：每日推荐（按你的高分口味挑 5 部，整幅剧照横幅自动轮播）+ 热门（今日 / 本周横向海报行）
- **标记管理**：想看 / 在看 / 看过，状态一键切换；在看是「正在追」剧照横幅轮播与类别卡片（手动滑剧照），看完一集 +1，追完自动标记看过；想看是编号清单，一键开始看
- **海报墙**：看过按最晚观看排列，类型（电影、电视剧、动漫、综艺）筛选，本地搜索片名与短评（首页搜索只过滤后面三页）
- **评分与记录**：五星评分、短评、集数进度、看完日期、备注；无海报时自动生成文字封面
- **TMDB 搜索添加**：填自己的免费 TMDB API Key 后，电影 / 电视剧交错搜索、分页查看更多，支持《片名》（年份）（电影）精准语法与导演名搜索；多季剧选季标记；详情页有剧照（可设为横幅）与获奖情况，海报不对可重新匹配
- **发现**：按题材、年份、评分、分级筛选找片
- **观影统计**：按年份看完部数、观影时长、平均评分、片单海报条、年度最佳 Top 5（带海报）、评分分布、最爱类型、每月分布（点月份看当月海报）
- **年度片单图**：一键生成 1080×1920 分享图，可自定义标题、拼贴海报、年度最佳顺序与成员，修改保存在本地；支持保存与系统分享
- **备份与恢复**：导出 / 导入 JSON，换浏览器或设备不丢数据
- **深浅色**：浅色简约 + 深色影院风手动切换，记住选择；灵动动效（海报错落淡入、按压回弹、统计数字滚动），尊重系统「减少动态效果」

## 快速开始

### 本地运行

纯静态站，任意静态服务器即可：

```bash
git clone https://github.com/<你的用户名>/reel-diary.git
cd reel-diary
python3 -m http.server 8000
# 打开 http://localhost:8000
```

也可以直接用浏览器打开 `index.html`（部分浏览器对 `file://` 的 fetch 有限制，推荐起静态服务器）。

### 部署到 GitHub Pages（免费）

1. 把本仓库推到你的 GitHub（公开或私有均可，Pages 免费版需公开仓库）
2. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**
3. 推送到 `main` 分支后，`.github/workflows/pages.yml` 会自动部署
4. 打开 `https://<你的用户名>.github.io/reel-diary/` 即可使用

> 也可以不用 Actions：Settings → Pages → Source 选 **Deploy from a branch**，分支选 `main`、目录选 `/ (root)`，同样生效。

## 装到手机桌面（像 App 一样用）

Reel Diary 支持 PWA，不用下载、不用上架商店，添加到主屏幕后全屏打开、带图标，离线也能打开看已存的片单（TMDB 搜索与海报仍需联网）。

- **iPhone / iPad（Safari）**：打开网页版链接 → 点底部「分享」→「添加到主屏幕」→「添加」
- **安卓（Chrome 等）**：打开网页版链接 → 点右上角菜单 →「安装应用」或「添加到主屏幕」

装好后桌面会出现 Reel Diary 图标，点开就是全屏应用。数据仍只存在这台设备的浏览器本地，换设备请用「设置」里的 JSON 导出 / 导入迁移。

## 部署到 Muse 空间

用 Muse 的朋友可以把 Reel Diary 装到自己的 Muse 空间里，数据存在自己的空间、和网页版互不影响。复制下面这句话，发给你的 Muse 就行：

> 请把 Reel Diary 部署到我的 Muse 空间：仓库 https://github.com/lauv2211-hash/reel-diary ，在线预览 https://lauv2211-hash.github.io/reel-diary/ 。先读仓库里的 MUSE.md 建造说明，照着建一个等价空间（功能、UI 风格、数据模型都按里面来），初始为空片单，不要带入任何人的个人记录。

你的 Muse 会照着 [MUSE.md](MUSE.md) 建空间。建好后配两样自己的东西即可：

- **TMDB API Key**（免费，见下一节）：配好就能搜海报、看剧照、用每日推荐与热门

片单、评分、Key 都只在你自己的空间里，不会同步给任何人。

## TMDB API Key 申请（免费）

搜海报、剧照、简介需要你自己的 TMDB Key，个人使用免费：

1. 注册 [TMDB](https://www.themoviedb.org/) 账号并验证邮箱
2. 打开 [设置 → API](https://www.themoviedb.org/settings/api)，申请 **Developer** 计划（免费）
3. 复制 **API Key (v3)**，回到 Reel Diary 右上角「设置」里粘贴保存
4. Key 只保存在你的浏览器 localStorage，不会上传到任何服务器，也不要把 Key 提交到代码仓库

不填 Key 也能看已有片单、统计与年度片单图；搜索、每日推荐、热门与发现需要 Key。

## 数据与隐私

- 片单、评分、短评、TMDB Key、年度片单修改全部存在浏览器 `localStorage`
- 清除浏览器站点数据会删掉片单，请定期在「设置」里导出 JSON 备份
- 本应用不包含任何统计、追踪或第三方分析脚本

## 技术栈

原生 HTML / CSS / JavaScript，无框架、无构建步骤。海报与剧照来自 TMDB 图片 CDN。

## 致谢

- 影视数据与图片：[TMDB](https://www.themoviedb.org/)。This product uses the TMDB API but is not endorsed or certified by TMDB.

## 许可证

[MIT](LICENSE)
