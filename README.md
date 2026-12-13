<div align="center">
  <img src="./assets/icon.png" alt="ArkMates Logo" width="104" height="104" />
  <h1>ArkMates</h1>
  <p><strong>让《明日方舟》干员在桌面上帮你看着 AI 任务</strong></p>
  <p>v1.2.8 · Windows x64 · Electron + PixiJS + Spine</p>
  <p><a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/latest">下载 Windows 版</a></p>
</div>

## ArkMates 是什么？

**ArkMates** 是一款 Windows 桌宠。让 Codex 写代码、等 Antigravity 或 DSH NEXT 回复时，你可以切到别的窗口继续工作。干员头顶会分行显示各工具的运行状态，任务完成时弹出气泡，点一下就能切回对应应用。

双击干员可以和你配置的模型聊天，也可以从对话窗启动番茄钟。干员平时沿任务栏散步，你可以把它拖到另一块屏幕，或只让它在桌面一角活动。**工具监测、巡逻和专注提醒都无需配置模型或 API Key。**

## v1.2.8 更新亮点

- **干员档案与台词**。使用干员口吻时，当前干员会结合泰拉背景、个人经历、原版台词和所穿时装回应。可在「04 番茄钟与对话」查看档案，为每位干员单独补充相处设定。
- **换装延续记忆**。按干员独立记录时，同一干员的服装和阿米娅的升变形态共享各自的本体线程。异格干员和不同敌方单位仍各自独立。

## 巡逻与干员选择

- **服装栏改为单行横排**。服装较多时，将鼠标移到服装栏上滚动滚轮即可横向浏览。点击左右箭头切换时，选中的服装会自动滚入视野。

- **桌面实时巡逻标尺**。在「02 行为与巡逻」调节左右边界、高度滑块或选择预设，干员脚下会出现 PRTS 青色标尺。预览时鼠标可穿透，停止操作约 1.6 秒后标尺自动淡出。点击「在桌面调整范围」，可直接拖动左右标桩、平移整段轨道或拉动高度手柄。设置页的双端滑轨会同步更新。
- **右侧选干员，左侧换服装**。本次验证的素材库中，977 个干员模型合并为 441 张干员卡片。异格干员和各个敌方单位独立显示。左侧预览台可用箭头翻页或直接点选服装，同名款式会标明区别，例如阿米娅的「默认服装」和「默认服装 · 升变」。选择云端服装时只下载该套素材。

## 界面预览

素材管理和工具监测截图保留了旧版侧栏。v1.2.8 中对应的入口是「01 干员与素材」和「03 AI 工具监测」。

### 桌面干员与 AI 多工具实时状态浮层

每个运行中的工具都有独立的彩色状态胶囊。多个胶囊上下排列，可以和番茄钟倒计时同时显示。

<div align="center">
  <img src="./assets/screenshots/pet-hud.png" alt="ArkMates 桌面干员与 AI 状态浮层" width="360" />
</div>

### PRTS 终端 — 干员部署与素材管理

可按中文名、英文代号、服装名或模型 ID 搜索，按已下载、有时装、星级或单位类型筛选。搜索命中具体服装时，点击干员卡片即可直达该款。左侧预览台可切换待机、移动和互动动作。

<div align="center">
  <img src="./assets/screenshots/settings-operators.png" alt="ArkMates PRTS 干员部署与素材管理界面" width="820" />
</div>

### PRTS 终端 — 行为与水平线巡逻

在「行为与巡逻」里，轨迹图会随设置实时更新。默认水平线贴着任务栏上沿，可调节离任务栏的高度，选择全屏、左侧、中间或右侧，也可以按百分比设置左右边界。巡逻步速范围为自然步速的 `0.4×` 至 `2.5×`，Spine `Move` 动画会随步速调整。

在设置页示意图上拖动两端调整边界，拖动青色轨道平移整个区间。聚焦手柄后用方向键微调 1%，按住 Shift 调整 5%。桌面编辑时干员会暂停行走，点击「完成」或按 Esc 即可退出。

拖到巡逻区外松手时，干员会先回到水平线，再转身走回区内。想让它停在自己选的位置，可以关闭水平线吸附和自主行走，或在放好后锁定位置。

