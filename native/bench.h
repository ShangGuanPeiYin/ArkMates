#pragma once
#include <psapi.h>

using Query=ComPtr<ID3D11Query>;
struct Timer {
    Query frequency,begin,end;
    int index=-1;
    void init(GPU& gpu) {
        D3D11_QUERY_DESC desc{D3D11_QUERY_TIMESTAMP_DISJOINT,0};
        HR(gpu.device->CreateQuery(&desc,&frequency));
        desc.Query=D3D11_QUERY_TIMESTAMP;
        HR(gpu.device->CreateQuery(&desc,&begin));
        HR(gpu.device->CreateQuery(&desc,&end));
    }
    void start(GPU& gpu,int frame) {
        index=frame;
        gpu.ctx->Begin(frequency.Get());
        gpu.ctx->End(begin.Get());
    }
    void stop(GPU& gpu) {
        gpu.ctx->End(end.Get());
        gpu.ctx->End(frequency.Get());
    }
    double read(GPU& gpu) {
        D3D11_QUERY_DATA_TIMESTAMP_DISJOINT data{};
        UINT64 a,b;
        auto readOne=[&](ID3D11Query* q,auto& value) {
            auto start=Clock::now();
            HRESULT status;
            while ((status=gpu.ctx->GetData(q,&value,sizeof(value),0))==S_FALSE) {
                if(ms(start)>2000) throw runtime_error("GPU timestamp timeout");
                Sleep(1);
            }
            HR(status);
        };
        readOne(frequency.Get(),data);
        if(data.Disjoint || !data.Frequency) return -1;
        readOne(begin.Get(),a); readOne(end.Get(),b);
        return (b-a)*1000./data.Frequency;
    }
};
struct Frame { double start,submit,gpu; };
long long epochMS() {
    return chrono::duration_cast<chrono::milliseconds>(chrono::system_clock::now().time_since_epoch()).count();
}
void sample(ostream& file,IDXGIAdapter3* adapter,const char* phase="periodic") {
    PROCESS_MEMORY_COUNTERS_EX mem{};
    FILETIME creation,exit,kernel,user;
    require(GetProcessTimes(GetCurrentProcess(),&creation,&exit,&kernel,&user)!=0,"Process CPU");
    require(GetProcessMemoryInfo(GetCurrentProcess(),(PROCESS_MEMORY_COUNTERS*)&mem,sizeof(mem))!=0,"Process memory");
    auto seconds=[](FILETIME t) {return ((UINT64(t.dwHighDateTime)<<32)+t.dwLowDateTime)/1.e7;};
    file << "{\"phase\":\"" << phase << "\",\"time\":" << epochMS() << ",\"processes\":[{\"pid\":" << GetCurrentProcessId()
         << ",\"cpu\":{\"cumulativeCPUUsage\":" << seconds(kernel)+seconds(user)
         << "},\"memory\":{\"workingSetSize\":" << mem.WorkingSetSize/1024
         << ",\"privateBytes\":" << mem.PrivateUsage/1024 << "}}]";
    if (adapter) {
        DXGI_QUERY_VIDEO_MEMORY_INFO local{},shared{};
        if (SUCCEEDED(adapter->QueryVideoMemoryInfo(0,DXGI_MEMORY_SEGMENT_GROUP_LOCAL,&local)) &&
            SUCCEEDED(adapter->QueryVideoMemoryInfo(0,DXGI_MEMORY_SEGMENT_GROUP_NON_LOCAL,&shared)))
            file << ",\"localBytes\":" << local.CurrentUsage << ",\"nonLocalBytes\":" << shared.CurrentUsage;
    }
    file << "}";
}
// Matched fixed animation steps, separate time series for host submission,
// timestamp interval on the GPU and wall-clock start-to-start. No Present.
void benchmark(const Options& opt,GPU& gpu,Spine& spine) {
    Animations animation(opt,spine);
    Surface surface(gpu,opt.dpr);
    vector<vector<View>> pages;
    vector<Target> outputs;
    for (int i=0;i<int(opt.models.size());++i) {
        pages.push_back(animation.loadPages(gpu,i));
        animation[i].input={true,0,opt.scale,opt.opacity,opt.action ? opt.action : -1,false};
        auto tex=gpu.texture(surface.physicalW,surface.physicalH,D3D11_BIND_RENDER_TARGET);
        Target target;
        HR(gpu.device->CreateRenderTargetView(tex.Get(),nullptr,&target));
        outputs.push_back(target);
    }
    Profile profile;
    if(opt.profile) {
        animation.instrument(profile);
        Value callback;
        js(JsCreateFunction(Profile::mark,&profile,&callback));
        spine.call(L"instrument",callback);
    }
    auto draw=[&](double dt){
        for (int i=0;i<int(pages.size());++i) animation[i].input.dt=dt;
        animation.step();
        for (int i=0;i<int(pages.size());++i) {
            animation[i].input.action=-1;
            if(opt.profile) { profile.begin(); profile.index=3; }
            surface.draw(gpu,animation.frame(i),pages[i]);
            if(opt.profile) profile.step();
            surface.compose(gpu,outputs[i].Get());
            if(opt.profile) profile.step();
        }
    };
    DXGI_ADAPTER_DESC desc{};
    HR(gpu.adapter->GetDesc(&desc));
    cout << narrow(desc.Description) << " MSAA=4 " << surface.width << "x" << surface.height << endl;
    ComPtr<IDXGIAdapter3> adapter;
    gpu.adapter.As(&adapter);
    ofstream out(opt.bench/L"native.json");
    out.exceptions(ios::failbit|ios::badbit);
    out.precision(12);
    Timer timers[16];
    for(auto& t:timers) t.init(gpu);
    vector<Frame> frames(opt.frames+opt.warmup);
    HANDLE timer=CreateWaitableTimerEx(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_ALL_ACCESS);
    if(!timer) timer=CreateWaitableTimer(nullptr,FALSE,nullptr);
    require(timer!=nullptr,"Waitable timer");
    draw(0);
    gpu.ctx->Flush();
    out << "{\"first\":" << epochMS() << ",\"metrics\":[";
    sample(out,adapter.Get());
    cout << "threads=" << animation.concurrency() << " targets=" << outputs.size() << endl;
    auto origin=Clock::now();
    double period=1000./opt.fps,deadline=0,nextSample=500;
    for(int i=0;i<int(frames.size());++i) {
        if (i==opt.warmup) {
            if (opt.profile) profile=Profile{};
            out << ",";
            sample(out,adapter.Get(),"start");
        }
        Timer& t=timers[i%size(timers)];
        if(t.index>=0) frames[t.index].gpu=t.read(gpu);
        deadline+=period;
        double wait=deadline-ms(origin);
        if (wait>0) {
            LARGE_INTEGER due;
            due.QuadPart=-max(1LL,LONGLONG(wait*10000));
            require(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)!=0,"Timer");
            WaitForSingleObject(timer,INFINITE);
        }
        auto& frame=frames[i];
        frame.start=ms(origin);
        t.start(gpu,i);
        draw(1./opt.fps);
        t.stop(gpu);
        gpu.ctx->Flush();
        frame.submit=ms(origin)-frame.start;
        if(frame.start-deadline>=period) deadline+=floor((frame.start-deadline)/period)*period;
        if(frame.start>=nextSample) {
            out << ",";
            sample(out,adapter.Get());
            nextSample+=500;
        }
    }
    out << ",";
    sample(out,adapter.Get(),"end");
    out << "],\"end\":" << epochMS() << ",\"frames\":[";
    for(auto& t:timers) if(t.index>=0) frames[t.index].gpu=t.read(gpu);
    CloseHandle(timer);
    // Outside the measured loop: reject a missing or blank output per actor.
    for (int i=0;i<int(outputs.size());++i) {
        ComPtr<ID3D11Resource> resource;
        outputs[i]->GetResource(&resource);
        Texture image;
        HR(resource.As(&image));
        auto pixels=gpu.read(image.Get());
        size_t covered=0;
        for(size_t j=3;j<pixels.size();j+=4) if(pixels[j]) ++covered;
        if(!covered) throw runtime_error("Blank output "+to_string(i));
        cout << "target=" << i << " pixels=" << covered << " shared=" << animation[i].source << endl;
    }
    if(opt.profile) {
        profile.phases[2]-=profile.skin;
        cout << "mean ms/frame: timeline world skin export draw compose " << profile.phases[0]/opt.frames
             << " " << profile.phases[1]/opt.frames << " " << profile.skin/opt.frames;
        for(int i=2;i<5;++i) cout << " " << profile.phases[i]/opt.frames;
        cout << endl;
    }
    bool first=true;
    for(auto& frame:frames) {
        if(!first) out << ",";
        first=false;
        out << "{\"start\":" << frame.start << ",\"submit\":" << frame.submit << ",\"gpu\":";
        if(frame.gpu<0) out << "null"; else out << frame.gpu;
        out << "}";
    }
    out << "]}";
}
