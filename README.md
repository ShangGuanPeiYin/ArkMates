<div align="center">
  <img src="./assets/icon.png" alt="ArkMates" width="96" height="96" />
  <h1>ArkMates</h1>
  <p><strong>AI 等待审批或完成任务时，让《明日方舟》干员提醒你。</strong></p>
  <p><strong><a href="https://www.fromfuture.top/arkmates/">访问 ArkMates 明日方舟桌宠官网</a></strong></p>
  <p>v1.9.7 · Windows 10 / 11 x64 · Ubuntu x64 · macOS arm64 / x64</p>
</div>

Windows 实验分支可在构建后用 `npm.cmd start -- --native-engine` 显式启动[完整业务接入模式](native/INTEGRATION.md)。独立的原生绘制程序需[单独构建并显式运行](native/README.md)。独立渲染器包解压后可双击 ArkMatesNative.exe 选择模型，双击实验版托盘图标退出。完整 Windows 实验包由 `node native/pack-app.cjs` 在 out 下单独生成，[本地打包验证](native/INTEGRATION.md#含回屏修复的完整包)记录了摘要和功能范围。解压后启动 `ArkMates Native Experimental.exe`，使用独立配置、实例锁和登录项，停用正式版更新。原版启动方式、版本和配置保持不变。原生版支持多角色并行动画和 Spine 3.8 批量求值，[第三轮实测](native/CPU.md) 记录 CPU、帧时和画质差异，尚未通过完整验收。离屏、宿主及同机对照测试分别见 `native/smoke.cjs`、`native/host-test.cjs` 和 `native/ab.cjs`。业务接入模式按 DPI 和刷新率合并绘制提交，原有业务窗口统一处理命中。切换显示分组后核对每只角色的交换链绑定，回归命令为 `node native/check-bindings.cjs $root`。`native/check-sheet.cjs` 对比合成前的物理像素，`native/full-ab.cjs` 在隔离目录内串行测量两种模式的逐宠绘制、帧时和全部应用进程开销。原生进程监听 Windows 音频端点变化，注册失败沿用浏览器设备监听。[完整进程实测](native/APP-RESULTS.md) 包含播放本地提示音前后的对照、Windows 显存和 GPU 引擎计数及未通过项目。可用 `ARK_TEST_MODELS` 指定本地素材库运行目录检索测试。原生模式支持组内增删、换装和后台解码，换装失败时仅恢复仍与失败请求匹配的角色选择，保留同期修改的缩放等设置。绘制进程意外退出后，控制器会在 30 秒内最多尝试恢复两次，保留位置、透明度和当前动作种类。使用 `node native/integration.cjs $root native 1 deploy` 在隔离环境测量满员换装与卸载回收。

[新一轮分段测量和回归](native/PHASES.md) 记录单宠与多宠的 CPU、GPU 抽样、长帧和未达标项目。隐藏测试可用 `ARK_TEST_PHASES=1`，执行 `node native/phase-summary.cjs <单场输出目录>` 汇总。全库串行验证可用 `ARK_TEST_SERIAL=1`。常驻 Electron 的替代范围和待验功能见 [Windows 宿主迁移说明](native/HOST-MIGRATION.md)。 [完整包正反顺序对照](native/PHASES.md#完整包与原版绘制对照)包含 16 场逐宠计数和未达标项。使用 `native\build-probe.cmd` 构建 Windows GPU 探针后，运行 `out\metrics\ArkProbe.exe --self-test` 检查父进程识别。

ArkMates 会在干员头顶显示 Antigravity、OpenAI Codex、DSH NEXT、Claude Code、MiniMax Code、Kimi Code 和 MiMo Code 的运行状态。收到权限请求时，干员会说「博士，这里有个权限需要你审批。」点击气泡可尝试切回对应工具。Codex、Claude Code 和 MiMo Code 的审批提醒需要先[安装本地 Hook](#03-ai-工具监测)。播放视频或玩游戏时，可在[软件设置](#05-软件设置)开启全屏自动隐藏，释放桌宠渲染资源。

<div align="center">
  <img src="./assets/screenshots/pet-hud.png" alt="桌面干员头顶的任务状态与倒计时" width="360" />
  <img src="./assets/screenshots/pet-approval.png" alt="DSH 客户端等待审批时，阿米娅提醒博士处理权限申请" width="300" />
</div>

**工具监测、桌面巡逻、点击互动和定时提醒都不需要 API Key。** 想和干员聊天时，再连接自己的模型。

## 快速开始

可在 [官网按系统、架构和文件格式选择夸克网盘下载](https://www.fromfuture.top/arkmates/#downloads)。

1. **按平台安装并启动。**
   - **Windows x64** 运行 Setup 安装程序，或完整解压便携 ZIP 后启动 `ArkMates.exe`。
   - **Ubuntu x64** 在下载目录执行 `sudo apt install ./ArkMates-*-linux-amd64.deb`，或给 .AppImage 添加执行权限后双击运行。X11 下可用 `sudo apt install xdotool wmctrl` 启用窗口检测与切换，Wayland 下自动停用这两项功能。
   - **macOS** Apple 芯片选 arm64，Intel 选 x64。打开 DMG 或解压 ZIP，将 ArkMates 拖入「应用程序」。本版使用临时签名，未经 Apple 公证。若提示「无法验证开发者」，请先核对来源和文件完整性，再参考 [Apple 的首次打开说明](https://support.apple.com/zh-cn/102445)。若提示「已损坏」，请停止打开，重新从本项目发布页下载并核对 SHA-256。若仍失败，请反馈系统版本、芯片型号和下载文件名。窗口检测和切换需要按提示允许辅助功能及自动化权限。
2. **获取干员目录。** 在「01 干员与素材」点击「在线获取干员目录」。核对保存位置后点击「确认下载」，也可点击「更改目录…」选择或新建文件夹。已有 ArkPets 或 Ark-Models 素材时，点击「选择已有本地文件夹」，选中包含 `models_data.json` 的根目录。
3. **选择干员。** 搜索干员，点击带「云端」标记的卡片，确认下载目录后即可下载并部署。已有的本地模型可直接使用。
4. **按需配置 AI 对话。** 工具监测、桌面巡逻、点击互动和番茄钟都不需要 API Key。如果想和干员聊天，需在「04 番茄钟与对话」点击「配置模型」，填写你自己的模型 API Key（或连接本地 Ollama）。

关掉设置窗口后，桌宠会继续运行。双击系统托盘图标即可重新打开设置。需要重新加载程序时，右键托盘图标选择「重启软件」。重启会中断正在进行的对话生成、下载和番茄钟。

**macOS 窗口行为**　桌宠使用非激活面板，可以跟随你切换桌面和进入原生全屏，不会单独出现在调度中心。应用默认隐藏 Dock 图标和 ⌘Tab 条目。要打开设置，请使用菜单栏中的 ArkMates 图标或重新启动应用。如果菜单栏图标创建失败，应用会恢复 Dock 入口。

在左侧 SQUAD 队列点选桌宠，再编辑 SLOT 旁的备注。青色徽章表示仅修改当前桌宠，炭黑徽章表示全局共享。监测器、计时器和模型接口共用，每只桌宠可分别设置接收通知、称呼、人设备注与记忆范围。隐藏保留设置，移除会删除该槽位的配置，队列至少保留一只。

**部署上限** 每个队列最多可部署 12 只桌宠，隐藏的桌宠也计入上限。满员后添加和复制按钮会停用，移除一只即可继续添加。

**专属待机动画**　在「行为与巡逻 → 桌面显示与行为参数 → 专属待机等待时间」中设置等待秒数（1–3600 秒，默认 30 秒）。修改后立即重新计时。在这段时间内没有点击或拖动桌宠时，支持 `Special` 的干员会在站定后播放一次专属动作，随后恢复普通待机。每只桌宠单独计时。互动、任务结束或重新显示后重新计时。没有专属动作的干员保持原样。

**资源占用**　单屏启动时，最多 12 只桌宠共用一个透明窗口和一个 WebGL 渲染器。每只桌宠仍有自己的动画、提醒和点击区域。暂时不需要的桌宠可以直接在队列里隐藏，隐藏期间暂停绘制和巡逻计时，显示后自动恢复。多屏启动时沿用独立窗口以适配各屏幕的缩放比例。

**画质与显存**　单只和多只桌宠都会在像素对齐时省去左、右和上方的透明区域，动作变大时先扩展绘制区域再绘制。带遮罩的角色保留完整绘制区域。混合显示时，如果分组能节省显存，就只为需要遮罩的那组分配遮罩缓冲。无需手动设置，分辨率、抗锯齿和动画刷新策略保持不变。

**多桌宠绘制**　工具状态、番茄钟和提醒气泡没有被前方干员遮挡时，可继续共用画布。发生遮挡、编辑巡逻线或播放落地动画时自动分层。动作范围稳定缩小后可回收多余空间。从托盘选择「显示全部桌宠」恢复多只桌宠时，同一帧恢复的角色一起绘制。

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

**下载位置** Windows 首次下载默认使用 `ArkMates.exe` 所在目录下的 `ark-models`，例如 `D:\ArkMates\ark-models`。安装版更新或卸载时保留这个文件夹。已有素材库的用户继续使用原目录。AppImage 默认保存在文件旁的 `ark-models`，源码版在项目根目录，macOS 和 DEB 版在用户数据目录下。

同步索引、下载单个模型和批量下载前都会显示保存路径，每批只确认一次。取消确认不会发起下载。目录不可写时请改选有写入权限的文件夹。下载成功后会记住所选目录，原有素材不会自动搬移。改到空文件夹下载模型时，程序会复制当前目录索引。想继续使用原来的模型，可以通过「选择目录」切回原素材库。

- **内置下载源** 默认先用 jsDelivr，也可优先选择 GitHub Raw。模型文件连续 12 秒无响应或无新数据、连接失败或校验失败时，自动切换线路。两个首选源都失败时还会尝试 jsDelivr 的 Fastly 和 Gcore 节点。只要数据持续到达，下载超过 25 秒也能继续。
- **自定义镜像** 请填写以 `http://` 或 `https://` 开头的仓库根地址，根目录中应包含 `models_data.json`。选择自定义镜像后只请求该镜像，地址无效时会显示错误。
- **排查失败** 在搜索框上方查看错误原因。超时或连接失败时请检查网络和系统代理，出现 EACCES 或 EPERM 时请检查素材目录写入权限。同步收到空索引或无有效模型的索引时会保留原目录。

**v1.9.4 模型去重** 在「干员与素材」中，已下载且图集、骨骼和全部贴图内容完全一致的模型只显示一次。卡片标注合并数量，悬停可查看其他名称和编号，也可直接搜索原名称或编号。已部署的角色、素材文件和下载统计保持不变。云端或缺失素材的条目在下载完成后才参与比对。

**v1.9.3 全屏恢复** 退出截图或全屏游戏后，如果桌宠已开始移动，窗口重建时会自动恢复行走动作、朝向和步速，无需点击角色。

**v1.9.2 素材补下载** 如果松果、断崖等模型因文件名大小写不同返回 404，可重新执行批量下载。程序先使用索引原名，遇到 404 再在同一来源尝试小写文件名，保留目录、服装编号和特殊字符。已校验的本地文件会跳过，包括离线包中已有的小写文件。

单个模型会显示当前文件、下载线路和已接收大小。能确定文件大小时，进度条随下载推进。若服务器未提供可用的大小，百分比按已完成的文件数计算，可查看字节数是否增加。批量下载按模型计数，同时显示正在传输的文件。收起管理区后仍可在搜索框上方点击「停止下载」，停止后不会继续重试。遇到旧版卡在 67% 的情况，更新后重新选择该模型即可，程序会跳过正常文件并补下缺失或被截断的 PNG。请在下载结束或停止后再同步或切换目录。

已有素材库时，可从「素材库管理」点击「选择目录」切换根目录。文件名中的 `#`、`?` 等特殊字符和无扩展名的 Spine JSON 骨骼文件由程序处理，无需手动改名。

**模型透明度** 桌宠与设置预览优先读取各贴图页的 `pma` 标记。未标记的 PNG 若来自带有 ArkPets 兼容信息、由 ArkUnpacker 在 2025 年 3 月起导出的索引，按预乘透明度加载，避免腮红变成灰圈。其他未标记素材沿用默认处理。无需重新下载或修改素材。

### 点击音效与互动语音

- **闲置后首次点击。** 首次播放、闲置约 5 秒、系统唤醒或音频设备变更后，会根据输出延迟预热约 0.36～0.9 秒。正常连点无需重复预热。短音效播完后再接语音。
- **音效异常时。** 下载过慢、解码失败或设备长时间无响应时，会按原音量尝试播放内置的合成短音。损坏的点击音效会在后台重新下载。关闭音效或将音量调为零也会关闭备用音。
- **先设默认值。** 选择「全局默认」，分别开关基建点击音效和干员语音。两路音量均默认为 65%，可在 0%～100% 之间调整。点击「试听点击效果」检查组合。
- **再按桌宠调整。** 选择「当前桌宠」并修改任一点击设置后，音效和语音均独立保存。点击「恢复跟随默认」即可重新使用全局默认值。
- **选择配音。** 在「当前桌宠」的「配音语种」下拉框中选择该干员已有的配音，再点「试听点击效果」。例如塔露拉有中配、日配和俄语，陈还有英语、韩语和中文方言。只有一种配音时会自动选中并锁定，包括仅有联动原声的干员。敌方单位只播放点击音效。连续点击会停止上一句，避免叠音。
- **随机配音。** 有两种及以上配音的干员可在「配音语种」选择「随机」。每次试听、点击互动或播放信赖触摸通知音时，从当前干员可用的语种中等概率抽取一次，连续两次可能相同。也可以把「全局默认」设为随机，单语干员仍使用唯一配音。
- **设置首选语种。** 「全局默认」支持中配、日配、英语、韩语、中文方言、俄语、意大利语、德语、法语和西班牙语。点击互动和信赖触摸通知音共用语种。切换到缺少首选配音的干员时，优先使用中配、日配或其他可用录音，切回后保留原偏好。
- **换装与更新。** 优先使用时装独立录音，缺少时查找该干员同语种的常规录音。两个下载源都确认文件不存在才尝试其他录音。软件内置语种索引，无需开启聊天。游戏新增干员或配音后，可在「04 番茄钟与对话」的干员档案中点击「同步档案库」或「更新档案」补充索引。

只想连续听语音？在「04 番茄钟与对话」关闭「双击桌面干员打开对话」，保留热键和右键菜单入口。

## 02 行为与巡逻

在「桌面显示与行为参数」中调整缩放、透明度和水平翻转。想让干员固定在一处，先拖到目标位置，再打开「锁定桌面位置」。

![巡逻轨道、行走与位置策略、桌面显示参数](./assets/screenshots/settings-behavior.png)

- **划定范围。** 拖动轨道两端调整边界，最窄可设为可用轨道的 **5%**（例如 95%～100%）。拖动青色轨道可平移整个区间。选中手柄后用方向键微调 1%，按住 `Shift` 每次调整 5%。已有区间保持不变。步速可调至自然步速的 0.4～2.5 倍。
- **在桌面调整。** 点击「在桌面调整范围」，直接拖动左右标桩或高度手柄。编辑时干员暂停行走，点击「完成」或按 `Esc` 退出。
- **控制松手后的动作。** 「始终贴合规定水平线」控制高度，「启用水平线自主行走」控制是否走回巡逻区。关闭前者可保留拖放高度，关闭后者可让干员停在区间外。

<details>
<summary>跨屏拖放、落地与高清显示</summary>

按住干员可以拖过显示器接缝。启用水平线吸附时，从上方松手会加速下落，从下方松手会减速浮回。落稳后若仍在巡逻区外，启用自主行走的干员会以当前自然步速的 1.35 倍走回区内。途中可以再次抓住干员。

从 v1.8.10 起，塔露拉等使用局部遮罩的桌宠在缩小时仍保留完整绘制区域，避免眼睛只剩轮廓。无需重新下载模型或调大尺寸。多只带遮罩的桌宠同时显示时，显存占用可能增加。

桌宠和设置页预览台会随显示器缩放调整渲染分辨率，上限为 CSS 尺寸的 4 倍。行走时保留亚像素位移，停稳后对齐物理像素。WebGL 2 下支持 Mipmap、三线性过滤和最高 4 倍各向异性过滤。

</details>

## 03 AI 工具监测

每张工具卡都可以单独开关监测、选择通知音和测试提醒。「测试审批」可预览权限提醒，「测试提醒」可预览任务完成。两者都不发起真实操作，也不能证明客户端已接通。

**审批提醒**　干员头顶会显示橙色「等待审批」标记，气泡显示 15 秒。关闭气泡后仍可点标记尝试切回原窗口。请在原客户端核对操作内容，再选择允许或拒绝。桌宠不会替你做决定，也不会显示申请中的命令或路径。

- **DSH NEXT** 直接识别本机会话日志中的申请和决定。只有旧版活动日志时无法识别审批。
- **Antigravity** 读取本机 App 会话中的工具等待状态。客户端需写入可识别的步骤状态，普通工具调用、排队和长时间未回复不会触发。
- **MiniMax Code** 从近期 `v2/observability/logs/runtime-*.log` 识别权限申请和处理结果。客户端未启用运行日志或记录已滚动时可能无法提示。
- **Kimi Code** 根据主会话中的权限请求与决定更新标记。普通提问、仅在子代理内出现的请求，以及客户端没有写入会话的请求不会提醒。
- **MiMo Code** 的运行和完成检测无需 Hook。需要审批提醒时，在 MiMo 卡片选择「安装审批 Hook」，确认后重启客户端。支持文件 Hook 的客户端会加载配置目录下的 `hooks/arkmates-approval.js`，申请时创建以会话 ID 哈希命名的空文件，处理完或会话空闲时清除。可在同一张卡片移除脚本。
- **Codex 和 Claude Code** 需要能运行 `node` 的 Node.js 环境。在相应工具卡点「安装审批 Hook」，确认后会在工具配置目录中写入 `arkmates-approvals/notifyApproval.cjs`，并向 `hooks.json`（Codex）或 `settings.json`（Claude Code）添加 `PermissionRequest` 处理程序。按需在原客户端重开会话。Codex 还需在「设置 → Hooks」或 CLI 的 `/hooks` 中审核并信任这条命令。可在同一张卡点「移除审批 Hook」。关闭监测会停止桌宠提醒，移除 Hook 才会停止客户端调用脚本。

Codex 和 Claude Code 的脚本仅创建以会话文件名哈希命名的空标记，监测器按修改时间和工具结果更新状态。客户端需要提供本机会话文件及其路径。没有触发 Hook 的审批不会提示，其他 Hook 立即作出决定时可能短暂提示。同一会话内的并行申请共用一个标记，收到后续工具结果或任务结束才会清除，耗时工具可能晚一些恢复显示。参见 [Codex Hooks](https://learn.chatgpt.com/docs/hooks) 和 [Claude Code Hooks](https://code.claude.com/docs/en/hooks#permissionrequest)。

**运行标记** 跟随正在处理的任务。只打开客户端不会持续显示标记。同一工具的多个会话共用一个标记，其中一个完成时，其他任务仍会保持运行状态。启动时会尝试恢复近期未结束的任务，不重播历史完成提醒。连续 30 分钟没有会话活动时会清除标记，不发完成提醒。

**Claude Code 默认开启。** 从终端或 VS Code 官方插件发起新任务，干员头顶会显示「Claude Code 运行中…」。多个会话共用一个状态标记，每轮回复完成时分别提醒。工具调用和思考片段不触发完成提醒。已有历史不会在启动时重播。

完成提醒只读本机的 Claude Code 会话文件，不需要 API Key。若自定义了 `CLAUDE_CONFIG_DIR`，请确保启动 ArkMates 的环境也能读取同一变量。仅远程主机有记录、未保存本地会话或使用普通 Claude 网页与桌面聊天时无法监测。

Claude Code 的免打扰需要识别到受支持的终端或编辑器，且标题含「Claude Code」。点击状态或气泡时，如果没有匹配窗口或有多个候选窗口，桌宠不会猜测该切到哪个窗口。

![四张工具卡的独立通知音与全局免打扰设置](./assets/screenshots/settings-monitors.png)

| 设置 | 生效范围 |
| --- | --- |
| 默认通知音 | 选择「跟随默认通知音」的工具，以及番茄钟和喝水提醒 |
| 工具卡上的通知音 | 只覆盖该工具。选「静音」仍保留动作与气泡 |
| 启用通知音、通知音量 | 控制审批、工具完成和定时提醒，不影响单击干员的音效与语音 |
| 朗读审批提醒 | 默认使用系统本地普通话语音，多只干员只读一次。关闭或系统没有可用语音时使用工具通知音。静音时只显示动作与文字 |
| 前台窗口自动免打扰 | 对应工具在前台时只保留干员动作，不弹气泡、不响铃。运行标记会先更新，无需等待前台窗口检查 |

可选双音节合成音、五种游戏音效、当前干员的信赖触摸语音、本地文件或静音。信赖触摸语音跟随干员配音语种，音量跟随通知音量。支持 MP3、WAV、OGG、M4A 和 FLAC，文件丢失或无法播放时会回退到合成音。

<details>
<summary>测试提醒正常，实际任务却没有提醒？</summary>

先确认工具卡上的监测开关已开启，再切到其他应用等待下一次任务结束，以排除前台免打扰。ArkMates 读取本机日志，工具在其他机器上运行或日志位置变化时，可能无法识别任务状态。

| 工具 | 本机检查位置 | 判断方式 |
| --- | --- | --- |
| Antigravity | `~/.gemini/antigravity/brain/<会话>/.system_generated/logs/transcript.jsonl` 和同一应用目录下的 `conversations/<会话>.db` | 按会话读取用户输入、工具调用和最终回复，检查近期工具步骤的 WAITING 状态 |
| OpenAI Codex | `~/.codex/sessions` 或 `$CODEX_HOME/sessions` 下的 `rollout-*.jsonl` | 按文件追踪新增记录，用任务开始、执行进度、完成和中断事件判断状态。自定义路径需让 ArkMates 也能读取相同的环境变量 |
| DSH NEXT | `~/.dsh/sessions` 下的 `session.v4.jsonl.zstd` 和 `~/.dsh/storages/session_projcache/sessions` | 直接识别任务起止和中断事件，用会话缓存补充缺失记录。没有这些记录的旧版依据 `~/.dsh/logs/desktop-next.log` 的活动和静默期估算，可能有误差 |
| Claude Code | `~/.claude/projects/<项目>/*.jsonl` 或 `$CLAUDE_CONFIG_DIR/projects` | 识别用户输入、最终回复的 `end_turn` 和 `turn_duration`。中断或连续 30 分钟无日志写入时清除运行状态，不发送完成提醒 |
| [MiniMax Code](https://github.com/MiniMax-AI/minimax-code) | `~/.minimax/v2/sqlite/runtime-state.sqlite`，支持 `MINIMAX_DATA_DIR`、`MINIMAX_PROFILE` | 读取主会话的轮次和完成结果，失败与中断不报完成。旧版仅在观察到任务开始后提醒 |
| [Kimi Code](https://github.com/MoonshotAI/kimi-code) | `~/.kimi-code/sessions`、`~/.kimi/sessions`，支持 `KIMI_CODE_HOME`、`KIMI_SHARE_DIR` | 读取主会话 `agents/main/wire.jsonl` 或旧版 `wire.jsonl`，识别开始、完成、失败和中断 |
| [MiMo Code](https://github.com/XiaomiMiMo/MiMo-Code) | `~/.local/share/mimocode/mimocode.db`、`~/.mimocode_home/data/mimocode.db` 及平台数据目录，支持 `MIMOCODE_HOME`、`MIMOCODE_DB` | 检查主会话最后一条消息的状态与结束原因。中间工具步骤不报完成 |

三个新增工具的监测默认开启。需要客户端在本机写入兼容格式的记录，普通网页聊天、纯远端会话和仅在其他工具内选用同名模型不在监测范围内。使用自定义目录时，请让 ArkMates 读取相同的环境变量。终端或编辑器窗口需带可识别的工具标题，多个窗口匹配时不会自动选择。

Windows 和 macOS 会监听 Codex 与 DSH 会话目录的变化，合并短时间内的连续写入后立即检查。文件通知不可用时仍会定时检查。客户端写入本机记录前，桌宠无法得知最新任务状态。

</details>

## 04 番茄钟与对话

番茄钟默认专注 25 分钟，可从设置页、右键菜单或对话窗启动和停止。喝水提醒默认关闭，开启后可设置提醒间隔，默认每 45 分钟一次。

**明日方舟日常提醒（v1.9.5）** 在「专注提醒与快捷对话」的喝水提醒下方开启。默认每个游戏日首次启动后延迟 30 秒提醒，另在 19:00、22:00 提醒，23:00 至 08:00 免打扰。默认北京时间 04:00 刷新，可更改固定 UTC 偏移和刷新时间。可选重复、补提醒、指定干员、动作、声音与自定义台词。提醒时间和添加控件在空间足够时同排显示。「测试提醒」展示正式气泡和操作反馈，不会写入打卡记录。

**日常语音** 打开「播放提醒干员的『戳一下』语音」后，正式和测试提醒都会播放一次提醒干员的互动语音。配音语种跟随该桌宠，音量和静音跟随全局通知设置，独立于点击音效和 AI 工具的通知音选择。没有配音、获取超过 3 秒或播放失败时使用双音提示。打卡、跳过、延后和撤销不会重复播放。新配置默认开启，升级保留已保存的开关。

点击气泡、右键桌宠的「明日方舟日常」子菜单或设置页即可完成、跳过、延后或撤销。延后到指定时间前暂停普通提醒。完成或跳过后本游戏日不再提醒。所有桌宠共用本地 daily.json，仅一只可见且接收提醒的桌宠发言。状态由用户手动确认，不访问游戏账号。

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

**对话设定补充（可选）** 按桌宠分别保存。设置页只显示状态、字数和「添加设定」或「编辑设定」按钮。点击后打开独立窗口，可最大化、分段编辑和查看实时字数。切换队列中的桌宠后，窗口仍编辑打开时的那只桌宠。

点击「保存」更新设定并关闭窗口。「清空」仅清空草稿，保存后才生效。取消或关闭时有未保存的修改，会提示保存、不保存或继续编辑。原有设定会保留，桌宠端取消了 500 字上限。每轮对话都会发送这段设定，实际可用长度受模型上下文容量限制。

![独立编辑窗口中的当前桌宠、长文设定、字数和保存按钮](./assets/screenshots/companion-note.png)

点击聊天窗里的干员名或面板中的「查看档案」可阅读干员故事、台词，编辑专属补充。首次聊天时会按需同步已启用的档案。同步失败可以手动重试，换装和更新档案都会保留专属补充。

<details>
<summary>回复篇幅、流式输出和桌面感知</summary>

- 默认使用流式输出。点击「停止」保留已生成的内容，点击「重新生成」可替换最近一条回复。上翻历史时，点「回到底部」可继续跟随新消息。
- 简洁日常、自然丰富（默认）和详尽沉浸的默认输出上限分别为 800、2,000 和 3,200 Token。「高级对话与感知设置」可调整最大回复长度、温度和档案预算，也可关闭流式回复和动态世界书。
- **本地 AI 超时（v1.9.6）** 展开「干员人设与档案 → 高级对话与感知设置」，可将等待时间设为 10～3600 秒，默认 600 秒，自动保存并从下一次请求生效。大型模型长时间停留在 Processing Prompt 时，可试 900 或 1200 秒。流式回复每收到新正文就重新计时，仍可手动停止。非流式请求、测试连接和记忆整理也使用此设置。
- 桌宠按接口地址判断是否使用本地超时，支持 localhost、回环地址、局域网私有 IP 和 .local 域名。公网域名（包括经公网域名转发的本地服务）仍使用云端超时。模型服务或代理自身的超时需要单独调整。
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

「启动与显示」中的开关对所有桌宠生效。

- **开机自动启动** 开启后，当前用户登录系统时会启动 ArkMates。开机启动使用 Windows 登录项、macOS 应用登录项或 Linux 桌面自动启动文件。移动便携版或 AppImage 后，请在新位置重新开启。
- **启动时自动打开设置中心** 关闭后，启动时只显示桌宠和托盘。需要调整设置时，右键干员或托盘图标即可打开设置中心。
- **全屏时自动隐藏桌宠** 默认关闭。开启后，前台应用进入全屏时会卸载所有屏幕上的桌宠渲染窗口，暂停巡逻和鼠标检测。退出全屏或切回普通窗口后约 1 到 2 秒开始重新加载。位置、手动隐藏状态和已部署队列保留。全屏期间后台监测与计时继续，桌宠气泡和声音不会补播。关闭开关立即恢复。Windows 会区分普通最大化和全屏，macOS 依据当前原生全屏 Space 并保留演示状态回退，Linux X11 需要 `xprop`，Wayland 暂不支持。关闭该开关时，macOS 桌宠仍会显示在原生全屏 Space 上；启用贴地且未锁定位置的桌宠会按所在屏幕下边缘定位，退出全屏后回到 Dock 上方。逐屏识别依赖 macOS 私有接口 SkyLight。某块屏幕暂时无法识别时会保留该屏幕上次确认的布局。接口不可用时，自动隐藏和更新免打扰仍可使用系统演示状态。

![Windows 安装版的启动设置与软件更新](./assets/screenshots/settings-software.png)

重新启动会沿用队列顺序、选中项、干员服装、备注、缩放、翻转、透明度、隐藏状态和巡逻设置。位置发生变化时每 30 秒保存一次，正常退出时再保存。开启自主行走的干员会继续按巡逻范围活动，屏幕布局变化时会将桌宠移回可见区域。

### 软件更新

从 v1.9.7 起，Windows 安装版在应用内下载后续更新时会尝试复用本地缓存的安装包。缺少旧包、分块索引或服务器不支持分段下载时，会回退到完整下载。两种方式均校验完整安装包的 SHA-512。首次安装和手动下载仍使用完整包。

在「05 软件设置 → 软件更新」中查看当前版本、上次检查时间和更新日志。点击「检查更新」立即查询正式版，手动检查可查看已忽略或延后的版本。右键干员或托盘图标也能查看更新及下载进度。

- **检查时间** 默认在启动约 10 秒后检查，15 分钟内重启可复用上次成功结果。常驻时默认每天检查一次，也可选每 6 小时、12 小时、3 天或每周一次。启动检查和定期检查可分别关闭。休眠期间错过的检查会在恢复后合并执行。
- **稍后提醒** 可选择 1 小时后、6 小时后、明天上午 9 点、3 天后、7 天后或下次启动。直接关闭新版本提醒或按 `Esc` 默认延后 24 小时。已预约的提醒不依赖定期检查开关。
- **忽略此版本** 只跳过这一个版本，可在软件设置中点「恢复提醒」。后续新版本正常通知。
- **免打扰** 锁屏时暂缓自动弹窗。默认还会避开全屏应用，Windows 检测前台窗口，macOS 依据原生全屏 Space 类型并回退检查演示状态，Linux X11 需要 `xprop`。Wayland 和缺少检测工具的环境无法识别全屏。
- **下载与安装** Windows 安装版可在后台下载，显示进度、速度与预计剩余时间，支持取消和重试。「自动下载更新包」默认关闭。校验通过后选「立即重启安装」「稍后安装」，或勾选「退出软件时安装此版本」。退出安装只针对本次下载，可在退出前取消勾选。重启前请保存内容，AI 回复、素材下载和番茄钟可能中断。
- **其他版本** Windows 便携版、Ubuntu 和 macOS 打开对应架构的官方安装包链接。源码运行时打开版本发布页。升级后首次启动会展示一次本版摘要，可随时回看完整发布日志。

## 快捷操作

| 操作 | 效果 |
| --- | --- |
| 单击干员 | 触发互动动作，按设置播放点击音效与语音 |
| 拖动干员 | 移动位置，可跨屏拖动。锁定桌面位置后不可拖动 |
| 双击干员或按 `Alt + Shift + Space` | 打开或收起快捷对话，两个入口可独立关闭 |
| 点击状态标记、审批或完成气泡 | 尝试切回对应的 AI 工具 |
| 右键干员 | 对话、锁定、编辑、添加、隐藏或移除桌宠 |
| 右键托盘图标 | 管理队列、启动番茄钟、调整提示音、检查更新、重启软件或退出 |
| 双击托盘图标 | 打开 PRTS 设置终端 |
| `Enter` / `Shift + Enter` | 发送消息 / 换行 |
| 图钉 / 回到干员旁 | 切换窗口置顶 / 重新停靠 |
| `Ctrl + S`（macOS 也可用 `⌘ + S`） | 保存对话设定补充并关闭编辑窗口 |
| `Esc` | 收起聊天窗、关闭对话设定编辑窗或退出桌面巡逻范围编辑 |

## 数据与隐私

### 可选错误反馈

模型加载失败、WebGL 上下文丢失、渲染或 GPU 进程异常退出时，PRTS 异常反馈窗口会说明情况并列出报告内容。图形或窗口渲染进程的退出码仅供本机排查，不会上传。反馈窗口无法正常加载时会改用系统对话框。没有配置接收服务的构建不启用反馈。

同一故障每次运行最多提示一次。默认选中「不发送」，发送前按 Esc、关闭窗口或取消均不会上传。选择「发送本次报告」只授权这一次提交，关闭窗口无法撤回已发出的请求。反馈窗口会区分已接收、校验失败（HTTP 400）、达到提交上限（HTTP 429）和未确认送达。发送失败不会自动重试，退出后不保留待发报告。服务端每五分钟同步正式版，公开版本列表不可用时核对官方最新发布页。1.8.8 起的旧版无需重装。

正文仅含版本、系统平台、处理器架构、故障模块和固定错误码。没有账号、设备标识、聊天内容、密钥、调用栈、原始错误消息、日志或本机路径。连接时 Cloudflare 会接触网络地址，应用不会把 IP 写入统计表或转发给 GitHub。Cloudflare D1 按五项组合汇总次数，开发者通过 GitHub 私有 Issues 查看。计数不能用于确定用户人数。服务端与验证说明见 [reports](./reports/README.md)。

启用自动检查或手动检查时会请求 GitHub Releases 的公开版本信息。自动检查失败时静默延后重试，手动检查会显示结果。Windows 安装版开始下载时，electron-updater 会向 GitHub 请求版本清单和安装包，清单请求包含更新器在本机生成的随机标识。

**API Key、聊天记录和记忆以明文保存在本机。** 不要把整个用户数据目录上传到公开仓库或附在问题反馈中。

| 内容 | 保存位置 |
| --- | --- |
| 设置、API Key、自定义音频路径 | `%APPDATA%\ArkMates\config.json` |
| 更新偏好、版本摘要、提醒时间和已读记录 | `%APPDATA%\ArkMates\update-state.json` |
| 会话、摘要和长期记忆 | `%APPDATA%\ArkMates\companion-memory.json` |
| 干员档案与专属补充 | `%APPDATA%\ArkMates` 下的 `operator-lore.json`、`operator-lore-notes.json` |
| 同步档案时补充的配音索引 | `%APPDATA%\ArkMates\voice-index.json`，仅记录模型编号和语种 |
| 模型与目录索引 | 下载前确认的素材目录。Windows 默认使用 `安装目录\ark-models`，旧版已有的 `%APPDATA%\ArkMates\ark-models` 仍可使用 |
| 游戏音频 | 随素材库按需缓存到其下的 `arkmates-audio` |

- **工具监测**只读检查本机会话、日志和审批标记。仅在确认安装或移除审批 Hook 时更新对应工具配置。监测本身不会把工具对话或代码发给模型。
- **模型连接**会向所选接口发送请求。「测试连接」仅发送简短测试消息。聊天会附带相关历史、摘要和记忆，启用干员档案时还可能附带档案、台词和专属补充。记忆整理会发送待整理的消息、摘要和记忆。
- **素材下载**按需进行。同步目录或下载模型会写入选定目录。游戏音频优先从 `torappu.prts.wiki` 获取，失败后尝试 GitHub 上的 ArknightsAssets2。语音请求路径包含干员编号与语种。自定义音频从本地读取。

## 开发与测试

发布维护流程见 [项目协作约定](./AGENTS.md)。默认保持在 `1.x.y` 系列，常规更新递增补丁号，大型功能更新可递增次版本号。构建、安装包校验和官网准备在后台完成，仅在必要时短暂操作桌面。

源码开发推荐使用 Node.js 22，与发布工作流一致。项目使用 Electron 36.9.5、PixiJS 7 和 pixi-spine 4。

版本记录统一写入 [CHANGELOG.md](./CHANGELOG.md)。运行 `node scripts/releaseNotes.js` 可预览当前版本的 GitHub Release 正文。

运行 `node scripts/updateVoiceIndex.js` 可从 [ArknightsGameData 的语音表](https://github.com/Kengxxiao/ArknightsGameData/blob/master/zh_CN/gamedata/excel/charword_table.json) 重新生成内置语种索引，不打包台词或录音。

发布后同步核对[官网](https://www.fromfuture.top/arkmates/)的主下载按钮、三个平台的八个文件和版本号。官网在打开时检查 GitHub 最新正式版，接口不可用或附件不完整时保留上次发布时写入的完整下载链接。

```powershell
git clone https://github.com/ShangGuanPeiYin/ArkMates.git
cd ArkMates
npm ci
npm test
npm start
```

发布包只保留简体中文、繁体中文和美式英语的 Electron 界面资源，其他系统语言可能回退到英语。PixiJS 和 Spine 使用页面直接加载的浏览器构建，开发和测试仍通过 npm 安装完整依赖。打包时由 `scripts/verify-renderer.js` 检查桌宠及设置页面引用的脚本，并逐字节核对渲染库。

在对应平台执行 `npm run dist:win`、`npm run dist:linux` 或 `npm run dist:mac` 打包。Windows 安装依赖后，也可双击根目录的 `启动方舟桌宠.vbs` 静默启动。运行 `npm run dist` 可在 `dist` 目录生成 Windows 安装包和便携 ZIP。

在 macOS 打包后执行 `bash scripts/verify-macos.sh`，分别解压 ZIP 和挂载 DMG，检查应用和嵌套组件的签名、架构与版本，并用本机架构的可执行文件运行 Electron 的 Node 模式。此项检查不验证 Apple 公证或首次打开时的系统放行结果。

从旧版源码升级时，先从托盘退出旧实例，重新执行 `npm ci`。Windows 透明无框窗口依赖 [Electron 的失焦重绘修复](https://github.com/electron/electron/pull/47957)，请确认运行时版本与锁文件一致。

<details>
<summary>项目结构与主要模块</summary>

主进程负责监测、计时和运动计算，通过 `preload.js` 提供的 IPC 接口与桌宠、对话窗和设置终端通信。行走时，主进程发送位置、速度和边界，渲染端用 `requestAnimationFrame` 逐帧平滑移动整个干员图层，无需逐帧搬动原生窗口。

```text
ArkMates/
├── .github/workflows/release.yml   # 测试、构建并发布三平台安装包，核对报告服务版本
├── .interface-design/system.md     # 界面设计规范
├── assets/                         # 应用和托盘图标、README 截图
├── CHANGELOG.md                    # 版本记录与发布说明来源
├── reports/                        # 错误报告接收、正式版同步和私有仓库汇总
├── scripts/installer.nsh           # Windows 更新和卸载时保留素材库
├── scripts/launcher.cs             # 本地 Electron 启动器源码
├── scripts/releaseNotes.js         # 按版本提取更新条目并分组
├── scripts/updateVoiceIndex.js     # 从游戏数据提取可用配音
├── scripts/release-install.md      # 发布页的通用检查更新与安装说明
├── scripts/verify-macos.sh         # 校验两种架构的 DMG 和 ZIP 内的应用
├── src/
│   ├── petLimit.js                 # 队列、托盘和桌面点击区域共用的部署上限
│   ├── voiceLanguages.js           # 全局和当前桌宠的语种、随机选项与回退提示
│   ├── main/
│   │   ├── updates.js              # 正式版及平台附件检查、下载校验和安装
│   │   ├── updateManager.js        # 启动及定期检查、提醒调度、下载与安装选择
│   │   ├── reporter.js             # 报告预览、逐次授权和发送
│   │   ├── reportWindow.js / reportPreload.js  # 隔离的反馈窗口和授权接口
│   │   ├── reportSchema.js         # 客户端和云端共用的字段白名单
│   │   ├── updateState.js          # 更新偏好和单版本延后记录
│   │   ├── updateHost.js           # 更新窗口、托盘、休眠与安装前提醒
│   │   ├── updateQuiet.js          # 按需检测前台全屏状态，读取 macOS Space 类型与显示器映射
│   │   ├── fullscreenPets.js       # 根据全屏状态卸载和恢复桌宠，逐显示器过滤短暂焦点切换
│   │   ├── fullscreenDisplayProbe.js  # 主进程侧全屏探测 worker 客户端，超时后等待旧线程退出再重试
│   │   ├── fullscreenDisplayWorker.js # 在独立线程读取 macOS 当前 Space 与显示器映射
│   │   ├── updatePreload.js        # 仅向更新弹窗开放更新操作
│   │   ├── loginStartup.js         # 用户登录时自动启动与系统状态查询
│   │   ├── petManager.js           # 多桌宠窗口、鼠标、巡逻状态恢复、队列和事件分发
│   │   ├── index.js                # 应用入口、窗口与托盘、IPC、计时和素材协议
│   │   ├── petSurface.js           # 单屏共享窗口、各角色坐标、可见性与鼠标穿透
│   │   ├── surfaceIpc.js           # 按发送窗口和角色 ID 校验事件，批量接收命中区域
│   │   ├── petWindow.js            # 透明跑道与 macOS 非激活面板的首次显示与鼠标穿透
│   │   ├── petMouse.js             # 系统指针轮询、交互区域命中与拖拽锁定
│   │   ├── petInputWin.js          # 通过 Koffi 恢复 Windows 桌宠窗口中被隐藏的 Chromium 输入子窗口
│   │   ├── walkController.js       # 水平线巡逻、重力落地、阻尼上浮与越界自主归位
│   │   ├── walkGuide.js            # 桌面巡逻标尺、交互滑轨同步与拖拽保存
│   │   ├── chatWindow.js           # 独立对话窗、停靠避让、尺寸与置顶
│   │   ├── companionNoteWindow.js / companionNotePreload.js  # 按桌宠打开设定窗口、保存与关闭确认
│   │   ├── chatShortcut.js         # 对话总开关与热键联动、注册和注销
│   │   ├── assetRoot.js            # 下载路径确认、旧库识别与新目录初始化
│   │   ├── assetCatalog.js         # 本地与云端索引、模型内容去重、骨骼格式识别、贴图路径与 PMA 标记处理
│   │   ├── assetDownloader.js      # 流式进度、断流换源、取消、原子写入与批量统计
│   │   ├── assetValidation.js      # 索引条目、目录边界、PNG 首尾与本地缓存校验
│   │   ├── audioCache.js           # 音频按需缓存、语种回退、通知音解析和路径校验
│   │   ├── voiceCatalog.js         # 干员、时装、联动配音匹配与增量更新
│   │   ├── voiceIndex.json         # 离线可用的模型语种索引
│   │   ├── daily.js                # 游戏日调度与打卡存储
│   │   ├── configStore.js          # 默认配置、持久化与旧配置迁移
│   │   ├── llmClient.js            # OpenAI 兼容 SSE、本地等待计时、连接测试与记忆整理
│   │   ├── loreStore.js            # 完整档案、台词、缓存升级与专属设定
│   │   ├── worldbook.js            # 动态泰拉词条与话题匹配
│   │   ├── companionPrompt.js      # 七层角色提示、档案预算与篇幅
│   │   ├── companionContext.js     # 桌面情境开关与事件过期
│   │   ├── conversationService.js  # 流式请求、停止、重生成与会话隔离
│   │   ├── memoryStore.js          # 多会话、分层记忆与旧版迁移
│   │   ├── monitors/               # 七款工具的监听器及状态管理
│   │   │   ├── approvalHooks.js    # 安装、移除 Codex、Claude Code 与 MiMo 审批 Hook
│   │   │   ├── databaseMonitor.js  # 只读 SQLite 会话状态与短任务去重
│   │   │   ├── minimaxMonitor.js   # MiniMax Code 轮次及运行日志
│   │   │   ├── kimiMonitor.js      # Kimi Code 主会话新旧版 Wire 记录
│   │   │   ├── mimoMonitor.js      # MiMo Code 主会话消息状态
│   │   │   ├── mimoApproval.mjs    # MiMo Code 可选本地审批标记脚本
│   │   │   ├── notifyApproval.cjs  # 客户端调用的本地审批标记脚本
│   │   │   ├── dshTurns.js         # 从 DSH 分帧压缩日志中提取任务起止与审批事件
│   │   │   └── sessionMonitor.js   # 文件监听、会话状态汇总、增量读取和中断清理
│   │   ├── windowHelper.js         # 跨平台前台窗口检测与切换
│   │   └── preload.js              # 主进程与渲染进程之间的接口
│   └── renderer/
│       ├── pet.*                   # Spine 画布、专属待机、同层移动、状态胶囊与提醒
│       ├── report.*                # PRTS 异常说明、报告预览与发送结果
│       ├── chat.*                  # 对话消息、标题栏工具和多行输入
│       ├── companionNote.* / noteLength.js  # 对话设定编辑器与字数统计
│       ├── audioPlayer.js          # 日常语音、解码缓存、输出预热、顺序播放、超时恢复与取消
│       ├── click-fallback.wav      # 本地合成的备用点击音，含预热段
│       ├── petHost.js              # 桌宠挂载、独立事件分发和统一命中采样
│       ├── petScene.js             # 单只直绘、多只遮罩分组、浮层遮挡判断、合并恢复绘制与显卡兼容回退
│       ├── petStage.js             # 保持原投影与像素密度，三边透明区域裁剪、遮罩保护与按姿势扩缩
│       ├── modelCache.js           # 透明度加载、模型共享、引用计数和闲置资源回收
│       ├── renderQuality.js        # 高清超采样、Spine 纹理过滤与显示缩放监听
│       ├── skinSelection.js        # 服装选择优先级、翻页与按需下载部署
│       ├── petSettings.js          # 队列编号、部署与互动音频接口选择
│       ├── chatGuide.js            # 04 页 AI 对话指南、收起动画与焦点返回
│       ├── update.html / update.css / updateUI.js  # 更新弹窗和设置页更新面板
│       ├── dailySettings.js、daily.css # 日常提醒设置和打卡面板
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
| [updates.test.js](./tests/updates.test.js) | 正式版附件、平台匹配、取消重试、清单校验和退出安装授权 |
| [updateManager.test.js](./tests/updateManager.test.js) | 启动和定期调度、恢复、提醒期限、忽略、下载与升级介绍 |
| [updateQuiet.test.js](./tests/updateQuiet.test.js) | 全屏判断、macOS Space 类型与逐显示器映射、失败回退和不支持平台的回退 |
| [updateUI.test.js](./tests/updateUI.test.js) | 设置面板和更新弹窗的按钮、进度、错误及状态切换 |
| [reporter.test.js](./tests/reporter.test.js)、[reportSchema.test.js](./tests/reportSchema.test.js)、[reportWorker.test.js](./tests/reportWorker.test.js) | 授权与取消、发送结果、退出码隔离、窗口回退、正式版同步与备用地址校验、字段过滤、限流、私有仓库校验与合并重试 |
| [releaseNotes.test.js](./tests/releaseNotes.test.js) | 版本匹配、日志分组、发布正文生成、弹窗摘要、旧版本兼容与手动回看 |
| [audioCache.test.js](./tests/audioCache.test.js) | 日常语音与通知隔离、双源下载去重、中日配回退、独立音量与继承、零音量跳过、工具覆盖、本地文件安全、空闲和系统唤醒、高延迟设备、坏缓存修复、慢下载、播放停滞、备用音顺序与连点取消 |
| [voiceCatalog.test.js](./tests/voiceCatalog.test.js) | 随机选项门槛与逐次抽取、逐条核对语种路径、单语与联动原声、全局及桌宠偏好、换装、试听、信赖触摸、双源缺失、离线复用与档案更新 |
| [assetRoot.test.js](./tests/assetRoot.test.js) | 默认位置、已有素材库、取消确认、不可写时重选、新目录下载与复用 |
| [assets.test.js](./tests/assets.test.js) | 大小写兼容、离线素材识别、断点补下载、慢速贴图进度、无响应与断流换源、传输中取消、压缩响应、长度校验、截断 PNG 补下、自定义镜像、空索引保护、特殊字符与无后缀骨骼、目录越界、写入失败清理、批量失败统计与错误原因 |
| [monitors.test.js](./tests/monitors.test.js) | 配置持久化、默认值合并及 Antigravity、Codex 和 DSH 状态识别 |
| [codeMonitors.test.js](./tests/codeMonitors.test.js) | MiniMax 新旧数据库、Kimi 两代会话、MiMo 工具步骤与审批 Hook、七款工具并发和独立通知音 |
| [fullscreenPets.test.js](./tests/fullscreenPets.test.js) 与 [petSurface.test.js](./tests/petSurface.test.js) | 全屏开关、焦点抖动、过期结果、逐屏全屏状态、局部读取失败和恢复、单屏与多屏卸载重建、窗口加载期间开始行走、再次暂停和手动隐藏状态 |
| [fullscreenDisplayProbe.test.js](./tests/fullscreenDisplayProbe.test.js) | 全屏探测线程复用、独立超时计时和超时后限制并发、活动空间缓存与挂起请求清理 |
| [approval.test.js](./tests/approval.test.js) | DSH 请求与决定、Antigravity 步骤与数据库、Codex 和 Claude Code Hook 安装与运行、并行会话、状态标记及朗读 |
| [sessionMonitor.test.js](./tests/sessionMonitor.test.js) | 长任务恢复、文件时间不更新、多会话并行、启动顺序、分段写入、DSH 压缩日志分次写入、延迟缓存去重、中断和短任务 |
| [claudeCodeMonitor.test.js](./tests/claudeCodeMonitor.test.js) | 无安装环境、自定义目录、历史去重、工具调用、思考、子代理、异常中断、并发项目、四工具共存和独立通知音 |
| [idleSpecial.test.js](./tests/idleSpecial.test.js) | 专属待机默认时长、分宠保存、自定义计时、延后、重置和取消 |
| [walk.test.js](./tests/walk.test.js) | 步幅与动画同步、亚像素位置、巡逻边界、拖拽落地、阻尼回升、越界归位与中断 |
| [daily.test.js](./tests/daily.test.js) | 语音开关持久化、启动去重、时区与游戏日、免打扰、补提醒、延后与打卡持久化 |
| [walkGuide.test.js](./tests/walkGuide.test.js) | [巡逻标尺](./src/main/walkGuide.js) 的跨屏坐标、5% 最小区间、四种拖拽、键盘微调、穿透与退出清理 |
| [companionNote.test.js](./tests/companionNote.test.js) | 对话设定窗口复用、长文保存与传入模型、跨桌宠隔离、清空、取消和保存失败保留草稿 |
| [renderQuality.test.js](./tests/renderQuality.test.js) | [高清渲染](./src/renderer/renderQuality.js) 的分辨率边界、物理像素吸附、图集过滤及跨屏监听清理 |
| [operatorGroups.test.js](./tests/operatorGroups.test.js) | 模型去重与旧编号检索、干员聚合、异格与敌方区分、同名服装消歧、检索及[服装切换](./src/renderer/skinSelection.js)与下载失败保护 |
| [lore.test.js](./tests/lore.test.js) | 干员映射、完整档案、分类台词、旧版静默升级、超时与离线恢复 |
| [worldbook.test.js](./tests/worldbook.test.js) | 词条匹配优先级、上限与泛词排除 |
| [companionPrompt.test.js](./tests/companionPrompt.test.js) | 角色与助手隔离、三档篇幅、历史说话人、桌面情境开关与过期 |
| [streaming.test.js](./tests/streaming.test.js) | 本地超时持久化、慢首字与逐段续时、云端超时隔离、UTF-8 拆包、SSE 事件、接口回退、禁用时阻止请求、停止、重生成与迟到回复隔离 |
| [memory.test.js](./tests/memory.test.js) | 旧版备份与无损迁移、换装延续、分层记忆、多会话管理和摘要整理 |
| [loginStartup.test.js](./tests/loginStartup.test.js) | 软件设置页的两个启动开关、Windows 启动器和安装版路径、禁用状态、macOS 登录项、Linux 自启动文件 |
| [multiPet.test.js](./tests/multiPet.test.js) | 队列迁移、12 只桌宠配置重载及第 13 只拦截、连续添加与复制、窗口路由、注销与重启时的服装和位置恢复、隐藏与锁定、全屏集合逐屏更新、退出时的延迟鼠标消息、标尺和实例隔离 |
| [petSettings.test.js](./tests/petSettings.test.js) | 队列编号与预览同步、隐藏和移除后的编号、旧主进程兼容、换装、声音设置与 12 只添加上限 |
| [petSurface.test.js](./tests/petSurface.test.js) | 共享窗口、独立定位、拖动中断、批量命中与窗口几何复用、显示器接入和跨屏拆分 |
| [sharedMouse.test.js](./tests/sharedMouse.test.js) | 静止光标查询合并、隐藏和销毁时解除轮询 |
| [petClip.test.js](./tests/petClip.test.js) | 2 到 12 只画布分区、混合遮罩分组、浮层遮挡、附件卸下与网格变形、采样数和显卡限制 |
| [petStage.test.js](./tests/petStage.test.js) | 左侧偏移、双向扩容与稳定收缩、物理像素对齐、遮罩出现时恢复完整画布和恢复动画 |
| [modelCache.test.js](./tests/modelCache.test.js) | 贴图解码设置、快速换装、并发加载、引用保护、过期和失败重试 |
| [renderResources.test.js](./tests/renderResources.test.js) | 纹理与着色器回收、同款角色隔离、素材目录切换、加载失败和媒体释放 |
| [petWindow.test.js](./tests/petWindow.test.js) | 透明窗口生命周期、macOS 面板与调度中心配置、首次绘制、托盘与重复启动、对话焦点 |
| [windowHelper.test.js](./tests/windowHelper.test.js) | 前台窗口检测、应用激活、权限与工具缺失及 Wayland 降级 |
| [petMouse.test.js](./tests/petMouse.test.js) | 跨屏坐标、缩放、静止指针命中、浮层间隙、拖拽锁定与释放、Windows 输入子窗口恢复及隐藏保护 |
| [llmConnection.test.js](./tests/llmConnection.test.js) | 本地与云端连接超时、模拟接口验证模型解析、连接耗时、DeepSeek 禁用思考、缺失密钥、HTTP 错误与超时 |
| [chatWindow.test.js](./tests/chatWindow.test.js) | 顶部与侧面避让、多屏与窄屏、禁用时阻止打开、尺寸记忆、置顶和巡逻暂停恢复 |
| [chatShortcut.test.js](./tests/chatShortcut.test.js) | 对话与双击开关持久化、热键注册与注销、快捷键冲突和异常处理 |
| [chatGuide.test.js](./tests/chatGuide.test.js) | 首次进入、配置持久化、问号重看、收起动画、键盘焦点与减少动态效果 |

</details>

## 致谢与版权声明

- 感谢 [@isHarryh](https://github.com/isHarryh) 维护 [Ark-Models](https://github.com/isHarryh/Ark-Models)，提供 Spine 模型和目录索引。
- 感谢 [Kengxxiao/ArknightsGameData](https://github.com/Kengxxiao/ArknightsGameData) 整理游戏数据，以及 [PRTS](https://prts.wiki/) 和 [ArknightsAssets2](https://github.com/ArknightsAssets/ArknightsAssets2) 提供音频资源。
- 仓库和安装包不附带干员模型文件、游戏音频或官方档案与台词原文。应用按需获取相关素材，版权归原权利人所有。
- 《明日方舟》相关角色、世界观、音频与美术素材的版权归 **上海鹰角网络科技有限公司（Hypergryph）** 所有。ArkMates 为非官方、免费、非商业性质的开源粉丝项目，不授予任何《明日方舟》相关游戏素材的商业使用权。

## 开源协议

- 本项目自有源代码采用 [GNU General Public License v3.0 (GPL-3.0)](https://www.gnu.org/licenses/gpl-3.0.html) 开源协议发布。你可以自由使用、修改和分发本项目代码；对外分发基于本项目的衍生作品时，须遵守 GPL-3.0 的相关许可及源码提供义务，并保留原作者版权与协议声明。
- 本项目不提供任何明示或暗示的担保（详见 GPL-3.0 原文条款）。
- **范围说明**：上述 GPL-3.0 协议仅适用于 ArkMates 本身的代码，不涵盖任何第三方游戏素材与知识产权，也不覆盖第三方依赖库各自的许可条款（例如 `pixi-spine` 及 Esoteric Software LLC 的 [Spine Runtimes License](https://esotericsoftware.com/spine-runtimes-license)）。使用或二次分发时请同时遵守相关第三方协议。