<div align="center">
  <img src="./assets/screenshots/settings-behavior.png" alt="ArkMates 行为与水平线巡逻设置界面" width="820" />
</div>

### PRTS 终端 — AI 编程工具监测与完成提醒

可以分别开启或关闭各工具的监听。点击「测试提醒」试听提示音，再按需调整音量和前台免打扰设置。

<div align="center">
  <img src="./assets/screenshots/settings-monitors.png" alt="ArkMates AI 工具监测设置界面" width="820" />
</div>

---

## 功能与使用

### 1. 多 AI 编程工具并行监测

ArkMates 在本机只读检查会话和日志，按工具汇总运行状态。

| 工具 | 监听位置 | 如何判断任务状态 |
| :--- | :--- | :--- |
| Antigravity | `~/.gemini/antigravity/brain` | 读取会话的 `transcript.jsonl`，识别工具调用和最终回复 |
| OpenAI Codex | `~/.codex/sessions` | 识别 `task_started` 和 `task_complete` 事件 |
| DSH NEXT | `~/.dsh` | 根据日志活动和随后的静默期推断任务结束 |

任务完成时，干员会做出互动动作、弹出气泡并播放提示音。点击运行中的胶囊或完成气泡可切回对应应用。默认开启「前台窗口自动免打扰」，检测到对应应用就在前台时，只保留互动动作。提示音可以单独关闭或调整音量。

### 2. 桌面快捷 AI 对话

双击干员或按 `Alt + Shift + Space` 打开或收起对话，按 `Esc` 收起。全局热键默认开启，可在「设置 → 04 番茄钟与对话」中随时开关。关闭后立即释放组合键，右键菜单也会隐藏热键提示，双击和菜单入口仍可用。

首次使用时，点击「配置模型」，选择服务商预设或填写兼容 OpenAI Chat Completions 的接口地址、模型名和 API Key。可先用「测试连接」验证草稿，再点「保存配置」。配置完成后，主页面只显示连接摘要，可直接测试已保存的配置或点击「修改模型配置」。

- **云端预设**包括 DeepSeek Flash（`deepseek-flash`）、DeepSeek Pro（`deepseek-v4-pro`）、Gemini、通义千问和 OpenAI。
- **本地 Ollama** 需先启动本地服务并下载模型。预设使用 `qwen2.5:7b`，可改为已安装的模型名，API Key 可填 `ollama`。
- **回复风格**可选「明日方舟干员口吻」（默认）或「简洁专业助手」，支持自定义称呼和补充对话设定。

#### 干员人设与档案

「启用泰拉世界观与干员官方档案」默认开启，仅用于「明日方舟干员口吻」。第一次对话自动下载档案与语音文本两张表，最多等 6 秒，超时后继续后台同步。离线时可使用已缓存档案，没有档案时用内置世界观。模型接口本身仍须可用。

在「查看档案」中可阅读履历、故事节选与面向博士的默认台词。保存专属补充后，换装和更新档案都会保留它，清空后保存即可删除。点击「更新档案」可手动刷新。默认使用 jsDelivr，失败时回退 GitHub Raw，选择 GitHub 源时直接使用 Raw。

#### 持久化连续对话与长期记忆

旧服装线程在读取时按消息时间合并，下一次保存时写回本体线程。多个旧线程合并后会重新计算待整理范围，原始消息仍保留。

干员会结合本地时间、上次聊天时间、近期摘要和长期记忆接续对话。

- 默认跨干员共享，也可按干员分别记录。所有线程共用一个本地文件 `%APPDATA%\ArkMates\companion-memory.json`，每个线程保存全部对话、一份滚动摘要和最多 40 条长期记忆（优先保留手动添加的条目）。
- 桌面小窗只显示最近 200 条消息，不会删除更早的记录。在设置页点击「打开记忆文件」可在资源管理器中定位文件，方便查看或备份。
- 默认开启自动整理。续聊时会发送最近 16 条历史消息、滚动摘要和长期记忆。更早的未整理消息累计到 10 条时，后台会自动提炼；也可点击「立即整理记忆」手动整理。每次最多整理 100 条，剩余消息留到下次继续。
- 点击聊天窗的「记忆」徽标可查看摘要、添加或删除记忆。清空聊天保留摘要和记忆，重置则删除当前线程的全部内容。两项操作均需在 4 秒内再次点击确认。

