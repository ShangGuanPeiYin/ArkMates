<div align="center">
  <img src="./assets/icon.png" alt="ArkMates" width="96" height="96" />
  <h1>ArkMates</h1>
  <p><strong>AI 任务完成时，让《明日方舟》干员提醒你。</strong></p>
  <p><strong><a href="https://www.fromfuture.top/arkmates/">访问 ArkMates 明日方舟桌宠官网</a></strong></p>
  <p>v1.6.3 · Windows 10 / 11 x64 · Ubuntu x64 · macOS arm64 / x64</p>
  <p>
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-Setup-1.6.3.exe">Windows 安装版</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-win-x64.zip">Windows 便携版</a><br />
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-linux-amd64.deb">Ubuntu DEB</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-linux-x86_64.AppImage">Ubuntu AppImage</a><br />
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-mac-arm64.dmg">macOS arm64 DMG</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-mac-arm64.zip">arm64 ZIP</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-mac-x64.dmg">macOS x64 DMG</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.6.3/ArkMates-1.6.3-mac-x64.zip">x64 ZIP</a> ·
    <a href="https://github.com/ShangGuanPeiYin/ArkMates/releases/latest">最新发布</a>
  </p>
</div>

当你切到其他窗口时，ArkMates 会在干员头顶显示 Antigravity、OpenAI Codex 和 DSH NEXT 的运行状态。任务完成后，点击气泡就能切回对应工具。多个工具可以同时显示，番茄钟倒计时也能一起看。

<div align="center">
  <img src="./assets/screenshots/pet-hud.png" alt="桌面干员头顶的任务状态与倒计时" width="360" />
</div>

**工具监测、桌面巡逻、点击互动和定时提醒都不需要 API Key。** 想和干员聊天时，再连接自己的模型。

## 快速开始

1. **按平台安装并启动。**
   - **Windows x64** 运行 Setup 安装程序，或完整解压便携 ZIP 后启动 `ArkMates.exe`。
   - **Ubuntu x64** 在下载目录执行 `sudo apt install ./ArkMates-*-linux-amd64.deb`，或给 .AppImage 添加执行权限后双击运行。X11 下可用 `sudo apt install xdotool wmctrl` 启用窗口检测与切换，Wayland 下自动停用这两项功能。
   - **macOS** Apple 芯片选 arm64，Intel 选 x64。打开 DMG 或解压 ZIP，将 ArkMates 拖入「应用程序」。应用未签名，首次打开若被拦截，请确认来源可信后在「系统设置 → 隐私与安全性」选择「仍要打开」。窗口检测和切换需要按提示允许辅助功能及自动化权限。
2. **获取干员目录。** 在「01 干员与素材」点击「在线获取干员目录」，或选择已有的本地素材文件夹。
3. **选择干员。** 在「01 干员与素材」搜索干员，点击带「云端」标记的卡片即可下载并部署。已有 ArkPets 或 Ark-Models 素材时，点击「选择已有本地文件夹」，选中包含 `models_data.json` 的根目录。
4. **按需配置 AI 对话。** 工具监测、桌面巡逻、点击互动和番茄钟都不需要 API Key。如果想和干员聊天，需在「04 番茄钟与对话」点击「配置模型」，填写你自己的模型 API Key（或连接本地 Ollama）。

关掉设置窗口后，桌宠会继续运行。双击系统托盘图标即可重新打开设置。需要重新加载程序时，右键托盘图标选择「重启软件」。重启会中断正在进行的对话生成、下载和番茄钟。

在左侧 SQUAD 队列点选桌宠，再编辑 SLOT 旁的备注。青色徽章表示仅修改当前桌宠，炭黑徽章表示全局共享。监测器、计时器和模型接口共用，每只桌宠可分别设置接收通知、称呼、人设备注与记忆范围。隐藏保留设置，移除会删除该槽位的配置，队列至少保留一只。

**v1.6.3 更新**

- **新增** 「05 软件设置」集中管理「开机自动启动」和「启动时自动打开设置中心」。两个开关都保留原有状态，切换干员不会改变设置。
- **优化** 小窗口中，左侧的桌宠列表和干员预览可以独立于导航滚动，五个设置入口始终可见。

