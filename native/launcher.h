#pragma once
#include <commdlg.h>
#include <shellapi.h>

constexpr auto appTitle=L"ArkMates 原生引擎 · 本地实验版";
constexpr UINT trayEvent=WM_APP+9;

fs::path defaultAtlas() {
    wchar_t path[32768];
    DWORD n=GetModuleFileName(nullptr,path,32768);
    if (!n || n>=32768) return {};
    auto dir=fs::path(path).parent_path();
    for(int depth=0; depth<5; depth++) {
        for(auto base:{dir,dir/L"ArkMates"}) {
            auto atlas=base/L"ark-models"/L"models"/L"002_amiya"/L"build_char_002_amiya.atlas";
            error_code ec;
            if(fs::is_regular_file(atlas,ec)) return atlas;
        }
        if(dir==dir.root_path()) break;
        dir=dir.parent_path();
    }
    return {};
}
fs::path chooseAtlas() {
    auto amiya=defaultAtlas();
    if(!amiya.empty()) {
        int choice=MessageBox(nullptr,
            L"已找到本机阿米娅。是否使用她启动？\n\n"
            L"是　使用阿米娅\n否　选择其他本地 .atlas 文件\n取消　退出\n\n"
            L"仅供渲染测试，功能尚不完整。双击通知区域的实验版图标即可退出。",
            appTitle,MB_YESNOCANCEL|MB_ICONQUESTION);
        if(choice==IDYES) return amiya;
        if(choice!=IDNO) return {};
    }
    wchar_t file[32768]{};
    auto folder=amiya.parent_path().parent_path();
    OPENFILENAME dialog{};
    dialog.lStructSize=sizeof(dialog);
    dialog.lpstrFilter=L"Spine 图集 (*.atlas)\0*.atlas\0";
    dialog.lpstrFile=file;
    dialog.nMaxFile=32768;
    dialog.lpstrInitialDir=folder.empty()?nullptr:folder.c_str();
    dialog.lpstrTitle=L"选择本地干员的 .atlas 文件 · 双击实验版托盘图标退出";
    dialog.Flags=OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR|OFN_DONTADDTORECENT|OFN_EXPLORER;
    if(GetOpenFileName(&dialog)) return fs::path(file);
    if(CommDlgExtendedError()) throw runtime_error("Cannot open atlas picker");
    return {};
}
wstring readableError(const string& detail) {
    wstring reason;
    if(detail.starts_with("Invisible")) reason=L"角色启动后持续透明，已停止本次实验。请换一个有可见待机动作的模型。";
    else if(detail.starts_with("Tray")) reason=L"无法创建通知区域的退出图标，已停止实验。请检查 Windows 任务栏。";
    else if(detail.starts_with("HRESULT")) reason=L"图形设备或图片解码失败。请检查显卡驱动、D3D11 硬件支持及模型目录中的 PNG。";
    else reason=L"无法打开实验场景。请检查 .atlas、同名骨骼和 PNG 是否齐全，以及启动参数是否有效。";
    wstring extra;
    try {extra=wide(detail);} catch(...) {extra=L"文件或设备错误";}
    return reason+L"\n\n"+extra.substr(0,480)+L"\n\n原版配置未改变。";
}

struct ExitTray {
    NOTIFYICONDATA icon{};
    UINT created=0;
    void install(HWND hwnd) {
        icon.cbSize=sizeof(icon);
        icon.hWnd=hwnd;
        icon.uID=1;
        icon.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;
        icon.uCallbackMessage=trayEvent;
        icon.hIcon=LoadIcon(GetModuleHandle(nullptr),MAKEINTRESOURCE(1));
        wcscpy_s(icon.szTip,L"ArkMates 原生实验版 · 双击退出");
        created=RegisterWindowMessage(L"TaskbarCreated");
        if(!restore()) throw runtime_error("Tray unavailable");
    }
    bool restore() {return Shell_NotifyIcon(NIM_ADD,&icon)!=FALSE;}
    ~ExitTray() {
        if(icon.hWnd) Shell_NotifyIcon(NIM_DELETE,&icon);
    }
};