### 3. 专注节奏与桌面陪伴

- **番茄钟**默认专注 25 分钟，可在设置、右键菜单或对话窗中启动和停止。倒计时显示在干员头顶，到点后干员会做出互动动作并提醒休息。
- **喝水 / 休息提醒**默认关闭。开启后按设定间隔提醒，默认每 45 分钟一次。
- **空闲散步与工作巡逻**默认开启。空闲时干员走走停停，AI 工具运行时沿设定区间往返。可以单独关闭工作时巡逻。拖拽、互动、打开对话或显示提醒气泡时，干员会暂停脚步。
- **高刷屏平滑移动**使用横向铺满当前显示器工作区的透明跑道窗口。干员画布、头顶状态胶囊和气泡在同一个 GPU 合成层上，跟随显示器原生垂直同步（VSync）逐帧做亚像素位移。高刷新率下，干员和头顶信息也能保持同步。
- **桌面显示**支持缩放、透明度和水平翻转。透明置顶窗口的空白区域可穿透点击。锁定桌面位置会同时禁用拖拽和自主行走。

#### 拖拽、落地与越界归位

按住干员可以平滑拖过显示器接缝。松手后，垂直方向由「始终贴合规定水平线」控制，水平方向由「启用水平线自主行走」控制。

| 松手位置 | 干员的动作 |
| :--- | :--- |
| 水平线上方 | 模拟重力加速下落，高处落地时有轻微缓震。系统开启「减少动态效果」时跳过缓震动画 |
| 水平线下方 | 以柔和的阻尼浮回，接近水平线时逐渐减速 |
| 巡逻区左侧或右侧 | 落稳后转身，以当前缩放下自然步速的 `1.35×` 走回区内。Spine `Move` 动画同步加速，避免滑步和瞬移 |

下落、上浮或走回途中，随时可以再次抓住干员打断动作。关闭「始终贴合规定水平线」后，干员会保留松手时的高度，即使走回巡逻区也一样。关闭自主行走后，左右越界不会触发走回，水平线吸附仍可单独使用。

---

## 下载与快速开始

### 方式一：直接下载安装包（推荐普通用户，无需安装 Node.js）

