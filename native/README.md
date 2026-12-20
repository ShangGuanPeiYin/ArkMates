# Windows 实验引擎

[完整业务接入与隐藏端到端测试](INTEGRATION.md) 记录显式启动参数、配置隔离、功能矩阵和未验项目。

[第三轮 CPU 优化和验收](CPU.md) 与[第二轮实测记录](RESULTS.md) 包含相同素材的画质、帧时、CPU 与内存对照。仅供本地验收。保留根项目 v1.9.7 的 Electron 入口，实验目标单独构建。依赖 Windows x64 的系统 Chakra JSRT、WIC、D3D11 硬件设备（功能级别 11、4× MSAA）和 Windows SDK。无内置浏览器。JSRT 中执行构建时嵌入的脚本，素材以参数传入，复用根锁文件中的 Pixi Spine 解析器与动画状态。esbuild 仅用于构建。第三方 Spine 许可见构建目录的 SPINE-LICENSE，未进行发布授权审查。

## 干净构建和离屏验证

在工作树根目录使用 PowerShell，需要 Node 24、MSVC x64 Build Tools、Windows SDK（含 fxc）。有现成依赖可跳过两次 ci。

```powershell
npm.cmd ci
npm.cmd ci --prefix native
native\build.cmd
npm.cmd test
node native/smoke.cjs E:\Software_my\ArkMates\ark-models
```

产物为 `out/native/ArkMatesNative.exe`。smoke 以隐藏进程在 0 和 0.375 秒渲染 6 个真实模型，检查透明、边缘、主体面积和动画变化。输出到 `out/smoke/<秒>/`，编号依次为阿米娅、凯尔希皮肤、推进之王皮肤、缄默德克萨斯皮肤、10003_trwlpl、1258_durman。每次记录参数及设备日志。PNG 是物理尺寸预览，原始 .bgra 是顶行在前、预乘透明度的超采样缓冲，.display.bgra 是线性缩小后的物理尺寸。离屏测试不显示窗口、不写原版配置。

可用 `--capture out/case --atlas <本地.atlas路径>` 复查，最多 12 个 --atlas。骨骼与 atlas 同名，依次尝试 .skel、.json 和无扩展名，按内容识别格式，图页须为同目录 PNG。可选 --dpr 1、--scale 0.75（负数翻转）、--opacity 1、--seconds 0、--action 0（0 待机，1 互动后排队待机，2 移动）。单个逻辑尺寸 360×420，超采样倍率 clamp(2×DPR, 2, 4)，4× MSAA、线性缩小和 4 倍各向异性过滤。仅使用可信本地素材。

## 验收边界

六例冒烟测试不证明与原版逐像素一致，未覆盖全库、屏幕呈现和性能。此阶段未接入设置、气泡、聊天、监测、更新等完整功能，不能用于替代正式版或估算完整安装包大小。

## 桌面宿主与隐藏检查

```powershell
node native/host-test.cjs E:\Software_my\ArkMates\ark-models
```

隐藏测试使用 --check-host，创建六个不显示的 Win32 窗口与 DirectComposition 交换链，直接向本进程模拟鼠标和 DPI 消息，注入全屏状态，检查位置和 Spine 轨道。它不控制真实鼠标，也没有验证可见桌面焦点、穿透、物理显示器切换、任务栏或真实全屏程序。

双击实验版 EXE 可选择相邻素材库的阿米娅或通过系统对话框选择本地 .atlas。也可显式传 --desktop。所有参数仅对本次进程生效，不读取原版配置。双击实验版托盘图标退出，或右键图标确认退出。启动时持续约三秒未检测到可见像素会报错退出，临时无内容的动画可能触发该保护。托盘初始化失败时不继续驻留。

```powershell
out\native\ArkMatesNative.exe --desktop --atlas E:\Software_my\ArkMates\ark-models\models\002_amiya\build_char_002_amiya.atlas
```

可重复 --atlas 添加角色。窗口使用每显示器 DPI、置顶不激活、预乘透明度，默认每 800 毫秒重查刷新率及前台全屏状态，连续两次退出全屏后恢复。仅驱动不报告刷新率时回落到 60 Hz，--fps 可显式指定测试节奏。左键互动、拖动移动、滚轮缩放、右键切换行走与翻转或退出。命中区沿用原版外接矩形加 10 逻辑像素，轮廓内的透明空隙仍可点击。简易行走尚未接入原版重力、路线编辑、定时行为或独立持久化设置。隐藏期间暂停动画与提交，未实现长时间隐藏释放缓冲及设备丢失重建。未验三项无退步，不默认启用。

