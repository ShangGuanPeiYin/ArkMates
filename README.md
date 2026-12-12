<div align="center">
  <img src="./assets/icon.png" alt="ArkMates Logo" width="104" height="104" />
  <h1>ArkMates</h1>
  <p><strong>把《明日方舟》干员带到 Windows 桌面的 AI 编程伴侣与桌面助手</strong></p>
  <p>
    AI 编程工具实时监测与完成提醒 · 桌面快捷 AI 对话 · 番茄钟与休息提醒 · 本地 Spine 干员渲染 · 内置在线素材下载
  </p>
</div>

---

## ArkMates 是什么？

**ArkMates** 是一款专为 **AI 辅助编程与日常办公** 打造的 Windows 轻量级开源桌面宠物软件（基于 Electron + PixiJS + Spine）。

与传统只能看、只能拖来拖去的纯桌宠不同，**ArkMates 的核心定位是你的「桌面 AI 工作流助手」**：

1. **帮你盯着后台运行的 AI 编程工具**：当你同时开着 **Antigravity**、**OpenAI Codex** 或 **DSH NEXT** 让 AI 跑长任务、写代码、查资料时，不用反复切窗口确认「写完没有」。干员会在桌面实时展示每个正在运行的 AI 工具状态；一旦任务完成，干员立刻做出互动动作、弹出气泡并播放提示音，**点一下气泡直接切回对应窗口**。
2. **随时呼出的桌面 AI 快捷对话**：双击干员或按下全局快捷键 `Alt + Shift + Space`，就能在干员头顶呼出轻量对话窗口，自由接入 **DeepSeek (`deepseek-flash` / `deepseek-v4-pro`)、Gemini、通义千问、OpenAI 或本地 Ollama**，支持「明日方舟干员口吻」和「简洁专业助手」两种风格，所有对话完整保存在单个本地文件中，重启后也能接着聊。
3. **专注番茄钟与健康提醒**：干员头顶自带实时番茄钟倒计时与定时喝水/休息提醒，陪你保持开发节奏。
4. **真正的明日方舟干员与 PRTS 浅色工业风界面**：基于 Spine 骨骼动画渲染 3000+ 干员、时装皮肤与敌方单位，支持软件内一键在线下载（jsDelivr CDN / GitHub Raw / 自定义镜像，按需秒下或全部下载）以及直接复用本地 ArkPets 素材目录。

---

## 界面预览

### 桌面干员与 AI 多工具实时状态浮层
多个 AI 工具同时运行时，会在干员头顶**独立上下堆叠显示**各自状态胶囊（不同工具配独立颜色标识，点击任意一条可直接切到对应软件窗口），并同步显示番茄钟倒计时：

<div align="center">
  <img src="./assets/screenshots/pet-hud.png" alt="ArkMates 桌面干员与 AI 状态浮层" width="360" />
</div>

### PRTS 终端 — 干员部署与素材管理
采用《明日方舟》罗德岛浅色工业风设计，左侧提供实时 Spine 干员预览台（支持切换待机 / 移动 / 互动动作），右侧支持 3000+ 干员与时装实时检索、双模式素材管理与外观参数实时调节：

<div align="center">
  <img src="./assets/screenshots/settings-operators.png" alt="ArkMates PRTS 干员部署与素材管理界面" width="820" />
</div>

### PRTS 终端 — 行为与水平线巡逻
独立「行为与巡逻」分区自带 2D 桌面与任务栏实时轨迹示意图，默认紧贴任务栏水平线，支持「全屏 / 左侧 / 中间 / 右侧」快捷区间、自定义左右边界、自定义水平线高度，以及与干员脚步动作自动同步的步速调节（不滑步）：

<div align="center">
  <img src="./assets/screenshots/settings-behavior.png" alt="ArkMates 行为与水平线巡逻设置界面" width="820" />
</div>