前往 [GitHub Releases](https://github.com/ShangGuanPeiYin/ArkMates/releases/latest) 选择 Windows x64 构建。以 v1.2.8 为例：

- **安装版** `ArkMates-Setup-1.2.8.exe` 可选择安装目录，并创建桌面和开始菜单快捷方式。
- **便携版** `ArkMates-1.2.8-win-x64.zip` 解压后直接运行 `ArkMates.exe`。

### 方式二：从源码运行（开发者）

- **操作系统**：Windows 10 / 11
- **运行时**：推荐 [Node.js](https://nodejs.org/) 22，与发布工作流一致

```bash
git clone https://github.com/ShangGuanPeiYin/ArkMates.git
cd ArkMates
npm ci
npm start
```

安装依赖后，也可以直接双击根目录下的 `启动方舟桌宠.vbs` 无黑框静默启动，或运行 `npm run dist` 在本地自行打包 Windows 安装包与便携版。

### 首次配置干员与素材

仓库和安装包不附带干员模型。首次启动时，在 PRTS 设置终端的「干员与素材」中任选一种方式。

1. **在线获取**。点击「在线获取干员目录（推荐）」。默认使用 jsDelivr，也可切换 GitHub Raw 或自定义镜像。获取索引后，点带「云端」标记的卡片即可下载并部署该模型。也可选「下载热门(5)」或「全部下载」。批量下载会跳过已缓存文件，可查看进度或随时停止。
2. **复用本地素材**。点击「选择目录」，选择包含 `models_data.json` 的 ArkPets 或 Ark-Models 根目录，无需复制已有模型。后续同步目录或下载模型会写入所选目录。未指定目录时，在线素材默认缓存到 `%APPDATA%\ArkMates\ark-models`。

支持全量 Ark-Models 素材库。加载时会自动处理图集贴图路径中的 `#`、`?` 等特殊字符，并识别没有扩展名的 Spine JSON 骨骼文件。使用缄默德克萨斯、死芒等干员的相关时装时，无需手动改名。

---

## 快捷操作一览

| 操作 | 效果 |
| :--- | :--- |
| 左键拖动干员 | 可跨屏拖拽。开启吸附时，松手后从高处加速落回或从下方浮回；开启自主行走时，越界后会自己走回巡逻区 |
| 左键单击干员 | 触发干员摸头 / 互动动作 |
| 左键双击干员 / `Alt + Shift + Space` | 打开或收起快捷对话。全局热键可在「设置 → 04 番茄钟与对话」中开关 |
| 点击运行中胶囊 / 完成气泡 | 直接切回对应的 AI 工具窗口 |
| 右键干员 / 右键托盘图标 | 呼出菜单（对话、番茄钟、锁定、提示音、设置、退出） |
| 双击系统托盘图标 | 打开 PRTS 设置终端 |
| `Esc` | 收起快捷对话面板 |

---

## 项目结构

主进程负责监测、计时和运动计算，通过 `preload.js` 提供的 IPC 接口与桌宠、设置两个窗口通信。行走时，主进程发送位置、速度和边界，渲染端用 `requestAnimationFrame` 逐帧平滑移动整个干员图层，无需逐帧搬动原生窗口。

```text
ArkMates/
├── .github/workflows/release.yml   # 推送 v* 标签后测试、构建并发布 Windows 安装包和便携版
├── .interface-design/system.md     # 界面设计规范
├── assets/                         # 应用和托盘图标、README 截图
├── scripts/launcher.cs             # 本地 Electron 启动器源码
├── src/
│   ├── main/
│   │   ├── index.js                # 应用入口、窗口与托盘、IPC、计时和素材协议
│   │   ├── petWindow.js            # 透明跑道窗口的首次显示、鼠标穿透与对话焦点
│   │   ├── petMouse.js             # 系统指针轮询、交互区域命中与拖拽锁定
│   │   ├── walkController.js       # 水平线巡逻、重力落地、阻尼上浮与越界自主归位
│   │   ├── walkGuide.js            # 桌面巡逻标尺、交互滑轨同步与拖拽保存
│   │   ├── chatShortcut.js         # 全局对话热键注册、注销与菜单文案同步
│   │   ├── assetCatalog.js         # 本地与云端索引、骨骼格式识别与贴图路径处理
│   │   ├── assetDownloader.js      # 目录同步、按需下载与批量缓存
│   │   ├── configStore.js          # 默认配置、持久化与旧配置迁移
│   │   ├── llmClient.js            # OpenAI 兼容对话、连接测试与记忆整理
│   │   ├── loreStore.js            # 泰拉背景、档案同步、干员映射与专属设定
│   │   ├── memoryStore.js          # 对话历史、滚动摘要和长期记忆
│   │   ├── monitors/               # Antigravity、Codex、DSH 监听器及状态管理
│   │   ├── windowHelper.js         # Windows 前台窗口检测与切换
│   │   └── preload.js              # 主进程与渲染进程之间的接口
│   └── renderer/
│       ├── pet.*                   # Spine 画布、同层移动、状态胶囊、提醒与对话
│       ├── skinSelection.js        # 服装选择优先级、翻页与按需下载部署
│       └── settings.*              # PRTS 设置终端、单行服装栏与双端巡逻滑轨
├── tests/                          # Node.js 单元测试，覆盖范围见下节
│   ├── petMouse.test.js            # 指针命中与穿透切换
│   ├── lore.test.js                # 档案提炼、同步恢复与角色上下文
│   ├── walkGuide.test.js           # 标尺几何、编辑与拖拽联动
│   ├── operatorGroups.test.js      # 干员分组、服装检索与切换
│   └── llmConnection.test.js       # 模型接口连接测试
├── package.json                    # 依赖、运行脚本与 Windows 打包配置
└── 启动方舟桌宠.vbs                 # 从源码静默启动
```

---

## 开发与测试

```bash
npm test    # 运行全部单元测试
npm start   # 启动 ArkMates
```

[tests/](./tests/) 的测试按模块划分：

| 测试文件 | 覆盖范围 |
| :--- | :--- |
| [assets.test.js](./tests/assets.test.js) | 素材索引、特殊字符与无后缀骨骼、镜像选择、单个与批量下载、缓存跳过 |
| [monitors.test.js](./tests/monitors.test.js) | 配置持久化、默认值合并及三种 AI 工具的状态识别 |
| [walk.test.js](./tests/walk.test.js) | 步幅与动画同步、亚像素位置、巡逻边界、拖拽落地、阻尼回升、越界归位与中断 |
| [walkGuide.test.js](./tests/walkGuide.test.js) | [巡逻标尺](./src/main/walkGuide.js) 的跨屏坐标、四种拖拽、键盘微调、穿透与退出清理 |
| [operatorGroups.test.js](./tests/operatorGroups.test.js) | 干员聚合、异格与敌方区分、同名服装消歧、检索及[服装切换](./src/renderer/skinSelection.js)与下载失败保护 |
| [lore.test.js](./tests/lore.test.js) | 干员映射、默认台词过滤、长度预算、下载回退与超时、缓存恢复、专属补充和口吻开关 |
| [memory.test.js](./tests/memory.test.js) | 配置迁移、持久化记忆与恢复、按干员隔离历史、跨服装线程迁移、摘要整理、DeepSeek 及兼容 LLM 客户端 |
| [petWindow.test.js](./tests/petWindow.test.js) | 透明窗口生命周期、首次绘制、托盘与重复启动、对话焦点 |
| [petMouse.test.js](./tests/petMouse.test.js) | [petMouse.js](./src/main/petMouse.js) 的跨屏坐标、缩放、静止指针命中、浮层间隙、拖拽锁定与释放 |
| [llmConnection.test.js](./tests/llmConnection.test.js) | 模拟接口验证模型解析、连接耗时、DeepSeek 禁用思考、缺失密钥、HTTP 错误与超时 |
| [chatShortcut.test.js](./tests/chatShortcut.test.js) | 热键默认值、注册与注销、快捷键冲突和异常处理 |

**技术栈**：Electron 36.9.5 · PixiJS 7 · pixi-spine 4

Windows 上的透明无框窗口依赖 [Electron 的失焦重绘修复](https://github.com/electron/electron/pull/47957)。
从旧版源码升级时，先从托盘退出旧进程，执行 `npm ci`，再用 `node -p "require('fs').readFileSync('node_modules/electron/dist/version','utf8').trim()"` 确认可执行文件版本与锁文件一致。直接启动旧安装包或复用旧的 `node_modules` 会继续使用旧运行时。

---

## 隐私与安全

- 精简档案与专属补充以明文存放在 `%APPDATA%\ArkMates\operator-lore.json` 及其 `.bak` 备份中。启用干员档案时，当前干员的档案、台词和专属补充会发送给所选对话模型。简洁专业助手和记忆整理不附加档案。

- AI 工具监听器仅只读扫描本地会话与日志文件，不上传任何代码、对话或隐私数据。
- 快捷对话的 API Key 和记忆分别以明文保存在本机 `%APPDATA%\ArkMates\` 下的 `config.json` 和 `companion-memory.json`。「测试连接」仅发送简短探活请求，不读取或写入聊天记忆，可能产生少量调用费用。对话和整理记忆会向你配置的模型接口发送相关消息、摘要和记忆，自动整理可能产生额外调用费用。关闭自动整理后仍会保存聊天并在回复中使用已有记忆。

---

## 致谢与版权声明

- 感谢 [Kengxxiao/ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData) 整理游戏数据。安装包不含官方档案或台词原文，应用按需同步到本机。相关文本版权归原权利人所有。

- **特别致谢 [@isHarryh](https://github.com/isHarryh)**：感谢这位同样热爱《明日方舟》的开源社区开发者持续维护 [Ark-Models](https://github.com/isHarryh/Ark-Models) 项目，为社区整理了清晰的 Spine 干员模型索引（`models_data.json`）与素材仓库，让 ArkMates 得以支持在线按需获取与本地目录兼容读取。
- **版权声明**：《明日方舟》相关角色、世界观与美术素材的版权归 **上海鹰角网络科技有限公司（Hypergryph）** 所有。ArkMates 为非官方开源粉丝工具，仅供学习与个人使用，请勿用于任何商业用途。
