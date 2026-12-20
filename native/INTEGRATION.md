# Windows 业务接入实验

本分支的完整应用通过参数明确选择引擎。使用 Electron 的业务控制器、托盘和 DOM 界面，原生进程运行 D3D11、DirectComposition 和 Spine。Electron 仍常驻。默认启动方式保持原版入口，两个模式的数据目录、会话及实例锁独立。原有独立渲染器包与新的完整应用 ZIP 分开存放。

## 本机启动

先按 [实验说明](README.md) 安装依赖及构建。主动使用时，在根目录运行 `npm.cmd start -- --native-engine`。未指定 ARK_TRIAL 时使用 out/native/ArkMatesNative.exe，指定 trial 时使用 out/trial 下的同名文件。原生模式使用 %APPDATA% 下的 ArkMates-Native-Experimental 目录，不导入正式版配置。初次使用可在设置中选择本地素材目录。退出后用 `npm.cmd start` 启动原版。完整应用实验包只提供本地 ZIP。

PetManager 保留逻辑位置、部署和巡逻。原生模式不加载角色页面的 Pixi 与 Spine 脚本，也不创建 Pixi 画布。DOM 层管理拖动、命中、提示和菜单，绘制进程在对应窗口下方放置独立的原生窗口。主进程从当前部署和素材目录确定路径，校验发送窗口、角色及加载令牌。私有管道传递位置、显示状态、动作、速度和视觉参数，返回边界、轨道和帧数。连接失败会在模型加载提示或错误气泡中说明，不切换到旧绘制。支持在线更换原生角色。候选槽在同一个绘制进程中解析模型、解码图片并准备首次动作，成功接管前保留原角色，过期令牌不能覆盖新请求。重启引擎时仍可加载全部部署。

## Windows 完整实验包

在 x64 Windows 的本工作树内安装项目依赖并构建 out/native 后，用以下命令离线打包和验证。目录名由脚本随机生成。手工启动限主动使用，从解压目录打开 ArkMates Native Experimental.exe。无需手工加启动参数。开机启动使用独立的 ArkMates-Native-Experimental 项，实验版不创建正式版更新管理器，手工操作、后台检查和退出安装均不可用。普通构建入口和 package.json 不变，未创建安装程序、快捷方式或发布任务。包为本地未签名实验构建，EXE 保留 Electron 文件图标与元数据。

```powershell
Remove-Item Env:ARK_TRIAL -ErrorAction SilentlyContinue
native\build.cmd
node native/pack-app.cjs
$root='E:\Software_my\ArkMates\ark-models'
$env:ARK_TEST_PACKAGE=(Get-Content out/experiment-AHEK5u/manifest.json -Raw | ConvertFrom-Json).exe
node native/integration.cjs $root native 1 features
node native/integration.cjs $root native 1 chat
node native/full-ab.cjs $root
Remove-Item Env:ARK_TEST_PACKAGE
```

将示例中的 AHEK5u 换成当次打包输出。打包复用本地 Electron 和应用清单，保留原版设置依赖、授权文本与界面。脚本解压后逐文件比对 SHA256。测试只接受本工作树已校验的 verified 目录及实验包入口。应用设置完隔离路径后申请实例锁。只有在隐藏集成测试、有临时配置标记、显式指定测试可执行文件和静音的前提下，才允许使用 --integration-reference 请求同包旧渲染路径。测试不会回退到其他程序。

首个 AHEK5u ZIP 为 113,413,532 字节，解压后 269,258,014 字节、107 个文件。SHA256 为 `67aba76743e1ba15ea68c38d7c722278ac79db7dc206140dfd84f40d3799eba9`，原生进程为 A16AA9F4，版本保留 1.9.7。未达到 20 MB。应用不捆绑游戏素材。解压目录隐藏运行 out/integration-eHh82t 通过本机 SSE 发送和重新生成、聊天记录与反应、设置标题、更新禁用状态和审批气泡。out/integration-gs9jyF 通过互动、行走、增删换装、透明角色、坏图、配置持久化和挂起重建。两次均检查应用名、可执行路径、临时目录、实例锁和没有可见窗口。