## 无窗 CPU 批量检查

`--check-poses` 可接任意数量的 --atlas，或带 --list 指向 UTF-8 清单，每行一个 atlas 路径。示例使用工作树内已有清单。

```powershell
out\native\ArkMatesNative.exe --check-poses --list out\atlases.txt > out\poses.tsv
```

使用同一 Spine 解码和 Pose.parse 展开，对待机、移动、互动各取 0、0.125、0.375 秒，检查包长度、有限顶点、三角索引及几何范围。无对应动画时沿用原版名称回退。输出 TSV，emptyMask 低位起依次对应 9 帧。退出码 1 表示至少一个错误，2 表示无错误但存在空姿势，0 表示全部非空。空姿势需单独比对素材和原版。无纹理解码、硬件或实际像素验证。

### 逐位核对

```powershell
$root = 'E:\Software_my\ArkMates\ark-models'
node native/verify.cjs $root
node native/verify.cjs $root out/round2-models.txt out/poses-6ecf32e.tsv
node native/profile.cjs $root
```

不传清单时，verify.cjs 用 12 个不同模型跑 --stress-poses，每例 576 帧。传清单时按四组子进程并发执行 --verify-poses，每个模型 9 帧。最后一个参数可选，用于逐个核对原 --check-poses TSV 的前八列。每次会在 out/verify-poses-随机后缀 下记录输入散列、每组清单、完整结果和汇总。不要与性能测量并发执行。

两个模式都对同一个图集分开加载两份骨骼，分别由原运行时和优化路径更新。比较轨道类别和实际输出包的每个 Float32 位模式，包含头部、颜色、矩阵、位置、UV、索引、遮罩等，FNV-1a 64 位摘要供追踪。任一非有限数、长度差异或位差异都算错误。压力模式重复触发动作，测试零步长、负缩放、循环或动作结束边界两侧和可变时间步，空姿势位图的第 30 位合并序号 30 及之后的帧。

profile.cjs 对 12 个不同模型执行 --profile。依次报告时间线、世界变换、网格蒙皮、其余导出及包复制、绘制提交和合成提交。每个网格有两次插桩回调，时间包含测量开销。GPU 时间戳见 native.json。第二个参数可指定其他实验 EXE。旧构建输出字段按原字段名解读。

## 同机 A/B

```powershell
$root = 'E:\Software_my\ArkMates\ark-models'
node native/ab.cjs $root 1 .375 0
node native/ab.cjs $root 1 0 0 1000 1 165 AB
node native/ab.cjs $root 1 0 2 500 4 165 BA
node native/ab.cjs $root 1 0 2 500 12 165 AB distinct
```

依次传入素材根目录、DPR（1/1.25/1.5/2）、静帧秒数、动作（0 待机，1 互动，2 移动）、采样帧数、角色数、目标 Hz、执行次序。还可追加 repeat（默认循环六例）或 distinct（额外加入 009_12fce、010_chen、017_huang、101_sora、1011_lava2、1012_skadi2），最后可指定线程总数和静帧更新步数，默认 0（自动选线程）和 1（直接跳到目标时刻）。例如在末尾传 distinct 0 15，两端都以相同步长更新 15 次后读取末帧。固定 scale 0.75、opacity 1，性能模式秒数填 0。A 通过 git show 取 5e1894c 的 petScene、petStage、modelCache、renderQuality 及 resolveAnimations，使用锁定 Electron 及隐藏沙盒窗口，不加载正式版主程序。B 使用本次构建的 EXE。结果位于 out/ab/时间戳 目录。config.json 记录参数、版本、二进制与素材散列、设备和轮次。测试仅在本机读取素材，不连接外部服务。

