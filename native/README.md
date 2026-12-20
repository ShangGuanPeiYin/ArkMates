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
