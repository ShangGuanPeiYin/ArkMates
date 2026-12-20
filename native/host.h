#pragma once
#include "gpu.h"
#include <windowsx.h>
#include <dcomp.h>
#include <memory>

inline void require(bool ok, const char* message) {
    if (!ok) throw runtime_error(message);
}

// Match updateQuiet.js: compare the foreground client area in physical pixels,
// ignoring the desktop, taskbar, own windows and framed maximized windows.
HMONITOR fullscreenMonitor() {
    HWND win=GetForegroundWindow();
    DWORD pid=0;
    wchar_t name[256]{};
    if (!win || IsIconic(win) || !GetWindowThreadProcessId(win,&pid) || pid==GetCurrentProcessId()
        || !GetClassName(win,name,256)) return nullptr;
    for (auto skip:{L"Progman",L"WorkerW",L"Shell_TrayWnd",L"Shell_SecondaryTrayWnd"})
        if (!_wcsicmp(name,skip)) return nullptr;
    if (IsZoomed(win) && (GetWindowLong(win,GWL_STYLE)&WS_CAPTION)==WS_CAPTION) return nullptr;
    auto monitor=MonitorFromWindow(win,MONITOR_DEFAULTTONULL);
    MONITORINFO info{};
    info.cbSize=sizeof(info);
    RECT r;
    if (!GetMonitorInfo(monitor,&info) || !GetClientRect(win,&r)
        || !ClientToScreen(win,reinterpret_cast<POINT*>(&r))
        || !ClientToScreen(win,reinterpret_cast<POINT*>(&r.right))) return nullptr;
    auto m=info.rcMonitor;
    return r.left<=m.left && r.top<=m.top && r.right>=m.right && r.bottom>=m.bottom ? monitor : nullptr;
}

struct Desktop {
    GPU& gpu;
    Animations animation;
    bool hiddenTest;
    ComPtr<IDXGIFactory2> factory;
    ComPtr<IDCompositionDevice> compositor;
    map<UINT,weak_ptr<Surface>> surfaces;
    Desktop(GPU& g,Spine& s,const Options& opt):gpu(g),animation(opt,s),hiddenTest(opt.test || opt.bridgeParent!=0) {
        HR(g.adapter->GetParent(IID_PPV_ARGS(&factory)));
        ComPtr<IDXGIDevice> dx;
        HR(g.device.As(&dx));
        HR(DCompositionCreateDevice(dx.Get(),IID_PPV_ARGS(&compositor)));
    }
    shared_ptr<Surface> acquire(UINT dpi) {
        auto surface=surfaces[dpi].lock();
        if (!surface) surfaces[dpi]=surface=make_shared<Surface>(gpu,dpi/96.);
        return surface;
    }
};