- 性能模式可设置 ARK_CONTROL 为旧实验 EXE 路径，作为 C 组。AB 执行 CAB，BA 执行 BAC，三个进程依次运行。对照的散列、逐帧数据和汇总分别见 config.json、control.json 和 summary.json。
- 采样帧数为 0 时，逐个对照六例或 distinct 的十二例。用 WebGL readPixels 还原原版裁区，与原生超采样缓冲匹配，输出原始 BGRA、透明 PNG、深浅背景图及放大 8 倍的最大通道绝对差图。pixels.json 的统计分母为两端 alpha 非零像素并集，含 0～255 各通道差直方图。这里不含桌面合成和屏幕缩小。
- 性能模式用同一固定动画步长和 Win32 高精度定时器。隐藏窗口的 rAF 会被抑制，基线通过独立计时线程唤醒渲染进程，IPC 开销包含在帧间隔和进程 CPU 中。每端预热 120 帧，逐帧记录开始时间、提交耗时和 GPU 时间（WebGL2 disjoint timer / D3D11 timestamp，失效记 null）。原版多角色走 petScene 合成，新引擎逐角色合成到独立物理缓冲。没有 Present、屏幕捕获、窗口移动、HUD 或完整产品服务。结果是渲染微基准，不可当成显示帧率或完整产品验收。
- baseline.json 和 native.json 保留逐帧数据、约 500 ms 采一次的进程资源样本。summary.json 记录预热后实际提交 FPS、帧间隔、提交及 GPU 的 p50/p95/p99、超过目标周期 1.5 倍的次数。第二轮资源统计排除预热，包含计时线程，按目标采样帧数计算每帧 CPU 毫秒，CPU 按一个逻辑核心 100% 计，Electron 聚合全部进程，工作集可能重复统计共享页。原生 DXGI 本地和非本地内存按进程采样，基线缺同口径数据。首帧为启动子进程至首次提交，含测试初始化，非真实冷启动。可在原生 --bench 参数中加 --profile 做单线程分段诊断，额外调用会影响时序，勿混入常规结果。

## 并行渲染与测试范围

默认按角色数和硬件并发数选取 1～4 个动画线程（含主线程），--threads 可显式选 1～6 路做诊断。每个线程独占 JSRT，分配时按骨骼文件大小的平方根估计负载，主线程负责纹理和 D3D11。相同 atlas 路径的角色只有从加载起每次动作、是否可见、步长、缩放、透明度和行走输入一致时才共用几何包。各自保留动画时间线和约束更新，分叉后不再共享。隐藏测试包含重复模型共享和点击分离。

12 角色基线采用六列两行，按物理像素对齐。测试在计时结束后读取每个格子的 alpha 覆盖量，并读回原生每个独立目标，写入 coverage.json。空格子、截断画布或缺少目标都会使测试失败。单角色原版读回超采样裁区，原生端读回物理缓冲，覆盖量只确认非空，后续报告将 difference 留空。旧单行 12 角色记录受 2560 像素宽度限制，不能用作性能比较。常规构建无需设置环境变量。只在并存测试时设置 ARK_TRIAL=trial，构建和测试可使用 out/trial。

## 本地便携包

在根工作树执行以下命令。需要已安装根目录与 native 的锁定依赖。打包工具默认选择 out/native，若设置 ARK_TRIAL=trial 则选择 out/trial。请在同一次构建后打包以匹配 out/native-inputs.json。它从 Git 跟踪的 native 目录和指定构建输入组装源码，生成 ZIP 时不访问原版的配置或素材。

```powershell
native\build.cmd
node native/portable-test.cjs E:\Software_my\ArkMates\ark-models
node native/portable.cjs
```

输出目录为 dist/native-experiment，包含本地实验 ZIP 和 .sha256。使用 Get-FileHash 对照，包内另有 SHA256SUMS.txt。打包时自动解压并按文件名及散列逐项核对。可把解压后的 EXE 路径作为 portable-test.cjs 的第二个参数复测。--locate 仅打印可用的默认图集，--check-startup 在隐藏窗口验证图形输出与模拟退出。后台测试不会打开实际选择器、通知区域图标和错误弹窗。尚未实测系统托盘、可见桌面输入或物理设备失效。

包不含素材或 Electron，不能替代完整产品。见 PORTABLE.txt 和 RESULTS.md。出于本地测试隔离，out/round1 保留第一轮构建，out/ab 保留原始采样，各轮次与复现参数在 RESULTS.md 中。