**v1.6.2 更新**

- **新增** 开启「开机自动启动」后，登录系统时自动加载上次部署的桌宠、服装、显示状态和各自的设置。
- **优化** 退出前保存所有桌宠的位置。巡逻中也会定期保存，Windows 注销时再保存一次。
- **修复** 关闭自主行走或锁定位置后，重启和显示器变化不再强制将桌宠移回巡逻区。

**v1.6.1 更新**

- **新增** 「已部署」列表在每只桌宠名前显示 01 至 08 的编号，与预览区的 SLOT 编号一致。隐藏桌宠保留编号，移除后按队列顺序重新编号。
- **新增** 右键系统托盘图标，在「退出 ArkMates」上方选择「重启软件」，即可重新启动桌宠。
- **修复** Windows 上干员仍在走动却无法点击或打开右键菜单时，鼠标移入会自动恢复输入，保留当前窗口焦点。
- **修复** 更新源码后重新打开设置页时，旧主进程也能正常加载干员列表和预览，并隐藏暂不可用的多桌宠操作。

**v1.6.0 更新**

- **新增** 已部署队列支持连续添加、复制、备注、隐藏和移除桌宠，最多同时部署 8 只。点击干员卡片可替换当前桌宠，点击「+ 新建部署」可保留原桌宠并增加一只。
- **新增** 每只桌宠独立保存位置、外观、巡逻、互动声音、监测动画和提醒偏好。双击干员可将同一个对话窗切换到该桌宠。
- **优化** 自动将原有桌宠迁移到首个槽位，保留旧设置和记忆。托盘可恢复隐藏的桌宠或直接编辑指定槽位。

**v1.5.2 更新**

- **新增** 发现新版本时，弹窗会列出本次改动，方便你决定是否更新。
- **新增** 已是最新版时，右键干员或托盘图标选择「检查更新」，可以回看当前版本的更新日志。
- **优化** GitHub 发布页会按类别列出更新内容。弹窗只显示摘要，点击「查看发布页」或「前往发布页」可阅读全文。

**v1.5.1 更新**　已移除启动时的四步引导和侧边栏入口。第一次点击「04 番茄钟与对话」时会显示 AI 对话指南。关闭时，指南缩向「专注提醒与快捷对话」标题右侧的问号，点击问号即可重看。聊天窗直达模型配置、记忆或档案时不会触发指南。

**v1.5.0 更新**　每次启动时检查 GitHub 最新正式版。发现新版本才弹窗。选择「下次启动提醒」会保留提示，选择「忽略此版本」后，直到有更新的版本才会再次提醒。右键干员或托盘图标选择「检查更新」，随时可以查看已忽略的版本。

- **Windows 安装版** 点「自动更新」即可下载本次更新的完整 Setup 安装包。可以在托盘图标上查看进度或在弹窗中取消。SHA-512 校验通过后桌宠会退出，安装并重新启动。请先保存正在编辑的内容。下载或校验失败时可改用发布页。
- **Windows 便携版、Ubuntu、macOS 和源码启动** 选择「前往发布页」自行更新。v1.4.6 及更早的安装版需先手动升级一次。

**v1.4.6 更新**　在线素材下载使用系统代理设置，内置下载源支持自动重试和换源。重新下载时会检查缓存，补下空文件、错误页和文件头无效的 PNG。批量下载显示成功、跳过、失败数量及首个错误原因。

**v1.4.4 更新**　新增 Ubuntu 与 macOS 安装包，支持 macOS 和 Linux X11 前台窗口检测与切换。

**v1.4.3 更新**　「04 番茄钟与对话」新增 AI 快捷对话总开关和独立的双击开关。人设、档案和记忆默认收起，喝水提醒开启后才显示间隔设置。