struct SceneCost {
    double start=0,submit=0;
    unsigned mask=0;
    double animation=0,draw[13]{},compose=0,present=0,region=0,position=0,pipe=0;
    int presents=0;
};
struct Pet {
    Desktop& desk;
    int id;
    vector<View> pages;
    HWND hwnd=nullptr;
    unique_ptr<ExitTray> tray;
    double invisibleTime=0, nextProbe=0;
    bool seen=false, attached=false;
    Texture alphaProbe;
    UINT probeW=0,probeH=0;
    ComPtr<IDCompositionTarget> target;
    ComPtr<IDCompositionVisual> visual, tile, image;
    ComPtr<IDXGISwapChain1> chain;
    // DComp has no visual content getter. Keep the exact interface accepted
    // by SetContent, including while a different display group is inactive.
    ComPtr<IDXGISwapChain1> imageChain;
    unsigned bindings=0;
    void bindImage(IDXGISwapChain1* value) {
        HR(image->SetContent(value));
        imageChain=value;
        ++bindings;
    }
    Target back;
    shared_ptr<Surface> surface;
    UINT dpi=96, pendingDpi=0;
    double scale, opacity, remainder=0;
    RECT hit{};
    bool hitSet=false;
    POINT origin{}, down{};
    bool pressed=false, moved=false, hidden=false, walking=false, shown=false;
    int misses=0, requested=-1;
    Clock::time_point last=Clock::now();
    static constexpr auto className=L"ArkMates.Native.Pet";
    static constexpr UINT moveFlags=SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOSIZE;
    static LRESULT CALLBACK procedure(HWND win,UINT message,WPARAM w,LPARAM l) {
        if (message==WM_NCCREATE) {
            auto p=static_cast<CREATESTRUCT*>(reinterpret_cast<void*>(l))->lpCreateParams;
            SetWindowLongPtr(win,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(p));
        }
        auto p=reinterpret_cast<Pet*>(GetWindowLongPtr(win,GWLP_USERDATA));
        if (!p) return DefWindowProc(win,message,w,l);
        if (p->tray && message==p->tray->created && message!=0) {
            if(!p->tray->restore()) PostQuitMessage(0);
            return 0;
        }
        if(p->attached) {
            if(message==WM_NCHITTEST) return HTTRANSPARENT;
            if(message==WM_DPICHANGED) return 0; // parent supplies the output DPI
            if(message>=WM_MOUSEFIRST && message<=WM_MOUSELAST) return 0;
        }
        switch (message) {
        case trayEvent:
            if (l==WM_LBUTTONDBLCLK) PostQuitMessage(0);
            if (l==WM_RBUTTONUP && p->tray) {
                if(MessageBox(nullptr,L"退出本次原生引擎实验？",appTitle,MB_YESNO|MB_ICONQUESTION)==IDYES)
                    PostQuitMessage(0);
            }
            return 0;
        case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
        case WM_ERASEBKGND: return 1;
        case WM_CLOSE: PostQuitMessage(0); return 0;
        case WM_NCHITTEST: {
            POINT cursor{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            ScreenToClient(win,&cursor);
            return PtInRect(&p->hit,cursor) ? HTCLIENT : HTTRANSPARENT;
        }
        case WM_DPICHANGED: {
            p->pendingDpi=HIWORD(w);
            auto r=reinterpret_cast<RECT*>(l);
            SetWindowPos(win,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,
                SWP_NOACTIVATE|SWP_NOZORDER);
            return 0;
        }
        case WM_LBUTTONDOWN: {
            RECT rect;
            GetWindowRect(win,&rect);
            p->origin={rect.left,rect.top};
            p->down={GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            ClientToScreen(win,&p->down);
            p->pressed=true;
            p->moved=false;
            if (!p->desk.hiddenTest) SetCapture(win);
            return 0;
        }
        case WM_MOUSEMOVE:
        case WM_LBUTTONUP: {
            if (!p->pressed) return 0;
            POINT cursor{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            ClientToScreen(win,&cursor);
            int dx=cursor.x-p->down.x,dy=cursor.y-p->down.y;
            if (abs(dx)+abs(dy)>MulDiv(4,p->dpi,96)) p->moved=true;
            if (p->moved) SetWindowPos(win,nullptr,p->origin.x+dx,p->origin.y+dy,0,0,moveFlags);
            if (message==WM_LBUTTONUP) {
                p->pressed=false;
                if (!p->moved) p->requested=1;
                if (GetCapture()==win) ReleaseCapture();
            }
            return 0;
        }
        case WM_CAPTURECHANGED: p->pressed=false; return 0;
        case WM_MOUSEWHEEL: {
            double factor=pow(1.1,GET_WHEEL_DELTA_WPARAM(w)/120.);
            p->scale=copysign(clamp(abs(p->scale)*factor,.35,2.),p->scale);
            return 0;
        }
        case WM_RBUTTONUP: {
            if (p->desk.hiddenTest) return 0;
            HMENU menu=CreatePopupMenu();
            AppendMenu(menu,MF_STRING,1,L"互动");
            AppendMenu(menu,MF_STRING,2,p->walking ? L"停止行走" : L"开始行走");
            AppendMenu(menu,MF_STRING,3,L"左右翻转");
            AppendMenu(menu,MF_STRING,4,L"退出实验引擎");
            POINT point{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            ClientToScreen(win,&point);
            int choice=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_NONOTIFY,point.x,point.y,0,win,nullptr);
            DestroyMenu(menu);
            if (choice==1) p->requested=1;
            if (choice==2) { p->walking=!p->walking; p->requested=p->walking ? 2 : 0; }
            if (choice==3) p->scale=-p->scale;
            if (choice==4) PostQuitMessage(0);
            return 0;
        }
        }
        return DefWindowProc(win,message,w,l);
    }
    Pet(Desktop& d,int index,const Options& opt):desk(d),id(index),
        pages(d.animation.loadPages(d.gpu,id)),scale(opt.scale),opacity(opt.opacity) {
        attached=opt.bridgeParent!=0;
        walking=opt.action==2;
        requested=opt.action;
        RECT area{};
        require(SystemParametersInfo(SPI_GETWORKAREA,0,&area,0)!=0,"No work area");
        hwnd=CreateWindowEx((attached?WS_EX_LAYERED|WS_EX_TRANSPARENT:0)|WS_EX_NOREDIRECTIONBITMAP|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_TOPMOST,
            className,L"ArkMates Native",WS_POPUP,area.left,area.top,360,420,
            nullptr,nullptr,GetModuleHandle(nullptr),this);
        require(hwnd!=nullptr,"CreateWindowEx");
        if(attached) {
            // Input belongs to the existing petMouse layer. Layered +
            // transparent also passes through to windows on other threads.
            require(SetLayeredWindowAttributes(hwnd,0,255,LWA_ALPHA)!=0,"Layered native window");
            auto style=GetWindowLong(hwnd,GWL_EXSTYLE);
            require((style&WS_EX_LAYERED) && (style&WS_EX_TRANSPARENT),"Native input transparency");
        }
        HR(d.compositor->CreateTargetForHwnd(hwnd,TRUE,&target));
        HR(d.compositor->CreateVisual(&visual));
        HR(target->SetRoot(visual.Get()));
        if(attached) {
            HR(visual->SetBitmapInterpolationMode(DCOMPOSITION_BITMAP_INTERPOLATION_MODE_LINEAR));
            HR(d.compositor->CreateVisual(&tile));
            HR(d.compositor->CreateVisual(&image));
            HR(visual->AddVisual(tile.Get(),TRUE,nullptr));
            HR(tile->AddVisual(image.Get(),TRUE,nullptr));
        }
        resize(GetDpiForWindow(hwnd));
        if(attached) return;
        int spacing=(area.right-area.left)/int(opt.models.size());
        int x=area.left+spacing*id+spacing/2-int(surface->physicalW)/2;
        int y=area.bottom-MulDiv(396,dpi,96);
        SetWindowPos(hwnd,nullptr,x,y,0,0,moveFlags);
    }
    ~Pet() {
        tray.reset();
        if (hwnd) DestroyWindow(hwnd);
    }
    void resize(UINT value) {
        dpi=value;
        surface=desk.acquire(dpi);
        UINT w=surface->physicalW,h=surface->physicalH;
        if (attached) return; // Sheet owns the composition chain in managed mode.
        if (chain) {
            back.Reset();
            HR(chain->ResizeBuffers(0,w,h,DXGI_FORMAT_UNKNOWN,0));
        } else {
            DXGI_SWAP_CHAIN_DESC1 desc{};
            desc.Width=w; desc.Height=h; desc.Format=formatBGRA;
            desc.SampleDesc.Count=1;
            desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.BufferCount=2;
            desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
            desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
            desc.Scaling=DXGI_SCALING_STRETCH;
            HR(desk.factory->CreateSwapChainForComposition(desk.gpu.device.Get(),&desc,nullptr,&chain));
            HR(visual->SetContent(chain.Get()));
        }
        Texture tex;
        HR(chain->GetBuffer(0,IID_PPV_ARGS(&tex)));
        HR(desk.gpu.device->CreateRenderTargetView(tex.Get(),nullptr,&back));
        SetWindowPos(hwnd,nullptr,0,0,w,h,SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOMOVE);
        HR(desk.compositor->Commit());
    }
    void visibility(bool full) {
        if (full) {
            misses=0;
            if (!hidden) {
                if (GetCapture()==hwnd) ReleaseCapture();
                if (!desk.hiddenTest) ShowWindow(hwnd,SW_HIDE);
                hidden=true;
                shown=false;
            }
        } else if (hidden && ++misses>=2) {
            hidden=false;
            last=Clock::now();
        }
    }
    void walk(double dt) {
        MONITORINFO info{};
        info.cbSize=sizeof(info);
        RECT r{};
        if (!GetMonitorInfo(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&info) || !GetWindowRect(hwnd,&r)) return;
        auto center=(r.left+r.right)/2;
        auto margin=MulDiv(56,dpi,96);
        if (center<=info.rcWork.left+margin) scale=abs(scale);
        if (center>=info.rcWork.right-margin) scale=-abs(scale);
        remainder+=84*scale*dpi/96*min(dt,.1);
        int offset=int(remainder);
        remainder-=offset;
        if (offset) SetWindowPos(hwnd,nullptr,r.left+offset,r.top,0,0,moveFlags);
    }
    unsigned refresh() const {
        MONITORINFOEX info{};
        info.cbSize=sizeof(info);
        DEVMODE mode{};
        mode.dmSize=sizeof(mode);
        if (GetMonitorInfo(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&info) &&
            EnumDisplaySettings(info.szDevice,ENUM_CURRENT_SETTINGS,&mode) && mode.dmDisplayFrequency>1)
            return mode.dmDisplayFrequency;
        return 60; // Only if the driver does not report a refresh rate.
    }
    Clock::time_point deadline=Clock::now();
    chrono::nanoseconds period{};
    int track() {
        return desk.animation[id].track;
    }
    void prepare(Clock::time_point now,double elapsed=-1) {
        if (pendingDpi) { UINT next=pendingDpi; pendingDpi=0; resize(next); }
        double dt=elapsed>=0 ? elapsed : chrono::duration<double>(now-last).count();
        last=now;
        desk.animation[id].input={true,dt,scale,opacity,requested,walking};
        requested=-1;
    }
    void draw(double elapsed=-1) {
        if(hidden) return;
        prepare(Clock::now(),elapsed);
        desk.animation.step();
        present();
    }
    Pose present() {
        require(!attached,"Managed pets share one sheet");
        auto& input=desk.animation[id].input;
        input.active=false;
        auto pose=surface->draw(desk.gpu,desk.animation.frame(id),pages);
        if (walking && !pressed && track()==2) walk(input.dt);
        surface->compose(desk.gpu,back.Get());
        if(!seen) {
            invisibleTime+=min(.25,input.dt);
            if(invisibleTime>=nextProbe) {
                Texture tex;
                HR(chain->GetBuffer(0,IID_PPV_ARGS(&tex)));
                auto bytes=desk.gpu.read(tex.Get());
                for(size_t i=3;i<bytes.size();i+=4) if(bytes[i]) {seen=true;break;}
                nextProbe=invisibleTime+.25;
                if(!seen && invisibleTime>=3.) throw runtime_error("Invisible model "+to_string(id+1));
            }
            if(!seen) {updateRegion(Pose{}); return Pose{};}
        }
        HR(chain->Present(0,0));
        updateRegion(pose);
        if (!shown && !desk.hiddenTest) {
            ShowWindow(hwnd,SW_SHOWNOACTIVATE);
            shown=true;
        }
        return pose;
    }
    void updateRegion(const Pose& pose) {
        // A real HWND region gives cross-process pass-through outside the same
        // 10 DIP padded hit rectangle used by pet.js. HTTRANSPARENT alone cannot.
        auto edge=[&](float v,int limit){return LONG(round(clamp(v,0.f,float(limit))*dpi/96.));};
        RECT next{edge(pose.left-10,360),edge(pose.top-10,420),edge(pose.right+10,360),edge(pose.bottom+10,420)};
        if (pose.right<=pose.left || pose.bottom<=pose.top || IsRectEmpty(&next)) SetRectEmpty(&next);
        if (attached) { hit=next; hitSet=true; return; }
        if (!hitSet || !EqualRect(&hit,&next)) {
            HRGN region=CreateRectRgnIndirect(&next);
            if (!region || !SetWindowRgn(hwnd,region,TRUE)) {
                if (region) DeleteObject(region);
                throw runtime_error("SetWindowRgn");
            }
            hit=next;
            hitSet=true;
        }
    }
    void verifyHidden() {
        draw();
        require(!IsWindowVisible(hwnd) && !IsRectEmpty(&hit),"Hidden window");
        auto style=GetWindowLong(hwnd,GWL_EXSTYLE);
        require((style&WS_EX_TOPMOST) && (style&WS_EX_NOACTIVATE),"Topmost and no activation");
        POINT center{(hit.left+hit.right)/2,(hit.top+hit.bottom)/2};
        auto test=[&](POINT point) {
            ClientToScreen(hwnd,&point);
            return SendMessage(hwnd,WM_NCHITTEST,0,MAKELPARAM(point.x,point.y));
        };
        require(test(center)==HTCLIENT && test({0,0})==HTTRANSPARENT,"Hit region");
        updateRegion(Pose{});
        require(test(center)==HTTRANSPARENT && IsRectEmpty(&hit),"Empty pose must pass through");
        draw();
        require(test(center)==HTCLIENT,"Restore after empty pose");
        auto pos=MAKELPARAM(center.x,center.y);
        SendMessage(hwnd,WM_LBUTTONDOWN,0,pos);
        SendMessage(hwnd,WM_LBUTTONUP,0,pos);
        require(requested==1,"Headpat");
        draw();
        SendMessage(hwnd,WM_LBUTTONDOWN,0,pos);
        SendMessage(hwnd,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(center.x+18,center.y-12));
        SendMessage(hwnd,WM_LBUTTONUP,0,pos);
        RECT rect{};
        GetWindowRect(hwnd,&rect);
        require(!pressed && moved && rect.left==origin.x+18 && rect.top==origin.y-12,"Drag");
        auto old=scale;
        SendMessage(hwnd,WM_MOUSEWHEEL,MAKEWPARAM(0,WHEEL_DELTA),0);
        require(abs(scale)>abs(old),"Wheel");
        for (UINT next:{120u,144u,192u,96u}) {
            SendMessage(hwnd,WM_DPICHANGED,MAKEWPARAM(next,next),reinterpret_cast<LPARAM>(&rect));
            draw();
            require(surface->physicalW==360*next/96 && surface->width==720*next/96,"DPI");
        }
        auto left=[&] { RECT r; GetWindowRect(hwnd,&r); return r.left; };
        walking=true;
        requested=2;
        auto start=left();
        draw(.1);
        require(track()==2 && left()!=start,"Walk after drag");
        start=left();
        for (int repeat=0;repeat<2;repeat++) {
            SendMessage(hwnd,WM_LBUTTONDOWN,0,pos);
            SendMessage(hwnd,WM_LBUTTONUP,0,pos);
            draw(.08);
            require(track()==1 && left()==start,"Click interrupts walk");
        }
        visibility(true);
        auto time=last;
        draw();
        visibility(false);
        require(hidden && time==last && track()==1 && left()==start,"Hidden frame");
        visibility(false);
        draw(.01);
        require(track()==1 && left()==start,"Interaction survives hide");
        draw(60);
        draw(.1);
        require(track()==2 && left()!=start,"Resume movement after interaction");
        cout << "refresh=" << refresh() << "Hz ";
        require(!hidden && !IsWindowVisible(hwnd) && time!=last,"Resume");
        cout << id << " hidden host checks passed" << endl;
    }
};

void desktop(const Options& opt,GPU& gpu,Spine& spine) {
    Desktop desk(gpu,spine,opt);
    WNDCLASS cls{};
    cls.hInstance=GetModuleHandle(nullptr);
    cls.lpfnWndProc=Pet::procedure;
    cls.lpszClassName=Pet::className;
    cls.hCursor=LoadCursor(nullptr,IDC_HAND);
    require(RegisterClass(&cls)!=0,"RegisterClass");
    vector<unique_ptr<Pet>> pets;
    for (int i=0;i<int(opt.models.size());++i) pets.emplace_back(make_unique<Pet>(desk,i,opt));
    auto initial=Clock::now();
    for(auto& pet:pets) pet->last=pet->deadline=initial;
    if(opt.startupTest) {
        for(auto& p:pets) {
            for(int i=0;i<14 && !p->seen;i++) p->draw(i==0 ? 0. : .25);
            require(p->seen && !IsWindowVisible(p->hwnd),"Invisible startup test");
        }
        SendMessage(pets[0]->hwnd,trayEvent,0,WM_LBUTTONDBLCLK);
        MSG quit{};
        require(PeekMessage(&quit,nullptr,WM_QUIT,WM_QUIT,PM_REMOVE)!=0,"Tray exit");
        cout << "Startup and exit checks passed" << endl;
        return;
    }
    if (opt.test) {
        for (auto& pet:pets) pet->prepare(initial,.1);
        desk.animation.step();
        for (auto& pet:pets) pet->present();
        for (auto& pet:pets) {
            auto& actor=desk.animation[pet->id];
            if(actor.source<0) continue;
            int source=actor.source;
            require(desk.animation.frame(pet->id)==desk.animation.frame(source),"Pose sharing");
            pet->requested=1;
            for(auto& p:pets) p->prepare(initial,.02);
            desk.animation.step();
            require(actor.source<0 && actor.track==1 && desk.animation[source].track!=1,
                "Interaction must detach shared animation");
            for(auto& p:pets) p->present();
            cout << "shared actor " << pet->id << " diverged from " << source << endl;
            break;
        }
        for (auto& pet:pets) pet->verifyHidden();
        return;
    }
    pets.front()->tray=make_unique<ExitTray>();
    pets.front()->tray->install(pets.front()->hwnd);
    HANDLE timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    if (!timer) timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
    require(timer!=nullptr,"Frame timer");
    auto probe=Clock::now();
    for (;;) {
        MSG msg;
        while (PeekMessage(&msg,nullptr,0,0,PM_REMOVE)) {
            if (msg.message==WM_QUIT) { CloseHandle(timer); return; }
            TranslateMessage(&msg);
            DispatchMessage(&msg);
        }
        auto now=Clock::now();
        if (now>=probe) {
            HMONITOR full=fullscreenMonitor();
            for (auto& pet:pets) {
                pet->visibility(full && full==MonitorFromWindow(pet->hwnd,MONITOR_DEFAULTTONEAREST));
                auto hz=opt.fps ? unsigned(opt.fps) : pet->refresh();
                pet->period=chrono::nanoseconds(1000000000/hz);
            }
            probe=now+chrono::milliseconds(800);
        }
        auto next=probe;
        bool ready=false;
        for (auto& pet:pets) {
            if (pet->hidden) continue;
            if (now>=pet->deadline) {
                pet->prepare(now);
                ready=true;
                pet->deadline+=pet->period*((now-pet->deadline)/pet->period+1);
            }
            next=min(next,pet->deadline);
        }
        if(ready) {
            desk.animation.step();
            for(auto& pet:pets) if(desk.animation[pet->id].input.active) pet->present();
        }
        LARGE_INTEGER due;
        due.QuadPart=-max(1LL,chrono::duration_cast<chrono::nanoseconds>(min(next,probe)-Clock::now()).count()/100);
        require(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)!=0,"Frame deadline");
        MsgWaitForMultipleObjectsEx(1,&timer,INFINITE,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
    }
}