## 含回屏修复的完整包

本地 out/experiment-KsJAIX 对应提交 bdf2b9c，包含 6EB8C5D1 原生进程。完整 ZIP 为 113,416,599 字节，解压后 269,267,504 字节，107 个文件。SHA256 为 `db130a3533a3efa0b4c205c1ee827531fe4058e5e34afe2cee430281e033b03b`。未捆绑游戏素材或测试配置。使用上述命令将 AHEK5u 换成 KsJAIX，旧包和旧目录仍单独保留。

- out/integration-Xs5G9x 使用解压目录的应用，4 只不同角色中断后 4141 ms 自动恢复，第二次中断时主动挂起，等待后没有额外启动。
- out/integration-fxAo6A 验证损坏 PNG 后仍在绘制第 981 帧，磁盘和画面恢复为 003_kalts_boc#6，保留缩放 0.85，挂起重建和其他功能回归通过。
- out/integration-oWAROy 通过本机 SSE 对话与重新生成、设置、菜单、实验版更新保护和审批气泡。没有发出外部请求，未修改开机启动项。

## 意外退出与计时复验

绘制进程意外退出时清空旧的位置回执，暂时由浏览器监听音频设备，重建后按新进程注册结果切换。在 30 秒内最多重试两次，分别等待 150、750 ms。重放存活角色的最新位置、透明度、朝向、动作种类和速度，未完成的换装会取消。不会保存 Spine 已播放到的精确时间。连续失败会停止并提示，主动卸载全部角色、挂起或退出会取消待执行的重试。进程中断到重新加载有可见空档。

第二份本地应用包 out/experiment-2vkmG1 保留原生 A16AA9F4。ZIP 为 113,415,624 字节，解压后 269,265,456 字节，107 个文件，SHA256 为 `3802860719bfa0fb0170026ff279d5bb1e404894188ceb7bab5790e8cf39a80f`。上节脚本使用该目录设置 ARK_TEST_PACKAGE，再执行 `node native/integration.cjs $root native 4 recover`。仅测试进程会终止自己的绘制子进程。out/integration-0ARkBA 中四个角色使用原令牌在 3983 ms 后重建，主角行走速度 1.25、翻转缩放 -0.93、透明度 0.67，物理位置从 (38,120) 更新至 (59,125)，第二次中断后挂起未再启动进程。out/integration-tqTWcX 和 M9xWH9 分别通过 features 和 chat。连败、换装中断和音频能力变更由 tests/nativeEngine.test.js 模拟。未在正式实例操作。

Windows 的完整应用测试在计时之前先调用一次 getAppMetrics。正式样本按 PID 和进程创建时间核对，使用 GetProcessTimes 累加各进程内核和用户时间。保留应用累计 CPU 作对照。成员变化、计数器倒退会使该场次失败，原始样本仍可核查。短时测试受 Windows CPU 记账粒度影响。

## 跨显示分组回归

`node native/check-bindings.cjs $root` 用阿米娅和隐藏的凯尔希保留原有绘制分组，先后切换 96 → 144 → 96 DPI 和 165 → 60 → 165 Hz。原实现仅比较分组成员和裁区，返回旧分组后可能沿用另一分组的图像，动作回执仍正常。只加入检测的旧版本 out/bindings-qyrFku 在第 4 帧绑定错误。6EB8C5D1 的 out/bindings-nEYFbx 在 SetContent 成功时保留实际传入的接口，逐帧与当前分组核对，8 帧共绑定 5 次。原组交换链的 GetLastPresentCount 由 1 递增到 6，往返时相同输入的像素误差不超过 1/255，透明度变化后 alpha 通道总和由 2,882,035 降至 2,399,685。独立归档测试的 25 帧错误绑定由 10 帧降至 0 帧。