| 想做什么 | 设置入口 |
| --- | --- |
| 换装、管理素材、分别调节点击音效和语音 | [01 干员与素材](#01-干员与素材) |
| 调整大小、透明度、巡逻范围或锁定位置 | [02 行为与巡逻](#02-行为与巡逻) |
| 为各工具设置不同通知音，开启前台免打扰 | [03 AI 工具监测](#03-ai-工具监测) |
| 设置提醒、关闭双击聊天、连接模型、管理记忆 | [04 番茄钟与对话](#04-番茄钟与对话) |
| 设置开机启动或启动时是否打开设置中心 | [05 软件设置](#05-软件设置) |

## 01 干员与素材

右侧可按中文名、英文代号、服装名或模型 ID 搜索。左侧预览台可切换服装和动作。服装较多时，在服装栏滚动鼠标滚轮或点击箭头即可翻看。

![干员选择、服装预览和两路独立音量](./assets/screenshots/settings-operators.png)

**素材库管理** 默认收起。点击右上角的「素材库管理」，可以选择目录、同步目录、切换下载源，或使用「下载热门(5)」「全部下载」。

- **内置下载源** 默认先用 jsDelivr，也可优先选择 GitHub Raw。遇到网络中断、超时或 HTTP 5xx 时会短暂等待并重试一次。内置源仍不可用或内容校验失败时，会尝试另一个源。
- **自定义镜像** 请填写以 `http://` 或 `https://` 开头的仓库根地址，根目录中应包含 `models_data.json`。选择自定义镜像后只请求该镜像，地址无效时会显示错误。
- **排查失败** 在搜索框上方查看错误原因。超时或连接失败时请检查网络和系统代理，出现 EACCES 或 EPERM 时请检查素材目录写入权限。同步收到空索引或无有效模型的索引时会保留原目录。

单个模型按文件显示进度，批量下载按模型显示进度。收起管理区后仍可在搜索框上方点击「停止下载」，停止后不会继续重试。再次下载会跳过校验通过的文件。请在下载结束或停止后再同步或切换目录。

已有素材库时，可从「素材库管理」点击「选择目录」切换根目录。文件名中的 `#`、`?` 等特殊字符和无扩展名的 Spine JSON 骨骼文件由程序处理，无需手动改名。

### 点击音效与互动语音

- **先设默认值。** 选择「全局默认」，分别开关基建点击音效和干员语音。两路音量均默认为 65%，可在 0%～100% 之间调整。点击「试听点击效果」检查组合。
- **再按桌宠调整。** 选择「当前桌宠」并修改任一点击设置后，音效和语音均独立保存。点击「恢复跟随默认」即可重新使用全局默认值。
- **选择配音。** 支持中配和日配。两个来源都找不到中配时，会尝试日配。敌方单位只播放点击音效。连续点击会停止上一句，避免叠音。

只想连续听语音？在「04 番茄钟与对话」关闭「双击桌面干员打开对话」，保留热键和右键菜单入口。

## 02 行为与巡逻

在「桌面显示与行为参数」中调整缩放、透明度和水平翻转。想让干员固定在一处，先拖到目标位置，再打开「锁定桌面位置」。

![巡逻轨道、行走与位置策略、桌面显示参数](./assets/screenshots/settings-behavior.png)

- **划定范围。** 拖动轨道两端调整边界，拖动青色轨道平移整个区间。选中手柄后用方向键微调 1%，按住 `Shift` 每次调整 5%。步速可调至自然步速的 0.4～2.5 倍。
- **在桌面调整。** 点击「在桌面调整范围」，直接拖动左右标桩或高度手柄。编辑时干员暂停行走，点击「完成」或按 `Esc` 退出。
- **控制松手后的动作。** 「始终贴合规定水平线」控制高度，「启用水平线自主行走」控制是否走回巡逻区。关闭前者可保留拖放高度，关闭后者可让干员停在区间外。

<details>
<summary>跨屏拖放、落地与高清显示</summary>

按住干员可以拖过显示器接缝。启用水平线吸附时，从上方松手会加速下落，从下方松手会减速浮回。落稳后若仍在巡逻区外，启用自主行走的干员会以当前自然步速的 1.35 倍走回区内。途中可以再次抓住干员。

桌宠和设置页预览台会随显示器缩放调整渲染分辨率，上限为 CSS 尺寸的 4 倍。行走时保留亚像素位移，停稳后对齐物理像素。WebGL 2 下支持 Mipmap、三线性过滤和最高 4 倍各向异性过滤。

</details>

## 03 AI 工具监测

每张工具卡都可以单独开关监测、选择通知音和测试提醒。截图展示了三种设置。Antigravity 跟随默认音，Codex 使用基建收获音，DSH NEXT 静音。

![三张工具卡的独立通知音与全局免打扰设置](./assets/screenshots/settings-monitors.png)

| 设置 | 生效范围 |
| --- | --- |
| 默认通知音 | 选择「跟随默认通知音」的工具，以及番茄钟和喝水提醒 |
| 工具卡上的通知音 | 只覆盖该工具。选「静音」仍保留动作与气泡 |
| 启用通知音、通知音量 | 控制工具完成和定时提醒，不影响单击干员的音效与语音 |
| 前台窗口自动免打扰 | 对应工具在前台时只保留干员动作，不弹气泡、不响铃 |

可选双音节合成音、五种游戏音效、当前干员的信赖触摸语音、本地文件或静音。信赖触摸语音跟随干员配音语种，音量跟随通知音量。支持 MP3、WAV、OGG、M4A 和 FLAC，文件丢失或无法播放时会回退到合成音。

<details>
<summary>测试提醒正常，实际任务却没有提醒？</summary>

先确认工具卡上的监测开关已开启，再切到其他应用等待下一次任务结束，以排除前台免打扰。ArkMates 读取本机日志，工具在其他机器上运行或日志位置变化时，可能无法识别任务状态。

| 工具 | 本机检查位置 | 判断方式 |
| --- | --- | --- |
| Antigravity | `~/.gemini/antigravity/brain/<会话>/.system_generated/logs/transcript.jsonl` | 读取最近活动会话的工具调用和最终回复 |
| OpenAI Codex | `~/.codex/sessions` 下的 `rollout-*.jsonl` | 识别 `task_started` 和 `task_complete` 事件 |
| DSH NEXT | `~/.dsh/logs/desktop-next.log` 和 `~/.dsh/profiles/desktop` | 依据文件活动和随后的静默期推断完成，可能有延迟 |

</details>

## 04 番茄钟与对话

番茄钟默认专注 25 分钟，可从设置页、右键菜单或对话窗启动和停止。喝水提醒默认关闭，开启后可设置提醒间隔，默认每 45 分钟一次。

![专注提醒、对话总开关、双击与热键设置，以及折叠的人设和记忆面板](./assets/screenshots/settings-assistant.png)

| 关闭哪个开关 | 会发生什么 |
| --- | --- |
| 双击桌面干员打开对话 | 双击不再打开聊天，也不会因此打断互动语音 |
| 启用全局快捷热键 | 释放 `Alt + Shift + Space`，不改变双击和菜单设置 |
| 启用 AI 快捷对话 | 收起聊天窗、停止正在生成的回复、注销热键并隐藏聊天入口。保留模型配置、记录和记忆，专注提醒照常运行 |

打开对话窗时，干员会暂停巡逻。拖动标题栏可以移动窗口，拖动边缘或四角可以调整大小。点击「回到干员旁」会重新停靠，关闭后会保留窗口大小和置顶设置。

### 连接模型

1. 启用 AI 快捷对话，点击「配置模型」。
2. 选择 DeepSeek Flash、DeepSeek Pro、Gemini、通义千问、OpenAI 或本地 Ollama，也可手动填写兼容 OpenAI Chat Completions 的接口地址、模型名和 API Key。
3. 点击「测试连接」，成功后点「保存配置」。双击干员或按 `Alt + Shift + Space` 即可打开聊天窗。

使用本地 Ollama 时，请先启动服务并下载模型。预设地址为 `http://127.0.0.1:11434/v1`，默认模型为 `qwen2.5:7b`，可改为已安装的模型名，API Key 可填 `ollama`。

> **分享前请检查文件。** API Key 保存在本机的明文配置文件中。对话、测试连接和记忆整理可能产生服务商费用。详见[数据与隐私](#数据与隐私)。

### 干员人设与档案

展开「干员人设与档案」可设置回复风格、篇幅、称呼和补充设定。选择「明日方舟干员口吻」后，可启用世界观与官方档案。选择「简洁专业助手」时不加载角色档案和世界观。

点击聊天窗里的干员名或面板中的「查看档案」可阅读干员故事、台词，编辑专属补充。首次聊天时会按需同步已启用的档案。同步失败可以手动重试，换装和更新档案都会保留专属补充。

<details>
<summary>回复篇幅、流式输出和桌面感知</summary>

- 默认使用流式输出。点击「停止」保留已生成的内容，点击「重新生成」可替换最近一条回复。上翻历史时，点「回到底部」可继续跟随新消息。
- 简洁日常、自然丰富（默认）和详尽沉浸的默认输出上限分别为 800、2,000 和 3,200 Token。「高级对话与感知设置」可调整最大回复长度、温度和档案预算，也可关闭流式回复和动态世界书。
- 时段与对话间隔、番茄钟状态、换装与摸头等互动可分别开关。AI 工具任务完成感知默认关闭，打开后只提供近期任务完成的简要提示。情境模块不采集屏幕、网址、剪贴板、文件路径或代码正文。

</details>

### 对话记录与长期记忆

点击聊天窗里的「记忆」会自动展开并聚焦对应面板。重启后默认接着上次的会话聊。「＋ 新对话」会开启新话题并保留长期记忆。聊天窗显示最近 200 条消息，历史会话可单独切换和删除。

| 记忆作用域 | 共享范围 |
| --- | --- |
| 独立关系，共享博士资料（默认） | 干员各自保留会话和专属记忆，共享博士通用资料 |
| 完全按干员独立 | 仅使用当前干员的会话和记忆 |
| 全局连续对话 | 不同干员接续同一组会话，历史回复标注说话人 |

默认模式和独立模式下，重复部署同一干员也有各自的会话。同一槽位内换装后沿用记忆。阿米娅的升变形态共享本体记忆，异格干员和不同敌方单位各自独立。旧版全局记录可在「全局连续对话」中查看。

默认续聊时会使用最近至多 16 条消息、摘要和相关记忆。开启「自动提炼长期记忆」后，更早的未整理消息累计到 10 条时会调用所选模型整理，每次最多 100 条。关闭自动提炼后仍会保存聊天，也可以点击「立即整理记忆」。

「清空聊天记录」会保留摘要和长期记忆。「重置当前记忆」会清除当前会话及对应的长期记忆，其他会话仍保留。

## 05 软件设置

「启动设置」中的两个开关对整个软件生效，可分别开关。

- **开机自动启动** 开启后，当前用户登录系统时会启动 ArkMates。开机启动使用 Windows 登录项、macOS 应用登录项或 Linux 桌面自动启动文件。移动便携版或 AppImage 后，请在新位置重新开启。
- **启动时自动打开设置中心** 关闭后，启动时只显示桌宠和托盘。需要调整设置时，右键干员或托盘图标即可打开设置中心。

![软件设置中的两个启动开关](./assets/screenshots/settings-software.png)

重新启动会沿用队列顺序、选中项、干员服装、备注、缩放、翻转、透明度、隐藏状态和巡逻设置。位置发生变化时每 30 秒保存一次，正常退出时再保存。开启自主行走的干员会继续按巡逻范围活动，屏幕布局变化时会将桌宠移回可见区域。

## 快捷操作

| 操作 | 效果 |
| --- | --- |
| 单击干员 | 触发互动动作，按设置播放点击音效与语音 |
| 拖动干员 | 移动位置，可跨屏拖动。锁定桌面位置后不可拖动 |
| 双击干员或按 `Alt + Shift + Space` | 打开或收起快捷对话，两个入口可独立关闭 |
| 点击运行状态胶囊或完成气泡 | 切回对应的 AI 工具 |
| 右键干员 | 对话、锁定、编辑、添加、隐藏或移除桌宠 |
| 右键托盘图标 | 管理队列、启动番茄钟、调整提示音、检查更新、重启软件或退出 |
| 双击托盘图标 | 打开 PRTS 设置终端 |
| `Enter` / `Shift + Enter` | 发送消息 / 换行 |
| 图钉 / 回到干员旁 | 切换窗口置顶 / 重新停靠 |
| `Esc` | 收起聊天窗或退出桌面巡逻范围编辑 |

## 数据与隐私

启动和手动检查更新时会请求 GitHub Releases 的公开版本信息。自动检查失败时静默跳过，手动检查会显示结果。选择自动更新后，electron-updater 会向 GitHub 请求版本清单和安装包，清单请求包含更新器在本机生成的随机标识。

**API Key、聊天记录和记忆以明文保存在本机。** 不要把整个用户数据目录上传到公开仓库或附在问题反馈中。

| 内容 | 保存位置 |
| --- | --- |
| 设置、API Key、自定义音频路径 | `%APPDATA%\ArkMates\config.json` |
| 会话、摘要和长期记忆 | `%APPDATA%\ArkMates\companion-memory.json` |
| 干员档案与专属补充 | `%APPDATA%\ArkMates` 下的 `operator-lore.json`、`operator-lore-notes.json` |
| 模型与目录索引 | 用户选择的素材目录，在线获取时默认使用 `%APPDATA%\ArkMates\ark-models` |
| 游戏音频 | 素材目录下的 `arkmates-audio`，未配置素材目录时使用 `%APPDATA%\ArkMates\arkmates-audio` |

- **工具监测**只读检查本机会话和日志。监测本身不会把工具对话或代码发给模型。
- **模型连接**会向所选接口发送请求。「测试连接」仅发送简短测试消息。聊天会附带相关历史、摘要和记忆，启用干员档案时还可能附带档案、台词和专属补充。记忆整理会发送待整理的消息、摘要和记忆。
- **素材下载**按需进行。同步目录或下载模型会写入选定目录。游戏音频优先从 `torappu.prts.wiki` 获取，失败后尝试 GitHub 上的 ArknightsAssets2。语音请求路径包含干员编号与语种。自定义音频从本地读取。

## 开发与测试

源码开发推荐使用 Node.js 22，与发布工作流一致。项目使用 Electron 36.9.5、PixiJS 7 和 pixi-spine 4。

发布新版本时，在上方添加独立一行的 `**vX.Y.Z 更新**` 标题，下面每行写一条 `- **新增** 功能说明`，也可使用「优化」「修复」「移除」。运行 `node scripts/releaseNotes.js` 可预览发布正文。标签构建会从同一版本的 README 提取条目，按类别生成 GitHub Release 并附上安装说明。桌宠从该 Release 读取摘要，最多显示 5 条、240 个字符。

```powershell
git clone https://github.com/ShangGuanPeiYin/ArkMates.git
cd ArkMates
npm ci
npm test
npm start
```

在对应平台执行 `npm run dist:win`、`npm run dist:linux` 或 `npm run dist:mac` 打包。Windows 安装依赖后，也可双击根目录的 `启动方舟桌宠.vbs` 静默启动。运行 `npm run dist` 可在 `dist` 目录生成 Windows 安装包和便携 ZIP。

从旧版源码升级时，先从托盘退出旧实例，重新执行 `npm ci`。Windows 透明无框窗口依赖 [Electron 的失焦重绘修复](https://github.com/electron/electron/pull/47957)，请确认运行时版本与锁文件一致。

<details>
<summary>项目结构与主要模块</summary>

主进程负责监测、计时和运动计算，通过 `preload.js` 提供的 IPC 接口与桌宠、对话窗和设置终端通信。行走时，主进程发送位置、速度和边界，渲染端用 `requestAnimationFrame` 逐帧平滑移动整个干员图层，无需逐帧搬动原生窗口。

```text
ArkMates/
├── .github/workflows/release.yml   # 推送 v* 标签后测试、构建并发布三个平台的安装包和压缩包
├── .interface-design/system.md     # 界面设计规范
├── assets/                         # 应用和托盘图标、README 截图
├── scripts/launcher.cs             # 本地 Electron 启动器源码
├── scripts/releaseNotes.js         # 按版本提取 README 更新条目并分组
├── scripts/release-install.md      # 发布页的通用检查更新与安装说明
├── src/
│   ├── main/
│   │   ├── updates.js              # 启动检查、更新摘要、版本忽略与 Windows 安装版更新
│   │   ├── loginStartup.js         # 用户登录时自动启动与系统状态查询
│   │   ├── petManager.js           # 多桌宠窗口、鼠标、巡逻、队列和事件分发
│   │   ├── index.js                # 应用入口、窗口与托盘、IPC、计时和素材协议
│   │   ├── petWindow.js            # 透明跑道的首次显示与鼠标穿透
│   │   ├── petMouse.js             # 系统指针轮询、交互区域命中与拖拽锁定
│   │   ├── petInputWin.js          # 通过 Koffi 恢复 Windows 桌宠窗口中被隐藏的 Chromium 输入子窗口
│   │   ├── walkController.js       # 水平线巡逻、重力落地、阻尼上浮与越界自主归位
│   │   ├── walkGuide.js            # 桌面巡逻标尺、交互滑轨同步与拖拽保存
│   │   ├── chatWindow.js           # 独立对话窗、停靠避让、尺寸与置顶
│   │   ├── chatShortcut.js         # 对话总开关与热键联动、注册和注销
│   │   ├── assetCatalog.js         # 本地与云端索引、骨骼格式识别与贴图路径处理
│   │   ├── assetDownloader.js      # 系统代理请求、双向换源、取消、原子写入与批量统计
│   │   ├── assetValidation.js      # 索引条目、目录边界、文件内容与本地缓存校验
│   │   ├── audioCache.js           # 音频按需缓存、语种回退、通知音解析和路径校验
│   │   ├── configStore.js          # 默认配置、持久化与旧配置迁移
│   │   ├── llmClient.js            # OpenAI 兼容 SSE、连接测试与记忆整理
│   │   ├── loreStore.js            # 完整档案、台词、缓存升级与专属设定
│   │   ├── worldbook.js            # 动态泰拉词条与话题匹配
│   │   ├── companionPrompt.js      # 七层角色提示、档案预算与篇幅
│   │   ├── companionContext.js     # 桌面情境开关与事件过期
│   │   ├── conversationService.js  # 流式请求、停止、重生成与会话隔离
│   │   ├── memoryStore.js          # 多会话、分层记忆与旧版迁移
│   │   ├── monitors/               # Antigravity、Codex、DSH 监听器及状态管理
│   │   ├── windowHelper.js         # 跨平台前台窗口检测与切换
│   │   └── preload.js              # 主进程与渲染进程之间的接口
│   └── renderer/
│       ├── pet.*                   # Spine 画布、同层移动、状态胶囊与提醒
│       ├── chat.*                  # 对话消息、标题栏工具和多行输入
│       ├── audioPlayer.js          # 桌宠和试听共用的分通道音量、播放与取消逻辑
│       ├── renderQuality.js        # 高清超采样、Spine 纹理过滤与显示缩放监听
│       ├── skinSelection.js        # 服装选择优先级、翻页与按需下载部署
│       ├── petSettings.js          # 队列编号、部署与互动音频接口选择
│       ├── chatGuide.js            # 04 页 AI 对话指南、收起动画与焦点返回
│       └── settings.*              # PRTS 设置终端、软件启动设置、AI 对话指南、单行服装栏与双端巡逻滑轨
├── tests/                          # Node.js 单元测试，覆盖范围见下方表格
├── package.json                    # 依赖、运行脚本与跨平台打包配置
└── 启动方舟桌宠.vbs                 # 从源码静默启动
```

</details>

<details>
<summary>单元测试与覆盖范围</summary>

| 测试文件 | 覆盖范围 |
| :--- | :--- |
| [updates.test.js](./tests/updates.test.js) | 正式版比较、忽略与手动检查、安装版识别、取消下载、校验失败与发布页回退 |
| [releaseNotes.test.js](./tests/releaseNotes.test.js) | 版本匹配、日志分组、发布正文生成、弹窗摘要、旧版本兼容与手动回看 |
| [audioCache.test.js](./tests/audioCache.test.js) | 双源下载与去重、中日配回退、独立音量默认值与裁剪、换装继承、零音量跳过、工具覆盖、本地文件安全、连点取消和合成音降级 |
| [assets.test.js](./tests/assets.test.js) | 请求注入、双向换源、超时与取消、自定义镜像、空索引保护、特殊字符与无后缀骨骼、目录越界、坏缓存修复、写入失败清理、批量失败统计与错误原因 |
| [monitors.test.js](./tests/monitors.test.js) | 配置持久化、默认值合并及三种 AI 工具的状态识别 |
| [walk.test.js](./tests/walk.test.js) | 步幅与动画同步、亚像素位置、巡逻边界、拖拽落地、阻尼回升、越界归位与中断 |
| [walkGuide.test.js](./tests/walkGuide.test.js) | [巡逻标尺](./src/main/walkGuide.js) 的跨屏坐标、四种拖拽、键盘微调、穿透与退出清理 |
| [renderQuality.test.js](./tests/renderQuality.test.js) | [高清渲染](./src/renderer/renderQuality.js) 的分辨率边界、物理像素吸附、图集过滤及跨屏监听清理 |
| [operatorGroups.test.js](./tests/operatorGroups.test.js) | 干员聚合、异格与敌方区分、同名服装消歧、检索及[服装切换](./src/renderer/skinSelection.js)与下载失败保护 |
| [lore.test.js](./tests/lore.test.js) | 干员映射、完整档案、分类台词、旧版静默升级、超时与离线恢复 |
| [worldbook.test.js](./tests/worldbook.test.js) | 词条匹配优先级、上限与泛词排除 |
| [companionPrompt.test.js](./tests/companionPrompt.test.js) | 角色与助手隔离、三档篇幅、历史说话人、桌面情境开关与过期 |
| [streaming.test.js](./tests/streaming.test.js) | UTF-8 拆包、SSE 事件、接口回退、禁用时阻止请求、停止、重生成与迟到回复隔离 |
| [memory.test.js](./tests/memory.test.js) | 旧版备份与无损迁移、换装延续、分层记忆、多会话管理和摘要整理 |
| [loginStartup.test.js](./tests/loginStartup.test.js) | 软件设置页的两个启动开关、Windows 启动器和安装版路径、禁用状态、macOS 登录项、Linux 自启动文件 |
| [multiPet.test.js](./tests/multiPet.test.js) | 队列迁移、连续添加与复制、窗口路由、注销与重启时的服装和位置恢复、隐藏与锁定、退出时的延迟鼠标消息、标尺和实例隔离 |
| [petSettings.test.js](./tests/petSettings.test.js) | 队列编号与预览同步、隐藏和移除后的编号、旧主进程兼容、换装、声音设置与添加上限 |
| [petWindow.test.js](./tests/petWindow.test.js) | 透明窗口生命周期、首次绘制、托盘与重复启动、对话焦点 |
| [windowHelper.test.js](./tests/windowHelper.test.js) | 前台窗口检测、应用激活、权限与工具缺失及 Wayland 降级 |
| [petMouse.test.js](./tests/petMouse.test.js) | 跨屏坐标、缩放、静止指针命中、浮层间隙、拖拽锁定与释放、Windows 输入子窗口恢复及隐藏保护 |
| [llmConnection.test.js](./tests/llmConnection.test.js) | 模拟接口验证模型解析、连接耗时、DeepSeek 禁用思考、缺失密钥、HTTP 错误与超时 |
| [chatWindow.test.js](./tests/chatWindow.test.js) | 顶部与侧面避让、多屏与窄屏、禁用时阻止打开、尺寸记忆、置顶和巡逻暂停恢复 |
| [chatShortcut.test.js](./tests/chatShortcut.test.js) | 对话与双击开关持久化、热键注册与注销、快捷键冲突和异常处理 |
| [chatGuide.test.js](./tests/chatGuide.test.js) | 首次进入、配置持久化、问号重看、收起动画、键盘焦点与减少动态效果 |

</details>

## 致谢与版权声明

- 感谢 [@isHarryh](https://github.com/isHarryh) 维护 [Ark-Models](https://github.com/isHarryh/Ark-Models)，提供 Spine 模型和目录索引。
- 感谢 [Kengxxiao/ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData) 整理游戏数据，以及 [PRTS](https://prts.wiki/) 和 [ArknightsAssets2](https://github.com/ArknightsAssets/ArknightsAssets2) 提供音频资源。
- 仓库和安装包不附带干员模型文件、游戏音频或官方档案与台词原文。应用按需获取相关素材，版权归原权利人所有。
- 《明日方舟》相关角色、世界观、音频与美术素材的版权归 **上海鹰角网络科技有限公司（Hypergryph）** 所有。ArkMates 为非官方开源粉丝工具，仅供学习与个人使用，请勿用于任何商业用途。