### PRTS 终端 — AI 编程工具监测与完成提醒
纯本地只读监听各 AI 工具的会话与日志状态，支持独立开关、一键「测试提醒」、提示音音量调节以及「前台窗口自动免打扰」策略：

<div align="center">
  <img src="./assets/screenshots/settings-monitors.png" alt="ArkMates AI 工具监测设置界面" width="820" />
</div>

### PRTS 终端 — 番茄钟与桌面快捷 AI 对话
内置番茄钟、喝水提醒以及 OpenAI 兼容接口配置，可一键填入 DeepSeek Flash / DeepSeek Pro / Gemini / 通义千问 / OpenAI / 本地 Ollama 的常用参数：

<div align="center">
  <img src="./assets/screenshots/settings-assistant.png" alt="ArkMates 番茄钟与 AI 快捷对话界面" width="820" />
</div>

---

## 核心 AI 辅助功能详解

### 1. 多 AI 编程工具并行监测（纯本地只读，零侵入）
ArkMates 不注入目标进程、不联网上传任何日志，仅在本地只读监听以下工作状态：

| AI 工具 | 本地监听机制 | 提醒体验 |
| :--- | :--- | :--- |
| **Antigravity** | 监测 `~/.gemini/antigravity` 本地对话与工具调用结束状态 | 运行中在干员头顶显示独立蓝色胶囊；完成后触发干员互动 + 气泡 + 提示音 |
| **OpenAI Codex** | 监测 `~/.codex/sessions` 中的 `task_started` 与 `task_complete` 事件 | 运行中显示独立青绿胶囊；多工具并行时与 Antigravity 上下分条展示 |
| **DSH 客户端 (DSH NEXT)** | 监测 `~/.dsh` 日志活动流与任务静默完成状态 | 运行中显示独立琥珀胶囊；任务静默结束后自动弹窗提醒 |

- **点击即切换**：无论是「运行中」胶囊还是「已完成」气泡，点击即可直接把对应的 AI 软件窗口切到前台。
- **前台窗口免打扰**：如果你当时正盯着正在回复的 AI 窗口看，ArkMates 会自动静默，不弹窗也不响铃。

### 2. 桌面快捷 AI 对话（`Alt + Shift + Space` 随时呼出）
- 在任何界面按下 `Alt + Shift + Space` 或双击桌面干员，即可弹出紧凑的战术对话面板。
- 全局热键默认开启，可在「设置 → 04 番茄钟与对话」中随时开关。关闭后立即释放快捷键，仍可双击干员或右键点击托盘图标打开对话。
- 兼容所有 **OpenAI Chat Completions** 格式接口：
  - 内置 **DeepSeek Flash (`deepseek-flash`)**、**DeepSeek Pro (`deepseek-v4-pro`)**、**Gemini (`gemini-2.5-flash`)**、**通义千问**、**OpenAI**、**本地 Ollama** 一键预设，填入 API Key 即可使用（本地 Ollama 填 `ollama` 即可离线对话）。
  - 支持两种回复风格：**明日方舟干员口吻**（默认，温暖自然且记住你们的习惯与历史）或 **简洁专业助手**。
- 按 `Esc` 即可快速收起对话面板。

#### 持久化连续对话与长期记忆

在「04 番茄钟与对话」设置称呼、对话偏好和记忆作用域，点击「保存对话配置」。干员会结合本地时段、上次聊天时间、近期摘要和长期记忆接续对话。

- 默认跨干员共享，也可按干员分别记录。所有线程共用一个本地文件 `%APPDATA%\ArkMates\companion-memory.json`，每个线程保存全部对话、一份滚动摘要和最多 40 条长期记忆（优先保留手动添加的条目）。
- 桌面小窗只显示最近 200 条消息，不会删除更早的记录。在设置页点击「打开记忆文件」可在资源管理器中定位文件，方便查看或备份。
- 默认开启自动整理。续聊时会发送最近 16 条历史消息、滚动摘要和长期记忆。更早的未整理消息累计到 10 条时，后台会自动提炼；也可点击「立即整理记忆」手动整理。每次最多整理 100 条，剩余消息留到下次继续。
- 点击聊天窗的「记忆」徽标可查看摘要、添加或删除记忆。清空聊天保留摘要和记忆，重置则删除当前线程的全部内容。两项操作均需在 4 秒内再次点击确认。