out/sheet-check-gSRW1D 对 4 种 DPR 和 12 个模型比较旧独立 D3D 目标与新合成前画面。48 对图像共 507 个通道相差 1/255，没有透明边界变化。out/integration-7MUO6G 四宠恢复用时 3717 ms。以上均为隐藏窗口测试，未取得最终显示器上的合成截图。

## 真实目录回归

PowerShell 中先设置 `$env:ARK_TEST_MODELS=$root`，再执行 `npm.cmd test`。这会在指定目录上验证索引、中文和英文检索、稀有度及角色素材路径。指定路径无效时会报告测试失败。未指定时保留原有路径与缺失时跳过的行为。out/test-latest-models.log 的 396 项全部通过，没有跳过。

## 隐藏回归

```powershell
$env:ARK_TRIAL='trial'
$root='E:\Software_my\ArkMates\ark-models'
native\build.cmd
node native/integration.cjs $root native 1 features
node native/integration.cjs $root native 1 deploy
node native/integration.cjs $root original 1 chat
node native/integration.cjs $root native 1 chat
node native/integration.cjs $root original 1 idle
node native/integration.cjs $root native 1 idle
npm.cmd test
```

使用真实入口和临时配置，应用窗口始终隐藏。测试禁止托盘展示、全局热键注册、监测器启动、更新检查、登录项和审批 Hook 变更。聊天联通测试只连接测试进程监听的 127.0.0.1，使用自建事件流和独立记忆文件。损坏的 PNG 仅在本次测试复制的目录内生成。测试结果在 out/integration-随机后缀 下，case.json 记录启动参数，integration.json 记录结果。隐藏的原版回调会被节流，未校正的 ADhtw8 每秒只有一次，不能用于性能对照。Uj1pCX 和 lzsDa3 为计时试跑，不能作为最终结论。

## 功能证据和未验项

| 功能 | 接入位置和当前证据 | 仍需验证 |
|---|---|---|
| 原生绘制、帧回执、缩放、透明度、翻转 | integration-cbna2P 的 loaded、scale、walk，原生画面通过 alpha 读回，页面无角色画布 | 可见桌面层级、跨屏、显示延迟、真实鼠标穿透 |
| 互动、回到待机、行走 | 同轮 interact、walk，验证了实际轨道及速度 | 连续真实鼠标、巡逻位置轨迹、重力落地及路径编辑 |
| 换装、多宠、显隐、恢复 | fxAo6A 检查坏图回退、配置和重建。0PlwL6 的 10 次满员替换中主角保持连续 | 真实全屏切换、热插拔与长期内存变化 |
| 异常退出 | Xs5G9x 中断四宠绘制进程后自动恢复，主动挂起后取消重试 | 显卡设备移除、停顿长度和故障期间交互 |
| 返回原显示器 | bindings-nEYFbx 检查跨 DPI、刷新率后的交换链和像素 | 物理显示器间拖动、系统合成显示 |
| 问题素材和故障隔离 | 同轮 invisible sibling 的第 612 帧，坏 PNG 被单独拒绝且正常角色继续，tests/nativeEngine.test.js 覆盖 EBUSY、管道缺失与令牌校验 | 物理设备失效及长时间运行 |
| 设置、菜单、聊天、AI 和记忆 | 原版 integration-a06n8O 与原生 integration-sqeOT1 均加载隐藏聊天页和设置页，构建真实菜单，发起与重新生成本机 SSE 对话并检查两条历史。原版回调已避免返回不可克隆的轨道对象 | 可见焦点、真实服务、整理记忆、资料同步、编辑窗口 |
| 任务监测、审批和提醒 | 上述两轮审批预览，cbna2P 的番茄钟、提醒 DOM | 真实工具进程、Hook、日常提醒操作、前台免打扰 |
| 托盘、快捷键、登录、音频和下载 | 测试中关闭外部副作用，登录项独立 | 真实系统操作未验，不能由模块单测推断通过 |
| 更新 | 实验版停用正式版更新 | 已核对菜单和设置状态，实验版没有独立更新源 |
| 性能、画质、资源 | [完整进程对照](APP-RESULTS.md) 和 [独立渲染切片](CPU.md) | 单宠 CPU 未通过，GPU 逐帧耗时、桌面最终合成和长期运行未验 |

