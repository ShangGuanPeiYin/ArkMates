#pragma once
#include <sstream>
#include <deque>
#include "phase-audit.h"
#include "sheet.h"
#include "audio-events.h"

// A private, inherited pipe. Only the parent chooses atlas paths and HWNDs. No server socket or window messages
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
    bool dirty=true,placed=false,newSlot=false;
    unsigned lastSequence=0;
    int lastTrack=-1;
    uint64_t frames=0;
    POINT position{},anchor{};
    int extendedW=0,extendedH=0;
    float subpixel=0;
    Clock::time_point sample{};
    float sx=1,sy=1;
    RECT sent{};
    Clock::time_point heartbeat{};
    void apply(Pet& pet,Placement next) {
        if(next.sequence!=layout.sequence) {
            pet.requested=next.kind;
            pet.last=Clock::now();
        }
        if(!next.active && pet.shown) {
            ShowWindow(pet.hwnd,SW_HIDE);
            pet.shown=false;
        }
        if(next.active && !layout.active) pet.deadline={};
        if(next.host!=layout.host) placed=false;
        pet.scale=next.scale;
        pet.opacity=next.alpha;
        dirty=true;
        layout=next;
    }
    bool prepare(Pet& pet,Clock::time_point now,bool test,SceneCost* cost,bool& commit) {
        auto& p=layout;
        if(!p.active || !p.host) return false;
        if(!IsWindow(p.host) || (!test && !IsWindowVisible(p.host))) {
            if(pet.shown) ShowWindow(pet.hwnd,SW_HIDE);
            pet.shown=false;
            return false;
        }
        // One timeline per refresh rate. All actors on the same display
        // advance together, including those that joined a running scene.
        if(newSlot) {
            if(!pet.desk.animation.firstFrame(pet.id,pet.requested,pet.scale,pet.opacity)) return false;
            newSlot=false;
            pet.last=now;
        }
        if(now<pet.deadline) return false;
        if(p.dpi!=pet.dpi) { pet.resize(p.dpi); placed=false; }
        if(dirty || !placed) {
            float nextX=float(p.w/360.),nextY=float(p.h/420.);
            const bool resized=nextX!=sx || nextY!=sy;
            if(resized) {
                sx=nextX; sy=nextY;
                D2D_MATRIX_3X2_F transform{sx,0,0,sy,0,0};
                HR(pet.visual->SetTransform(transform));
                commit=true;
            }
            POINT pt{LONG(round(p.x*p.dpi/96.)),LONG(round(p.y*p.dpi/96.))};
            if(!ClientToScreen(p.host,&pt)) return false;
            const double physicalX=p.x*p.dpi/96.;
            const float fraction=float(physicalX-round(physicalX));
            if(!placed || pt.x!=position.x || pt.y!=position.y || fraction!=subpixel || resized) {
                // The input-transparent window has room for ordinary motion.
                // Between edge crossings only the visual offset changes.
                auto at=cost ? Clock::now() : Clock::time_point{};
                int w=int(ceil(pet.surface->physicalW*sx)),h=int(ceil(pet.surface->physicalH*sy));
                if(!placed || pt.x<=anchor.x || pt.y<=anchor.y ||
                        pt.x+w>=anchor.x+extendedW || pt.y+h>=anchor.y+extendedH) {
                    const int slack=MulDiv(96,pet.dpi,96);
                    anchor={pt.x-slack,pt.y-slack};
                    extendedW=w+slack*2;
                    extendedH=h+slack*2;
                    require(SetWindowPos(pet.hwnd,p.host,anchor.x,anchor.y,extendedW,extendedH,
                        SWP_NOACTIVATE|SWP_NOOWNERZORDER)!=0,"Native placement");
                }
                subpixel=fraction;
                const float offset=float(pt.x-anchor.x)+fraction;
                HR(pet.visual->SetOffsetX(offset));
                HR(pet.visual->SetOffsetY(float(pt.y-anchor.y)));
                commit=true;
                if(test) {
                    RECT bounds{};
                    require(GetWindowRect(pet.hwnd,&bounds) && bounds.left==anchor.x && bounds.top==anchor.y
                        && bounds.right>=pt.x+w && bounds.bottom>=pt.y+h && bounds.left<=pt.x && bounds.top<=pt.y,
                        "Native tile outside window");
                    require(abs(bounds.left+double(offset)-pt.x-fraction)<.001,"Fractional position lost");
                }
                if(cost) cost->position+=ms(at);
                position=pt;
            }
            placed=true; dirty=false;
        }
        const double dt=chrono::duration<double>(now-pet.last).count()*p.speed;
        pet.prepare(now,dt);
        pet.deadline=Clock::time_point{}+pet.period*(now.time_since_epoch()/pet.period+1);
        return true;
    }
    void complete(Pet& pet,Clock::time_point now,bool test,SceneCost* cost,const Pose& pose) {
        if(cost) cost->mask|=1u<<pet.id;
        ++frames;
        Pose transformed=pose;
        transformed.left*=sx; transformed.right*=sx;
        transformed.top*=sy; transformed.bottom*=sy;
        auto at=cost ? Clock::now() : Clock::time_point{};
        pet.updateRegion(transformed);
        if(cost) cost->region+=ms(at);
        if(!test && !pet.shown && (pet.seen || pet.invisibleTime>=3.) && IsWindowVisible(layout.host)) {
            require(SetWindowPos(pet.hwnd,layout.host,0,0,0,0,SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE|
                SWP_NOOWNERZORDER|SWP_SHOWWINDOW)!=0,"Native show");
            pet.shown=true;
        }
        if(test) require(!IsWindowVisible(pet.hwnd),"Unexpected visible native window");
        int track=pet.track();
        const bool changed=!EqualRect(&sent,&pet.hit);
        if(track!=lastTrack || layout.sequence!=lastSequence || (now>=sample && changed) || now>=heartbeat) {
            if(cost) at=Clock::now();
            sent=pet.hit;
            heartbeat=now+chrono::milliseconds(250);
            cout << "pose " << pet.id << " " << layout.sequence << " " << track << " " << frames
                 << " " << pose.left << " " << pose.top << " " << pose.right << " " << pose.bottom
                 << " " << pet.dpi << " " << position.x << " " << position.y << " " << pet.seen << "\n";
            sample=now+chrono::milliseconds(32);
            lastSequence=layout.sequence; lastTrack=track;
            if(cost) cost->pipe+=ms(at);
        }
    }
};
struct BridgeMeasurement {
    bool enabled=false;
    Clock::time_point start;
    vector<SceneCost> frames;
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
        audit.finish(gpu);
        cout<<"timing [";
        for(size_t i=0;i<frames.size();++i) {
            if(i) cout<<',';
            auto& r=frames[i];
            cout<<"["<<r.start<<","<<r.submit<<","<<r.mask<<","<<r.animation<<","<<r.compose
                <<","<<r.present<<","<<r.region<<","<<r.position<<","<<r.pipe<<","<<r.presents;
            for(double t:r.draw) cout<<","<<t;
            cout<<"]";
        }
        cout<<"]"<<endl;
        frames.clear();
    }
};
// Handles are stable slot indices. Pipe order is authoritative: old pose
// replies always precede the acknowledgement for a reused slot.
struct Deployment {
    const Options& options;
    Desktop& desk;
    Sheets& sheets;
    vector<Link>& links;
    vector<unique_ptr<Pet>>& pets;
    struct Request {
        unsigned id;
        uint64_t token;
        int pma;
        string path;
        bool started=false,cancelled=false;
    };
    deque<Request> queue;
    Clock::time_point shrink{};
    void reclaim(Clock::time_point now) {
        desk.animation.reclaim(now);
        if(shrink==Clock::time_point{} || now<shrink || !queue.empty()) return;
        shrink={};
        // No D3D resources are destroyed on an animation worker. Detach old
        // scratch allocations together after the deployment has settled.
        desk.surfaces.clear();
        for(auto& pet:pets) if(pet) pet->surface=desk.acquire(pet->dpi);
        desk.gpu.stream.Reset();
        desk.gpu.capacity=0;
        vector<float>().swap(desk.gpu.verticesCPU);
    }
    void drop(unsigned id) {
        for(auto& job:queue) if(job.id==id) job.cancelled=true;
        if(id>=pets.size()) return;
        if(pets[id]) {
            for(auto& [key,sheet]:sheets.groups) sheet.members.clear();
            pets[id].reset();
            shrink=Clock::now()+chrono::seconds(2);
        }
        links[id]=Link{};
        desk.animation.removeActor(id);
        erase_if(desk.gpu.cache,[&](auto& element) {
            for(auto& pet:pets) if(pet) for(auto& view:pet->pages)
                if(view.Get()==element.second.Get()) return false;
            return true;
        });
    }
    void pump() {
        if(queue.empty()) return;
        auto& job=queue.front();
        if(job.cancelled && !job.started) {queue.pop_front();return;}
        const auto id=job.id;
        const auto token=job.token;
        if(pets.size()<13) { pets.resize(13); links.resize(13); }
        require(!pets[id],"Native slot still occupied");
        try {
            if(!job.started) {
                auto file=fs::path(wide(job.path));
                desk.animation.beginAsync(file,job.pma);
                job.started=true;
                return;
            } else {
                if(!desk.animation.finishAsync(int(id),job.cancelled)) return;
                if(job.cancelled) {queue.pop_front();return;}
            }
            auto& pet=pets[id];
            pet=make_unique<Pet>(desk,int(id),options);
            pet->period=chrono::nanoseconds(1000000000/pet->refresh());
            pet->requested=-1;
            links[id].newSlot=true;
            Pose pose;
            pose.parse(desk.animation.frame(id),pet->pages.size(),desk.gpu.verticesCPU);
            cout<<"added "<<id<<" "<<token<<" "<<pose.left<<" "<<pose.top<<" "<<pose.right<<" "
                <<pose.bottom<<" "<<desk.animation[id].description<<endl;
        } catch(const exception& e) {
            drop(id);
            string error=e.what();
            replace(error.begin(),error.end(),'\n',' ');
            replace(error.begin(),error.end(),'\r',' ');
            cout<<"rejected "<<id<<" "<<token<<" "<<error.substr(0,500)<<endl;
        }
        queue.pop_front();
    }
};
bool readCommands(HANDLE pipe,string& buffer,const Options& opt,vector<Link>& links,
                  BridgeMeasurement& metric,GPU& gpu,Deployment& live,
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
            audit.begin(live.desk);
            metric.sampleNow(gpu);
            metric.start=Clock::now();
            metric.enabled=true;
            continue;
        }
        if(opt.bridgeHidden && command=="end") { metric.finish(gpu); continue; }
        unsigned id;
        if(command=="drop") {
            require((line>>id) && id<13,"Invalid native slot");
            live.drop(id);
            continue;
        }
        if(command=="add") {
            uint64_t token;
            int pma;
            string path;
            require((line>>id>>token>>pma) && id<13 && (pma==0 || pma==1) &&
                (getline(line>>ws,path)) && !path.empty() && path.size()<131072,"Invalid live model");
            live.queue.push_back({id,token,pma,std::move(path)});
            continue;
        }
        uintptr_t handle=0;
        Placement p;
        require(command=="place" && (line>>id>>handle>>p.x>>p.y>>p.w>>p.h>>p.dpi>>p.scale>>p.alpha
            >>p.active>>p.sequence>>p.kind>>p.speed) && id<links.size() && pets[id] &&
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
    require(buffer.size()<131328,"Oversized native command");
    return true;
}
void registerPetClass() {
    WNDCLASS cls{};
    cls.hInstance=GetModuleHandle(nullptr);
    cls.lpfnWndProc=Pet::procedure;
    cls.lpszClassName=Pet::className;
    require(RegisterClass(&cls)!=0,"Register native class");
}
#include "binding-check.h"
void captureSheet(Options opt,GPU& gpu,Spine& spine) {
    fs::create_directories(opt.capture);
    opt.bridgeParent=GetCurrentProcessId();
    opt.bridgeHidden=true;
    Desktop desk(gpu,spine,opt);
    registerPetClass();
    vector<unique_ptr<Pet>> pets;
    for(int i=0;i<int(opt.models.size());i++) {
        auto& pet=pets.emplace_back(make_unique<Pet>(desk,i,opt));
        pet->resize(UINT(round(opt.dpr*96)));
        require(!IsWindowVisible(pet->hwnd),"Unexpected visible capture");
    }
    for(int step=0;step<opt.steps;++step) {
        for(auto& pet:pets)
            desk.animation[pet->id].input={true,opt.seconds/opt.steps,opt.scale,opt.opacity,!step && opt.action ? opt.action : -1,false};
        desk.animation.step();
    }
    Sheets sheets;
    if(opt.checkBindings) {
        checkSheetBindings(opt,desk,pets,sheets);
        return;
    }
    sheets.draw(desk,pets,nullptr,&opt.capture);
    for(auto& pet:pets) require(!IsWindowVisible(pet->hwnd),"Unexpected visible capture");
}
void bridge(const Options& opt,GPU& gpu,Spine& spine) {
    auto footprint=[&](const char* stage) {
        if(!opt.bridgeHidden || !GetEnvironmentVariableW(L"ARK_TEST_MEMORY",nullptr,0)) return;
        ComPtr<IDXGIAdapter3> adapter;
        gpu.adapter.As(&adapter);
        cout<<"footprint ";
        sample(cout,adapter.Get(),stage);
        cout<<endl;
    };
    footprint("device");
    HANDLE pipe=GetStdHandle(STD_INPUT_HANDLE);
    require(GetFileType(pipe)==FILE_TYPE_PIPE,"Parent pipe required");
    Desktop desk(gpu,spine,opt);
    footprint("actors");
    registerPetClass();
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
    footprint("textures");
    desk.animation.step();
    Sheets sheets;
    sheets.draw(desk,pets,nullptr);
    footprint("first");
    for(auto& pet:pets) {
        auto& pose=sheets.poses[pet->id];
        cout << "ready " << pet->id << " " << pose.left << " " << pose.top << " " << pose.right << " "
             << pose.bottom << " " << desk.animation[pet->id].description << "\n";
    }
    AudioWatch audio;
    cout<<"started "<<pets.size()<<" "<<desk.animation.concurrency()<<" "<<audio.registered<<" live"<<endl;
    HANDLE timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    if(!timer) timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
    require(timer!=nullptr,"Native bridge timer");
    auto probe=Clock::now();
    string buffer;
    BridgeMeasurement metric;
    Deployment live{opt,desk,sheets,links,pets};
    cout.precision(12);
    for(;;) {
        auto incoming=metric.enabled ? Clock::now() : Clock::time_point{};
        if(!readCommands(pipe,buffer,opt,links,metric,gpu,live,pets)) break;
        live.pump();
        SceneCost measurement;
        SceneCost* cost=metric.enabled ? &measurement : nullptr;
        if(cost && incoming!=Clock::time_point{}) cost->pipe=ms(incoming);
        if(audio.events->take()) cout<<"audio-change"<<endl;
        MSG msg;
        while(PeekMessage(&msg,nullptr,0,0,PM_REMOVE)) {
            if(msg.message==WM_QUIT) { CloseHandle(timer); return; }
            TranslateMessage(&msg); DispatchMessage(&msg);
        }
        auto now=Clock::now();
        if(now>=probe) {
            live.reclaim(now);
            for(auto& pet:pets) if(pet) {
                auto& link=links[pet->id];
                link.dirty=true;
                pet->period=chrono::nanoseconds(1000000000/pet->refresh());
            }
            probe=now+chrono::milliseconds(500);
        }
        bool ready=false,commit=false;
        auto next=now+chrono::milliseconds(24);
        for(auto& pet:pets) if(pet) {
            auto& link=links[pet->id];
            if(link.prepare(*pet,now,opt.bridgeHidden,cost,commit)) ready=true;
            if(link.layout.active && pet->deadline>now) next=min(next,pet->deadline);
        }
        if(ready) {
            auto at=cost ? Clock::now() : Clock::time_point{};
            audit.start();
            desk.animation.step();
            audit.tick(1);
            if(cost) cost->animation=ms(at);
            unsigned submitted=0;
            for(auto& pet:pets) if(pet && desk.animation[pet->id].input.active) submitted|=1u<<pet->id;
            sheets.draw(desk,pets,cost,nullptr,commit);
            audit.tick(5);
            for(auto& pet:pets) if(pet && (submitted&(1u<<pet->id)))
                links[pet->id].complete(*pet,now,opt.bridgeHidden,cost,sheets.poses[pet->id]);
            if(cost) at=Clock::now();
            cout.flush();
            audit.tick(6);
            if(cost && metric.frames.size()<100000) {
                cost->pipe+=ms(at);
                cost->start=chrono::duration<double,milli>(now-metric.start).count();
                cost->submit=ms(now);
                metric.frames.push_back(*cost);
            }
        }
        LARGE_INTEGER due;
        due.QuadPart=-max(1LL,chrono::duration_cast<chrono::nanoseconds>(next-Clock::now()).count()/100);
        require(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)!=0,"Native bridge deadline");
        MsgWaitForMultipleObjectsEx(1,&timer,INFINITE,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
    }
    CloseHandle(timer);
}
