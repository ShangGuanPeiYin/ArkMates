# Windows 实验引擎

仅供本地验收。保留根项目 v1.9.7 的 Electron 入口，实验目标单独构建。依赖 Windows x64 的系统 Chakra JSRT、WIC、D3D11 硬件设备（功能级别 11、4× MSAA）和 Windows SDK。无内置浏览器。JSRT 中执行构建时嵌入的脚本，素材以参数传入，复用根锁文件中的 Pixi Spine 解析器与动画状态。esbuild 仅用于构建。第三方 Spine 许可见构建目录的 SPINE-LICENSE，未进行发布授权审查。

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

仅用户主动选择桌面模式时运行下列命令。所有参数仅对本次进程生效，不读取原版配置。省略 --desktop 时不会自动进入桌面。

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

## 同机 A/B

```powershell
$root = 'E:\Software_my\ArkMates\ark-models'
node native/ab.cjs $root 1 .375 0
node native/ab.cjs $root 1 0 0 1000 1 165 AB
node native/ab.cjs $root 1 0 2 500 4 165 BA
```

依次传入素材根目录、DPR（1/1.25/1.5/2）、静帧秒数、动作（0 待机，1 互动，2 移动）、采样帧数、角色数、目标 Hz、执行次序。固定 scale 0.75、opacity 1，性能模式秒数填 0。A 通过 git show 取 5e1894c 的 petScene、petStage、modelCache、renderQuality 及 resolveAnimations，使用锁定 Electron 及隐藏沙盒窗口，不加载正式版主程序。B 使用本次构建的 EXE。结果位于 out/ab/时间戳 目录。config.json 记录参数、版本、二进制与素材散列、设备和轮次。测试仅在本机读取素材，不连接外部服务。

- 采样帧数为 0 时，逐个对照六例。用 WebGL readPixels 还原原版裁区，与原生超采样缓冲匹配，输出原始 BGRA、透明 PNG、深浅背景图及放大 8 倍的最大通道绝对差图。pixels.json 的统计分母为两端 alpha 非零像素并集，含 0～255 各通道差直方图。这里不含桌面合成和屏幕缩小。
- 性能模式用同一固定动画步长和 Win32 高精度定时器。隐藏窗口的 rAF 会被抑制，基线通过独立计时线程唤醒渲染进程，IPC 开销包含在帧间隔和进程 CPU 中。每端预热 120 帧，逐帧记录开始时间、提交耗时和 GPU 时间（WebGL2 disjoint timer / D3D11 timestamp，失效记 null）。原版多角色走 petScene 合成，新引擎逐角色合成到独立物理缓冲。没有 Present、屏幕捕获、窗口移动、HUD 或完整产品服务。结果是渲染微基准，不可当成显示帧率或完整产品验收。
- baseline.json 和 native.json 保留逐帧数据、约 500 ms 采一次的进程资源样本。summary.json 记录预热后实际提交 FPS、帧间隔、提交及 GPU 的 p50/p95/p99、超过目标周期 1.5 倍的次数。资源统计含预热及计时线程，CPU 按一个逻辑核心 100% 计，Electron 聚合全部进程，工作集可能重复统计共享页。原生 DXGI 本地和非本地内存按进程采样，基线缺同口径数据。首帧为启动子进程至首次提交，含测试初始化，非真实冷启动。可在原生 --bench 参数中加 --profile 做分段诊断，额外调用会影响时序，勿混入常规结果。
