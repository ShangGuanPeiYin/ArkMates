#pragma once
#include <sstream>

// A private, inherited pipe for one complete deployment. Only the parent
// chooses atlas paths (argv) and HWNDs. No server socket or window messages
// that accept filenames, script, input injection or arbitrary commands.
struct Placement {
    HWND host=nullptr;
    double x=0,y=0,w=360,h=420,scale=.75,alpha=1,speed=1;
    unsigned dpi=96;
    bool active=false;
    int kind=0;
    unsigned sequence=0;
};
struct Link {
    Placement layout;
    bool dirty=true,placed=false;
    unsigned lastSequence=0;
    int lastTrack=-1;
    uint64_t frames=0;
    POINT position{};
    Clock::time_point sample{};
    float sx=1,sy=1;
    void apply(Pet& pet,Placement next) {
        if(next.sequence!=layout.sequence) {
            pet.requested=next.kind;
            pet.last=Clock::now();
        }
        if(!next.active && pet.shown) {
            ShowWindow(pet.hwnd,SW_HIDE);
            pet.shown=false;
        }
        if(next.active && !layout.active) pet.deadline=Clock::now();
        pet.scale=next.scale;
        pet.opacity=next.alpha;
        dirty=true;
        layout=next;
    }
    bool prepare(Pet& pet,Clock::time_point now,bool test) {
        auto& p=layout;
        if(!p.active || !p.host) return false;
        if(!IsWindow(p.host) || (!test && !IsWindowVisible(p.host))) {
            if(pet.shown) ShowWindow(pet.hwnd,SW_HIDE);
            pet.shown=false;
            return false;
        }
        if(now<pet.deadline) return false;
        if(p.dpi!=pet.dpi) { pet.resize(p.dpi); placed=false; }
        if(dirty || !placed) {
            float nextX=float(p.w/360.),nextY=float(p.h/420.);
            if(nextX!=sx || nextY!=sy) {
                sx=nextX; sy=nextY;
                D2D_MATRIX_3X2_F transform{sx,0,0,sy,0,0};
                HR(pet.visual->SetTransform(transform));
                HR(pet.desk.compositor->Commit());
            }
            POINT pt{LONG(round(p.x*p.dpi/96.)),LONG(round(p.y*p.dpi/96.))};
            if(!ClientToScreen(p.host,&pt)) return false;
            if(!placed || pt.x!=position.x || pt.y!=position.y || dirty) {
                require(SetWindowPos(pet.hwnd,p.host,pt.x,pt.y,int(ceil(pet.surface->physicalW*sx)),
                    int(ceil(pet.surface->physicalH*sy)),SWP_NOACTIVATE|SWP_NOOWNERZORDER)!=0,"Native placement");
                position=pt;
            }
            placed=true; dirty=false;
        }
        const double dt=chrono::duration<double>(now-pet.last).count()*p.speed;
        pet.prepare(now,dt);
        pet.deadline+=pet.period*((now-pet.deadline)/pet.period+1);
        return true;
    }
    void present(Pet& pet,Clock::time_point now,bool test) {
        auto pose=pet.present();
        ++frames;
        Pose transformed=pose;
        transformed.left*=sx; transformed.right*=sx;
        transformed.top*=sy; transformed.bottom*=sy;
        pet.updateRegion(transformed);
        if(!test && !pet.shown && (pet.seen || pet.invisibleTime>=3.) && IsWindowVisible(layout.host)) {
            require(SetWindowPos(pet.hwnd,layout.host,0,0,0,0,SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE|
                SWP_NOOWNERZORDER|SWP_SHOWWINDOW)!=0,"Native show");
            pet.shown=true;
        }
        if(test) require(!IsWindowVisible(pet.hwnd),"Unexpected visible native window");
        int track=pet.track();
        if(track!=lastTrack || layout.sequence!=lastSequence || now>=sample) {
            cout << "pose " << pet.id << " " << layout.sequence << " " << track << " " << frames
                 << " " << pose.left << " " << pose.top << " " << pose.right << " " << pose.bottom
                 << " " << pet.dpi << " " << position.x << " " << position.y << " " << pet.seen << "\n";
            sample=now+chrono::milliseconds(32);
            lastSequence=layout.sequence; lastTrack=track;
        }
    }
};
struct BridgeMeasurement {
    bool enabled=false;
    Clock::time_point start;
    vector<Frame> frames;
    void sampleNow(GPU& gpu) {
        ComPtr<IDXGIAdapter3> adapter;
        gpu.adapter.As(&adapter);
        cout<<"metrics ";
        sample(cout,adapter.Get());
        cout<<endl;
    }
    void finish(GPU& gpu) {
        enabled=false;
        sampleNow(gpu);
        cout<<"timing [";
        for(size_t i=0;i<frames.size();++i) {
            if(i) cout<<',';
            cout<<"["<<frames[i].start<<","<<frames[i].submit<<"]";
        }
        cout<<"]"<<endl;
        frames.clear();
    }
};
bool readCommands(HANDLE pipe,string& buffer,const Options& opt,vector<Link>& links,
                  BridgeMeasurement& metric,GPU& gpu,
                  vector<unique_ptr<Pet>>& pets) {
    DWORD available=0;
    if(!PeekNamedPipe(pipe,nullptr,0,nullptr,&available,nullptr)) return false;
    if(!available) return true;
    char bytes[16384];
    DWORD count=0;
    if(!ReadFile(pipe,bytes,min<DWORD>(available,sizeof(bytes)),&count,nullptr) || !count) return false;
    buffer.append(bytes,count);
    size_t end;
    while((end=buffer.find('\n'))!=string::npos) {
        istringstream line(buffer.substr(0,end));
        buffer.erase(0,end+1);
        string command;
        line>>command;
        if(command=="close") return false;
        if(opt.bridgeHidden && command=="sample") { metric.sampleNow(gpu); continue; }
        if(opt.bridgeHidden && command=="begin") {
            metric.frames.clear();
            metric.sampleNow(gpu);
            metric.start=Clock::now();
            metric.enabled=true;
            continue;
        }
        if(opt.bridgeHidden && command=="end") { metric.finish(gpu); continue; }
        unsigned id;
        uintptr_t handle=0;
        Placement p;
        require(command=="place" && (line>>id>>handle>>p.x>>p.y>>p.w>>p.h>>p.dpi>>p.scale>>p.alpha
            >>p.active>>p.sequence>>p.kind>>p.speed) && id<links.size() &&
            abs(p.x)<100000 && abs(p.y)<100000 && p.w>=1 && p.w<2000 && p.h>=1 && p.h<2000 &&
            p.dpi>=48 && p.dpi<=768 && abs(p.scale)>=.05 && abs(p.scale)<=8 &&
            p.alpha>=.25 && p.alpha<=1 && p.speed>=0 && p.speed<=20 && p.kind>=0 && p.kind<=3,
            "Invalid native placement");
        p.host=reinterpret_cast<HWND>(handle);
        DWORD pid=0;
        if(!GetWindowThreadProcessId(p.host,&pid)) { p.active=false; p.host=nullptr; }
        else require(pid==opt.bridgeParent,"Window outside parent process");
        links[id].apply(*pets[id],p);
    }
    require(buffer.size()<4096,"Oversized native command");
    return true;
}
void bridge(const Options& opt,GPU& gpu,Spine& spine) {
    HANDLE pipe=GetStdHandle(STD_INPUT_HANDLE);
    require(GetFileType(pipe)==FILE_TYPE_PIPE,"Parent pipe required");
    Desktop desk(gpu,spine,opt);
    WNDCLASS cls{};
    cls.hInstance=GetModuleHandle(nullptr);
    cls.lpfnWndProc=Pet::procedure;
    cls.lpszClassName=Pet::className;
    require(RegisterClass(&cls)!=0,"Register native class");
    vector<unique_ptr<Pet>> pets;
    vector<Link> links(opt.models.size());
    for(int i=0;i<int(links.size());++i) {
        try {
            auto& pet=pets.emplace_back(make_unique<Pet>(desk,i,opt));
            pet->prepare(Clock::now(),0);
        } catch(const exception& e) {
            throw runtime_error("Actor["+to_string(i)+"] "+e.what());
        }
    }
    desk.animation.step();
    for(auto& pet:pets) {
        auto pose=pet->present();
        cout << "ready " << pet->id << " " << pose.left << " " << pose.top << " " << pose.right << " "
             << pose.bottom << " " << desk.animation[pet->id].description << "\n";
    }
    cout<<"started "<<pets.size()<<" "<<desk.animation.concurrency()<<endl;
    HANDLE timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    if(!timer) timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
    require(timer!=nullptr,"Native bridge timer");
    auto probe=Clock::now();
    string buffer;
    BridgeMeasurement metric;
    cout.precision(12);
    while(readCommands(pipe,buffer,opt,links,metric,gpu,pets)) {
        MSG msg;
        while(PeekMessage(&msg,nullptr,0,0,PM_REMOVE)) {
            if(msg.message==WM_QUIT) { CloseHandle(timer); return; }
            TranslateMessage(&msg); DispatchMessage(&msg);
        }
        auto now=Clock::now();
        if(now>=probe) {
            for(auto& pet:pets) {
                auto& link=links[pet->id];
                link.dirty=true;
                pet->period=chrono::nanoseconds(1000000000/pet->refresh());
            }
            probe=now+chrono::milliseconds(500);
        }
        bool ready=false;
        auto next=now+chrono::milliseconds(24);
        for(auto& pet:pets) {
            auto& link=links[pet->id];
            if(link.prepare(*pet,now,opt.bridgeHidden)) ready=true;
            if(link.layout.active && pet->deadline>now) next=min(next,pet->deadline);
        }
        if(ready) {
            desk.animation.step();
            for(auto& pet:pets) if(desk.animation[pet->id].input.active)
                links[pet->id].present(*pet,now,opt.bridgeHidden);
            cout.flush();
            if(metric.enabled && metric.frames.size()<100000)
                metric.frames.push_back({chrono::duration<double,milli>(now-metric.start).count(),ms(now),-1});
        }
        LARGE_INTEGER due;
        due.QuadPart=-max(1LL,chrono::duration_cast<chrono::nanoseconds>(next-Clock::now()).count()/100);
        require(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)!=0,"Native bridge deadline");
        MsgWaitForMultipleObjectsEx(1,&timer,INFINITE,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
    }
    CloseHandle(timer);
}