## 完整进程对照与多宠提交

[完整进程实测](APP-RESULTS.md) 包含动作数据优化、Windows 音频端点监听、诊断构建及播放前后测试。设置 `ARK_TEST_AUDIO=1` 触发静音的本地提示音测试。`ARK_TEST_MEMORY=1` 在原生隐藏测试中额外记录设备、解码、纹理和首帧的资源样本。

```powershell
node native/full-ab.cjs $root
node native/full-ab.cjs $root 12-move-BA 12-move-AB
node native/check-sheet.cjs $root
node native/verify.cjs $root out/round2-models.txt
```

A 为本分支同一业务代码加载原版 petScene，B 为同一入口显式使用原生进程。两端使用相同角色、配置和 Windows 高精度测试时钟。A 的绘制计数在每只角色的 Pixi stage.render 执行后登记，B 在该角色所在的组完成 Present 后登记。统计完整角色集合的帧数及各自的绘制数，另存两侧计时器 IPC 回调数。idle 为待机，move 仅切换行走动画，travel 则每 32 ms 对 PetManager 施加位移并记录实际坐标，验证两个方向均发生移动。travel 的定时器存在调度抖动，分别报告更新次数。默认矩阵每个场景正反运行各一组，未锁定温度及后台负载。

每次在 out/full-ab-随机后缀 记录构建散列、测试顺序、配置和结果，out/integration-随机后缀 下的 frames.json 包含每 500 ms 的应用全进程累计 CPU、私有内存、工作集样本，以及逐帧提交时长和实际绘制位图。第 4 列起，A 记录渲染模式，B 记录动画更新、合成、Present、命中区域、位置、管道、提交次数及逐宠绘制调用耗时，时间单位为毫秒。管道计时含当轮读取、格式化和刷出，位置计时只含 SetWindowPos。各阶段是 CPU 墙钟，不能代替 GPU 计时。帧率基于开始时间间隔，不能直接推断屏幕显示帧率。保留原版控制器的音频和业务逻辑，但关闭了对外服务和桌面副作用。这组结果不能替代固定 5e1894c、真实可见窗口或长稳测试。

- 初测 out/full-ab-UTjeCX 的 12 宠 B 仅 41.61 和 36.41 FPS。补逐宠绘制计数后，out/full-ab-bkdhPc 的 A 画齐 997 帧，B 画齐 282 帧。B 的窗口区域更新中位 13.36 ms，逐宠 Present 合计中位 3.99 ms。
- 托管绘制窗采用 WS_EX_LAYERED 和 WS_EX_TRANSPARENT，输入交由业务窗口，取消逐帧 SetWindowRgn。独立实验窗口保留原有命中区域。out/integration-S1ykwI 对 12 宠提交 993 个完整帧，164.67 FPS，仍有每帧 12 次提交。
- 相同 DPI、刷新率的角色共用一次顶点上传和一次 Present，仍分别按原超采样倍率和 4× MSAA 绘制。各自的 DirectComposition 视觉对象仅展示本格区域。37eb7de2 版本的 out/integration-2BKqdW 为 996 个完整帧，165.00 FPS，Present 中位 0.512 ms，全进程 CPU 10.19 ms/帧，私有 756 MiB，工作集合计 893 MiB。早先 A 的 out/integration-iOfaOt 为 6.70 ms/帧，私有 1080 MiB，工作集 747 MiB。两者未成对，仍需重测，CPU 与工作集没有通过。4Z79fP、jbvpXB、Ig2UpW 有并发负载，排除。
- 以 out/integration-S1ykwI/control.exe 为第二个可选参数，out/sheet-check-IAGZv4/diff.json 比较逐宠 D3D 物理缓冲和共享提交前逐格读回。12 个真实模型乘以 DPR 1、1.25、1.5、2，共 48 对 96 张。动作包含待机、镜像互动和移动，0.375 秒，15 步。并集 1,653,428 像素，无单侧非透明像素，495 个通道相差 1/255，其他通道相同。仅证明这组物理缓冲对照，未验证可见桌面合成、原版画质和所有模型。
- out/integration-f4nRK6 对共享提交的互动、透明模型、坏图和恢复检查完成。宿主级订阅在最后一只移除后清理，12 宠共用一个页面的加载不再触发额外监听器警告，见 tests/nativeEngine.test.js 和 out/integration-2BKqdW/app.log。

