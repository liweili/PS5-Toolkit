# PS5-Toolkit

> **项目来源声明**
>
> 本项目 **基于 [nexgen999/PS5-Repository-List](https://github.com/nexgen999/PS5-Repository-List) 改造开发**。
> 原作者：[@nexgen999](https://github.com/nexgen999)。原始仓库未附带 LICENSE 文件，本项目授权条件沿用上游仓库；如需商用请先向上游作者确认授权。

## 项目简介

PS5-Toolkit 是一个**完全本地运行**的 PS5 资源管理工具，现为**原生 Windows 桌面软件**。安装后双击「PS5 插件更新中心」打开独立窗口，把「插件仓库浏览 / 每日更新 / 按需下载 / 金手指同步 / 游戏资源入口」收在一个界面里。

不依赖第三方服务、不需要登录账号、不上传任何数据。内置 Node.js 运行时，无需额外安装环境；所有运行状态与下载记录保存在安装目录下，卸载即彻底清除。

## 桌面软件

界面运行在**独立桌面窗口**内（WinForms 宿主 + 内置 WebView2 内核渲染，无需打开外部浏览器），启动时自动在后台拉起本地数据服务（`127.0.0.1:8123`），窗口关闭后服务随之退出。

## 下载安装

前往 **[Releases](https://github.com/liweili/PS5-Toolkit/releases/latest)** 下载：

| 文件 | 大小 | 说明 |
|---|---|---|
| `PS5-Plugin-Hub-Setup.exe` | 34 MB | **安装版**，带桌面快捷方式，推荐普通用户 |
| `PS5-Plugin-Hub.exe` | 34 MB | **便携版**，免安装，双击即用 |
| `PS5-Plugin-Hub.zip` | 34 MB | **绿色版**，解压后运行 `start.bat` |

> 系统要求：Windows 10 / 11（64 位）。内置 Node.js 运行时，无需另行安装。

## 界面预览

<img src="docs/screenshots/01-today-updates.jpg" width="1100" alt="今日插件更新">

**今日插件更新** — 只列出当天新增与版本变化的插件，显示版本号对比与文件大小，可直接勾选下载；「重点收藏」页签汇总收藏仓库的最新版本。

## 具体功能

### 1. 插件仓库中心

- 汇总 PS5 生态主流 GitHub 仓库（homebrew、模拟器、开发工具、实用程序），按类别分组着色展示
- 每个条目显示名称、作者、简介、Star 数、最新版本、更新时间、下载入口
- 支持分类筛选、关键词搜索、多字段排序
- 插件简介与分类做全量中文翻译（原版为法语界面），未翻译项自动回退原文

### 2. 每日更新与变更识别

- 每日 **09:00** 自动同步上游（`local/run-daily.ps1`），也可在界面手动点击「同步」
- 同步时逐项比对仓库元数据，识别**新增插件**与**版本更新**并写入快照
- 首次打开页面自动弹出「**今日更新**」弹窗，只列出当天有变动的条目
- 后台有实时日志输出，失败自动重试；同步失败不会破坏已有数据

### 3. 按需下载

- 按条目勾选下载，只取需要的文件，不做全量拉取
- 支持单个插件多文件（主程序 + 依赖 + 配置）
- **断点续传**（HTTP Range），大文件中途断网可续
- 下载前自动清理同名旧版本，避免目录堆积
- 记录**下载历史**，可回溯下过的条目与版本
- 一键在资源管理器中打开下载目录或指定文件

### 4. 金手指（[HEN Cheats Collection](https://github.com/TeeKay87/HEN-Cheats-Collection)）

- 通过 Git 将 [TeeKay87/HEN-Cheats-Collection](https://github.com/TeeKay87/HEN-Cheats-Collection) 拉取到本地，按游戏名建立索引
- 保留**版本历史**，可查看单个游戏的历次更新
- 提供金手指内容的**中文翻译**对照
- 一键打开金手指目录，方便拷贝到 U 盘

### 5. PS4 / PS5 游戏资源入口

- 顶栏「游戏资源」按钮直接在新标签页打开 [PS5 游戏列表](https://2468c.com/ps5game)，按需自行浏览
- 不抓取、不缓存、不同步该站任何数据（该站有防盗链，抓取并不可靠）

### 6. 工程与打包

- 桌面界面：C# WinForms 宿主 + WebView2 内核，独立窗口、无地址栏、无需外部浏览器
- 数据后端：纯 Node.js 实现，**零第三方依赖**，无需 `npm install`，由桌面程序自动拉起
- 安装包：C# 自解压安装器，支持 `/silent` 静默安装与自定义目录，自动创建桌面与开始菜单快捷方式
- 卸载时自动停止后台进程并清理安装目录

## 与原版差异

| 维度 | 原版 nexgen999/PS5-Repository-List | 本项目 PS5-Toolkit |
|---|---|---|
| 界面语言 | 法语 | 全中文（字段级翻译） |
| 部署形态 | 静态页 + 定时脚本 | Windows 桌面程序 + 内置本地数据服务 |
| 下载方式 | 跳转链接 | 页内勾选、断点续传、旧版清理、下载历史 |
| 更新提醒 | 无 | 今日更新弹窗 + 新增/更新识别 |
| 金手指 | 无 | HEN Cheats 同步 + 版本历史 + 翻译 |
| 游戏资源 | 无 | 一键打开 2468c.com 资源站 |
| 安装分发 | 源码使用 | 桌面安装包（静默安装）+ 便携版 |

## 安装（Windows）

1. 下载最新 Release 中的 `PS5-Plugin-Hub-Setup.exe`
2. 双击运行，选择安装目录后点击「安装」
3. 安装完成后自动启动桌面程序，桌面与开始菜单生成「PS5 插件更新中心」快捷方式
4. 卸载：开始菜单 →「卸载 PS5 插件更新中心」

### 系统要求

- Windows 10 / 11（64 位）
- 无需安装 Node.js（运行时已内置）
- Git 可选（有则同步更快，无则走 GitHub 直连）

## 从源码构建安装包

```powershell
# 1. 编译桌面程序（需 .NET Framework 4.8 自带的 csc.exe）
#    源码：desktop/PS5HubDesktop.cs、desktop/Dialogs.cs
# 2. 构建安装包
powershell -ExecutionPolicy Bypass -File dist/installer/build-setup.ps1
```

生成 `dist/release/PS5-Plugin-Hub-Setup.exe`，上传到 GitHub Release 即可分发。

## 目录结构

```
local/
├── scripts/
│   ├── server.js       本地 HTTP 服务与 API
│   └── sync.js         插件仓库同步
├── site/               前端页面与数据（index.html / app.js / styles.css）
├── i18n/               中文翻译
├── state/              运行时状态（同步结果、下载记录、快照）
├── config.json         配置文件
├── start.ps1           启动脚本
└── run-daily.ps1       每日定时任务
```

## 许可

本项目本地化与功能扩展部分遵循上游仓库的授权条件。原始架构与设计版权归 [@nexgen999](https://github.com/nexgen999) 所有。