### 3. 专注节奏与桌面陪伴
- **番茄钟**：可自定义专注分钟数，启动后在干员头顶实时显示等宽数字倒计时，时间到自动播放干员互动与休息提醒。
- **定时喝水 / 休息提醒**：自定义间隔周期，久坐写代码时由干员定时弹出提醒。
- **真实水平线行走与自定义巡逻**：干员默认站在 Windows 任务栏上沿的水平线上，空闲或 AI 工具运行期间沿水平线真实迈步走动并自动左右转向；支持自定义水平线高度、限定左侧/中间/右侧或任意百分比巡逻区间，位移速度与干员 `Move` 脚步动画倍速双向同步，不出现滑步；拖拽、打开对话或弹出提醒气泡时自动停步等待交互。
- **无打扰透明桌宠**：透明无边框置顶窗口，空白区域鼠标完全穿透；支持拖拽定位、缩放、透明度、水平翻转、锁定位置与系统托盘常驻。

---

## 下载与快速开始

### 方式一：直接下载安装包（推荐普通用户，无需安装 Node.js）

前往 [**GitHub Releases**](https://github.com/ShangGuanPeiYin/ArkMates/releases/latest) 下载 Windows 64 位版本：

- **安装版（推荐）**：下载 `ArkMates-Setup-x.x.x.exe`，双击安装即可自动创建桌面与开始菜单快捷方式（支持 uTools 直接搜索启动）。
- **绿色便携版**：下载 `ArkMates-x.x.x-win-x64.zip`，解压后直接运行 `ArkMates.exe`。

### 方式二：从源码运行（开发者）

- **操作系统**：Windows 10 / 11
- **运行时**：[Node.js](https://nodejs.org/) 18 及以上

```bash
git clone https://github.com/ShangGuanPeiYin/ArkMates.git
cd ArkMates
npm ci
npm start
```

安装依赖后，也可以直接双击根目录下的 `启动方舟桌宠.vbs` 无黑框静默启动，或运行 `npm run dist` 在本地自行打包 Windows 安装包与便携版。

### 首次配置干员素材（两种方式任选其一）

> [!NOTE]
> 出于版权与仓库体积考虑，本仓库**不包含**任何干员模型素材，启动软件后可按需一键获取或直接复用本地目录。

1. **软件内在线下载（推荐新用户，开箱即用）**
   - 首次打开 ArkMates，在 PRTS 设置终端点击 **「在线获取干员目录」**（默认使用 **jsDelivr CDN**，国内直连较稳，也可随时切换 **GitHub Raw** 或 **自定义镜像**）。
   - 拉取 ~2 MB 索引后即可浏览和搜索全部 3000+ 干员与时装：
     - **按需 / 部分下载**：点击任意带「云端」标签的干员，约 1~2 秒自动下载并部署到桌面；或点 **「下载热门(5)」** 一键下载 5 位热门干员。
     - **全部下载**：点击 **「全部下载」** 批量缓存全量素材，支持实时进度条、自动跳过已下载文件以及随时点击「停止下载」。
2. **指定已有本地文件夹（推荐已有 ArkPets 用户）**
   - 点击 **「选择目录」**，选中本机已有的 ArkPets 或 Ark-Models 根目录（包含 `models_data.json`），零拷贝直接只读复用。

---

## 快捷操作一览

| 操作 | 效果 |
| :--- | :--- |
| 左键拖动干员 | 移动桌面位置（开启「锁定桌面位置」后防误触） |
| 左键单击干员 | 触发干员摸头 / 互动动作 |
| 左键双击干员 / `Alt + Shift + Space` | 打开或收起桌面 AI 快捷对话 |
| 点击运行中胶囊 / 完成气泡 | 直接切回对应的 AI 工具窗口 |
| 右键干员 / 右键托盘图标 | 呼出菜单（对话、番茄钟、锁定、提示音、设置、退出） |
| 双击系统托盘图标 | 打开 PRTS 设置终端 |
| `Esc` | 收起快捷对话面板 |

---

## 项目结构

```text
├── assets/
│   ├── icon.svg / icon.png / icon.ico   # ArkMates 矢量与多分辨率应用/托盘图标
│   └── screenshots/                     # README 展示截图
├── src/
│   ├── main/                            # Electron 主进程
│   │   ├── index.js                     # 窗口管理、系统托盘、全局快捷键、IPC 与番茄钟
│   │   ├── petWindow.js                 # 透明跑道窗口的首次显示、穿透与聊天焦点
│   │   ├── assetCatalog.js              # 本地 + 云端双态素材索引
│   │   ├── assetDownloader.js           # 在线目录同步、按需与批量下载器（jsDelivr / GitHub / 自定义镜像）
│   │   ├── configStore.js               # JSON 用户配置持久化
│   │   ├── llmClient.js                 # OpenAI 兼容接口对话客户端
│   │   ├── memoryStore.js               # 本地对话、滚动摘要与长期记忆
│   │   ├── windowHelper.js              # Windows 前台窗口检测与一键切回
│   │   ├── preload.js                   # 渲染进程安全桥接
│   │   └── monitors/                    # Antigravity / Codex / DSH 本地只读监听器
│   └── renderer/                        # 界面渲染层
│       ├── pet.*                        # 透明桌宠窗口与浮层 HUD（独立状态胶囊、番茄钟、气泡、对话）
│       └── settings.*                   # PRTS 浅色设置终端与实时 Spine 预览台
├── tests/                               # 单元测试（ConfigStore / AssetCatalog / Downloader / Monitors）
├── .interface-design/                   # 界面设计规范（system.md）
└── 启动方舟桌宠.vbs                      # Windows 无黑框静默启动脚本
```

---

## 开发与测试

```bash
npm test    # 运行全部单元测试
npm start   # 启动 ArkMates
```

**技术栈**：Electron 36.9.5 · PixiJS 7 · pixi-spine 4

Windows 上的透明无框窗口依赖 [Electron 的失焦重绘修复](https://github.com/electron/electron/pull/47957)。
从旧版源码升级时，先从托盘退出旧进程，执行 `npm ci`，再用 `node -p "require('fs').readFileSync('node_modules/electron/dist/version','utf8').trim()"` 确认可执行文件版本与锁文件一致。直接启动旧安装包或复用旧的 `node_modules` 会继续使用旧运行时。

---

## 隐私与安全

- AI 工具监听器仅只读扫描本地会话与日志文件，不上传任何代码、对话或隐私数据。
- 快捷对话的 API Key 和记忆分别以明文保存在本机 `%APPDATA%\ArkMates\` 下的 `config.json` 和 `companion-memory.json`。对话和整理记忆会向你配置的模型接口发送相关消息、摘要和记忆，自动整理可能产生额外调用费用。关闭自动整理后仍会保存聊天并在回复中使用已有记忆。

---

## 致谢与版权声明

- **特别致谢 [@isHarryh](https://github.com/isHarryh)**：感谢这位同样热爱《明日方舟》的开源社区开发者持续维护 [Ark-Models](https://github.com/isHarryh/Ark-Models) 项目，为社区整理了清晰的 Spine 干员模型索引（`models_data.json`）与素材仓库，让 ArkMates 得以支持在线按需获取与本地目录兼容读取。
- **版权声明**：《明日方舟》相关角色、世界观与美术素材的版权归 **上海鹰角网络科技有限公司（Hypergryph）** 所有。ArkMates 为非官方开源粉丝工具，仅供学习与个人使用，请勿用于任何商业用途。