- out/verify-poses-Fl5NRx 基于同一个新版动作选择器，对比快速计算与参考计算。3,114 个模型、28,026 个姿势、93,466,060 个浮点数，0 个差异，0 个错误，20 个模型至少出现一个空姿势。与旧规则下的 Fd4ubu 相比，1351_yhhshp 的空姿势位图为 391 → 447，1531_bbrain 和 1560_cnvlap 均为 8 → 0。该检查只覆盖几何包和轨道一致性。

## 组内换装和位移

A16AA9F4 的 out/integration-0PlwL6 使用完整应用，单个进程从 1 只增加到 12 只不同模型，在满员状态连续换装 10 次，再卸载 11 只并等待 13 秒。首只的动作保持行走，3,215 个采样提交帧都含首只，最长间隔 21.53 ms，最长命令处理 15.79 ms。每次换装耗时和进程统计见 progress.json，逐帧见 integration.json 的 record.timing。单进程私有内存从 111.64 增至 456.20 再回到 99.40 MiB，工作集从 95.62 增至 349.03 再回到 85.51 MiB，本地显存从 16.59 增至 125.28 再回到 16.59 MiB。这里的内存只包括绘制进程，未覆盖 Electron。

out/integration-F9smu7 只验证原角色和 PID 保留到第 893 帧。该测试手工恢复了角色配置，掩盖了挂起后再次加载坏模型的问题。修复后 out/integration-0c6FiW 的 features 直接检查 config.json，确认损坏的 010_chen 回退到 003_kalts_boc#6，保留同期修改的 0.85 倍缩放，挂起后自动重建成功。回退通过业务配置通道广播。仅当原窗口、选择版本、干员和素材路径仍匹配时才恢复 operatorId。

首次同步实现有 260 ms 的卡顿，改为后台解析骨骼和 PNG、准备动作、按帧接管及异步分格回读。普通启动最多使用三组动画运行时。热加载复用空闲运行时，满员替换允许新建候选运行时。部署连续变更时最多 12 个活动角色和一个候选，工作集可能高于冷启动。空闲工作线程及扩大过的缓冲在约两秒后回收。原生窗口保留 96 DIP 移动空间，区域内更新 DirectComposition 偏移量，X 保留亚像素位置，每帧统一提交。超出空间、切换宿主或 DPI 改变时重置窗口位置。

独立脚本副本 out/swap-verify/swap-QHAh1t 以 12 个阿米娅开始，连续替换最后一只 10 次，1,055 帧都含首只，最长 22.42 ms。前版 44468634 在独立核查 swap-uIo5R7 中 1,046 帧主角全在，最长 32.03 ms（动画 28.43 ms），不能推断所有换装均低于 30 ms。该前版在非输入桌面的穿透 360 点、混合 DPI、挂起恢复通过独立核查。移动试跑 JtOTvD 与独立验证重叠，不用于判定性能。

目前没有通过完整替换门槛。不要将实验版用于覆盖正式版。
