# 火线突击 3D · CrossFire Web

一款模仿《穿越火线》的跨端高画质 3D FPS 单机射击游戏（PC + 手机横屏双端适配），基于 **Three.js + Vite + TypeScript + Capacitor** 构建，内置 **5v5 团队竞技** 与 **16 人局生化模式**。

## 📥 下载安装

Android APK 通过 GitHub Actions 云端自动构建：

**👉 [打开最新的 Build Android APK 构建页](https://github.com/xierui510682-ui/cf-biohazard-mobile/actions/runs/51791055416)**

登录后滚动到页面底部的 **Artifacts**，点击 **`cf-web-fps-debug-apk`** 下载压缩包，解压得到 `app-debug.apk` 安装到手机即可。

> 首次安装需要在系统设置中允许“安装未知来源应用”。支持 Android 8.0（API 26）及以上，已配置**强制横屏**与**全屏沉浸隐藏状态栏/导航栏**。

## 🎮 玩法与特色

### 双模式与双地图

| 模式 | 地图 | 核心规则 |
| --- | --- | --- |
| **团队竞技（5v5）** | **运输船**（晴朗海港） | 1 玩家 + 4 队友 AI vs 5 潜伏者 AI，先达 **40 击杀**获胜；阵亡 **3 秒复活 + 2 秒无敌护盾**；AI 支持视野遮挡检测、左右急停对枪、残血找掩体 |
| **生化模式（16人局）** | **生化金字塔**（暗夜 FogExp2） | 1 玩家 + 15 Bot；开局 **15 秒**分散倒计时后随机转化 **2 名高血量红光生化母体**（带加速狂暴技能）；人类抱团守高台/窄道“笼子”，幽灵成群冲锋并跳跃突袭高点；定时空投**弹药补给箱**；最后 **1~2 名存活人类**可**变身幽灵猎手**（双持尼泊尔重击 + 7000 HP） |

### CF 武器库与打击手感

- **经典武器**：`AK-47`、`M4A1`、`沙漠之鹰`、`尼泊尔军刀`、生化高载弹机枪（`加特林 · 炼狱 150发` / `RPK · 盘龙 120发`），以及幽灵猎手专属**双持尼泊尔**与终结者**生化利爪**。
- **弹道与压制**：还原 CF 前 3 发点射精准、扫射 **T 字形上扬**与动态十字准星；生化模式内置**子弹击退 + 短暂减速**；爆头 **2 倍伤害**；残血幽灵可用近战刀杀**彻底消灭**（不可复活）。
- **打击反馈**：击中准星变红（Hitmarker）、右上角击杀播报、底部居中连杀/爆头徽章动画、Web Audio 实时合成枪声/爆头/连杀音效，以及对象池实现的枪口火光、弹壳抛射、持久弹孔贴花、金属火花与生化绿色飞溅粒子。

### PC + 手机双端操作

| 平台 | 操作 | 效果 |
| --- | --- | --- |
| **PC** | `WASD` + 鼠标（Pointer Lock） | 移动与瞄准 |
| **PC** | `Space` / `Shift` / `Ctrl` 或 `C` | 跳跃 / 静步 / 下蹲 |
| **PC** | 左键 / 右键 | 开火（轻击）/ 开镜（近战重击） |
| **PC** | `1` `2` `3` `4` `Q` / 滚轮 / `R` | 切枪（`Q` 切回上一把）/ 换弹 |
| **PC** | `E` / `F` / `Tab` / `Esc` | 变身幽灵猎手 / 生化变身 / 战绩板 / 暂停 |
| **手机横屏** | 左半屏 / 右半屏 | 虚拟摇杆移动 / 滑动控制视角（按住开火可拖动跟瞄） |
| **手机横屏** | 右侧触控键 / 底部武器栏 | 开火（轻击）、跳跃、下蹲、换弹、瞄准（持刀自动变**重击**）、生化变身、点击武器栏秒切 |
| **手机横屏** | 顶部开关 / 点击比分栏 | **自动开火**、**轻微辅助瞄准（Aim Assist）**开关 / 呼出实时战绩板 |

### 自适应画质分级

- **高画质（PC 默认）**：`DPR ≤ 2.0`、`2K` 柔化阴影、全套程序化 PBR 法线/粗糙度/金属度贴图、`EffectComposer + UnrealBloomPass` 后处理与满配特效对象池。
- **中画质（手机默认）**：`DPR ≤ 1.3`、`1K` 实时阴影、保留 PBR 质感，关闭后处理以稳 60 帧防发烫。
- **低画质**：`DPR ≤ 1.0`，关闭阴影/后处理/弹壳与法线贴图采样，低配设备流畅省电。

## 🛠 项目结构

```text
src/
├── core/        # 渲染引擎、主循环、事件总线、Web Audio 音效、程序化 PBR 纹理
├── config/      # 高/中/低画质预设、CF 武器库参数与 T 字弹道配置
├── physics/     # 严密 3D 碰撞世界（AABB/斜坡/台阶/下蹲净空）与角色控制器
├── maps/        # 运输船（对称集装箱/斜坡/地道）与生化金字塔（高台/窄道笼子/广场）
├── modes/       # GameModeBase 基类、5v5 团队竞技、16 人局生化模式
├── combat/      # 3D 武器与弹道、Bot AI、对象池特效、生化弹药补给箱
├── input/       # 设备检测、PC Pointer Lock、手机触控 HUD、辅助瞄准与自动开火
├── ui/          # 响应式主菜单、战斗 HUD、实时战绩板、结算面板、横屏引导
└── native/      # Capacitor 原生全屏沉浸与状态栏隐藏初始化
android/         # Capacitor 9 Android 原生工程（sensorLandscape + 沉浸全屏）
.github/workflows/build-android-apk.yml  # GitHub Actions 云端自动构建 APK
```

## 🚀 在线部署（手机浏览器直玩）

项目已内置 `vercel.json`、`wrangler.toml` 与 PWA `manifest.json`，支持一键部署：

- **Vercel**：`npm run deploy:vercel`（或在 Vercel 后台导入本仓库自动构建）
- **Cloudflare Pages**：`npm run deploy:cf`（输出目录 `dist`，构建命令 `npm run build`）

手机浏览器打开链接后，可通过“添加到主屏幕”以横屏全屏模式游玩。

## 🔧 自行构建

### 本地开发与网页构建

需要 **Node.js 24+**：

```bash
npm install
npm run dev      # 启动局域网开发服务（手机与电脑同 Wi-Fi 可直接访问）
npm run build    # TypeScript 类型检查 + Vite 生产构建
```

### 打包 Android APK

需要 **Node.js 24+**、**JDK 21**、**Android SDK**：

```bash
npm run cap:sync           # 构建 dist 并同步至 android/ 工程
npm run android:apk:debug  # 生成测试版 APK：android/app/build/outputs/apk/debug/app-debug.apk
npm run cap:open           # 用 Android Studio 打开工程（可导出签名 Release APK）
```

> 推送到 GitHub `main` 分支也会自动触发 [`.github/workflows/build-android-apk.yml`](.github/workflows/build-android-apk.yml) 在云端生成 `app-debug.apk`。
