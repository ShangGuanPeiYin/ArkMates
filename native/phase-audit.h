#pragma once
// Opt-in bridge diagnostics, confined to a hidden benchmark. A new GPU query
// is skipped rather than blocking if the previous one is still in flight.
struct PhaseAudit {
    struct Row {
        UINT64 cycle[7]{};
        UINT64 pixels=0, bounds=0;
        unsigned clipped=0;
        bool valid=true;
        double gpu=-1;
    };
    bool enabled=false,querying=false,issued=false,available=false;
    vector<Row> samples;
    vector<pair<HANDLE,double>> threads;
    Timer query;
    double startProcess=0;
    static double cpu(HANDLE handle) {
        FILETIME a,b,k,u;
        bool ok=handle ? GetThreadTimes(handle,&a,&b,&k,&u)!=0 :
                         GetProcessTimes(GetCurrentProcess(),&a,&b,&k,&u)!=0;
        if(!ok) return -1;
        auto ticks=[](FILETIME ft){return (UINT64(ft.dwHighDateTime)<<32)+ft.dwLowDateTime;};
        return (ticks(k)+ticks(u))/10000.;
    }
    void begin(Desktop& desk) {
        wchar_t flag[2]{};
        if(GetEnvironmentVariableW(L"ARK_TEST_PHASES",flag,2)!=1 || flag[0]!=L'1') return;
        enabled=true;
        samples.clear();
        samples.reserve(2400);
        threads.clear();
        startProcess=cpu(nullptr);
        for(auto h:desk.animation.threadHandles()) threads.emplace_back(h,cpu(h));
        if(!available) {
            try {query.init(desk.gpu);available=true;} catch(...) {available=false;}
        }
    }
    void tick(unsigned index) {
        if(!enabled || samples.empty()) return;
        auto& row=samples.back();
        if(row.cycle[index] || !QueryThreadCycleTime(GetCurrentThread(),&row.cycle[index]) ||
           (index && row.cycle[index]<row.cycle[index-1])) row.valid=false;
    }
    void start() {
        if(enabled) {
            if(samples.size()>=100000) {enabled=false;return;}
            samples.emplace_back();
            tick(0);
        }
    }
    void size(const Surface& surface,const Pose& pose) {
        if(!enabled || samples.empty()) return;
        auto& r=samples.back();
        r.pixels+=UINT64(surface.right-surface.left)*(surface.bottom-surface.top);
        auto span=[&](double a,double b,double limit) {
            return max(0.,min(limit,b)-max(0.,a))*surface.res;
        };
        r.bounds+=UINT64(span(pose.left,pose.right,360)*span(pose.top,pose.bottom,420));
        if(pose.clipped) ++r.clipped;
    }
    void resolve(GPU& gpu) {
        if(!issued) return;
        D3D11_QUERY_DATA_TIMESTAMP_DISJOINT info{};
        UINT64 a=0,b=0;
        auto fetch=[&](Query& q,auto& out) {
            return gpu.ctx->GetData(q.Get(),&out,sizeof(out),D3D11_ASYNC_GETDATA_DONOTFLUSH);
        };
        if(fetch(query.frequency,info)!=S_OK || fetch(query.begin,a)!=S_OK || fetch(query.end,b)!=S_OK) return;
        if(!info.Disjoint && info.Frequency && b>=a && query.index>=0 && size_t(query.index)<samples.size())
            samples[query.index].gpu=(b-a)*1000./info.Frequency;
        issued=false;
    }
    void beginGPU(GPU& gpu) {
        if(!enabled || !available || samples.empty() || samples.size()%16!=1) return;
        resolve(gpu);
        if(issued) return;
        query.start(gpu,int(samples.size()-1));
        querying=true;
    }
    void endGPU(GPU& gpu) {
        if(querying) {query.stop(gpu); querying=false; issued=true;}
    }
    void finish(GPU& gpu) {
        if(!enabled) return;
        enabled=false;
        resolve(gpu);
        if(issued) query.index=-1;
        const double total=cpu(nullptr);
        cout<<"phases {\"cpuMS\":"<<(startProcess<0 || total<startProcess ? -1 : total-startProcess)<<",\"threads\":[";
        for(size_t i=0;i<threads.size();++i) {
            if(i) cout<<',';
            auto [h,baseline]=threads[i];
            double value=cpu(h);
            cout<<(value<baseline || baseline<0 ? -1 : value-baseline);
        }
        cout<<"],\"frames\":[";
        for(size_t i=0;i<samples.size();++i) {
            if(i) cout<<',';
            auto& s=samples[i];
            cout<<"["<<s.pixels<<","<<s.bounds<<","<<s.clipped<<","<<s.gpu;
            for(int j=1;j<=6;++j) cout<<","<<(s.valid ? double(s.cycle[j]-s.cycle[j-1]) : -1.);
            cout<<"]";
        }
        cout<<"]}"<<endl;
    }
};
inline PhaseAudit audit;
