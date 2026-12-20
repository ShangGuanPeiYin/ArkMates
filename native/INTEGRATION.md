# Windows 业务接入实验

本分支的完整应用通过参数明确选择引擎。使用 Electron 的业务控制器、托盘和 DOM 界面，原生进程运行 D3D11、DirectComposition 和 Spine。Electron 仍常驻。默认启动方式保持原版入口，两个模式的数据目录、会话及实例锁独立。独立实验包只有渲染器，不能当成完整应用安装包。

## 本机启动

先按 [实验说明](README.md) 安装依赖及构建。主动使用时，在根目录运行 `npm.cmd start -- --native-engine`。未指定 ARK_TRIAL 时使用 out/native/ArkMatesNative.exe，指定 trial 时使用 out/trial 下的同名文件。原生模式使用 %APPDATA% 下的 ArkMates-Native-Experimental 目录，不导入正式版配置。初次使用可在设置中选择本地素材目录。退出后用 `npm.cmd start` 启动原版。未生成完整应用安装包。

PetManager 保留逻辑位置、部署和巡逻。原生模式不加载角色页面的 Pixi 与 Spine 脚本，也不创建 Pixi 画布。DOM 层管理拖动、命中、提示和菜单，绘制进程在对应窗口下方放置独立的原生窗口。主进程从当前部署和素材目录确定路径，校验发送窗口、角色及加载令牌。私有管道传递位置、显示状态、动作、速度和视觉参数，返回边界、轨道和帧数。连接失败会在模型加载提示或错误气泡中说明，不切换到旧绘制。配置变更时会重新加载部署，成功后切换进程。尚需处理其余角色的动画连续性和换装时的资源峰值。

## 隐藏回归

```powershell
$env:ARK_TRIAL='trial'
$root='E:\Software_my\ArkMates\ark-models'
native\build.cmd
node native/integration.cjs $root native 1 features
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
| 换装、多宠、显隐、恢复 | 同轮 skin、pair、restore、recreated，调用原管理器挂起后重建 | 真实全屏切换，热插拔，换装期间未改动角色的连续性 |
| 问题素材和故障隔离 | 同轮 invisible sibling 的第 612 帧，坏 PNG 被单独拒绝且正常角色继续，tests/nativeEngine.test.js 覆盖 EBUSY、管道缺失与令牌校验 | 物理设备失效及长时间运行 |
| 设置、菜单、聊天、AI 和记忆 | 原版 integration-a06n8O 与原生 integration-sqeOT1 均加载隐藏聊天页和设置页，构建真实菜单，发起与重新生成本机 SSE 对话并检查两条历史。原版回调已避免返回不可克隆的轨道对象 | 可见焦点、真实服务、整理记忆、资料同步、编辑窗口 |
| 任务监测、审批和提醒 | 上述两轮审批预览，cbna2P 的番茄钟、提醒 DOM | 真实工具进程、Hook、日常提醒操作、前台免打扰 |
| 托盘、快捷键、登录、音频、下载和更新 | 仍走原版模块，测试中关闭外部副作用 | 原生模式端到端未验，不能由模块单测推断通过 |
| 性能、画质、资源 | [第三轮报告](CPU.md) 仅覆盖渲染切片 | 完整应用和全部进程仍需单独验收 |

目前没有通过完整替换门槛。不要将实验版用于覆盖正式版。
