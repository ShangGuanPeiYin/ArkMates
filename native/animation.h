#pragma once
#include "gpu.h"
#include <semaphore>
#include <thread>
#include <memory>

// Each JSRT runtime stays on one thread. No JS objects or D3D contexts are
// shared between threads, only owned copies of the compact frame packets.
struct Input {
    bool active=false;
    double dt=0,scale=.75,opacity=1;
    int action=-1;
    bool walking=false;
    bool operator==(const Input&) const = default;
};
struct Animated {
    Input input;
    int local=0, track=0, source=-1;
    string description;
    vector<string> images;
    vector<float> packet;
};
class Animations {
    struct Lane {
        vector<int> ids;
        binary_semaphore go{0},done{0};
        bool stop=false;
        exception_ptr fault;
        thread worker;
        ~Lane() {
            if(worker.joinable()) {
                stop=true;
                go.release();
                worker.join();
            }
        }
    };
    const Options& opt;
    Spine& mainRuntime;
    Profile* profile=nullptr;
    vector<Animated> actors;
    vector<unique_ptr<Lane>> lanes;
    void initialize(Spine& runtime,Lane& lane) {
        int local=0;
        for (int id:lane.ids) {
            auto& actor=actors[id];
            actor.local=local++;
            int n;
            try { n=runtime.load(opt.models[id],opt.bridgePma); }
            catch(const exception& e) {
                if(!opt.bridgeParent) throw;
                throw runtime_error("Actor["+to_string(id)+"] "+e.what());
            }
            if(opt.bridgeParent) actor.description=jsText(runtime.call(L"describe",number(actor.local)));
            for(int j=0;j<n;j++)
                actor.images.push_back(jsText(runtime.call(L"page",number(actor.local),number(j))));
        }
        // Reclaim parse scratch once, before the first frame on each lane.
        if(opt.bridgeParent) js(JsCollectGarbage(runtime.runtime));
    }
    void evaluate(Spine& runtime,Lane& lane) {
        for(int id:lane.ids) {
            auto& actor=actors[id];
            auto& input=actor.input;
            if(!input.active) continue;
            if(profile) profile->begin();
            if(input.action>=0)
                runtime.call(L"action",number(actor.local),number(input.action),number(input.walking ? 1:0));
            if(actor.source>=0) {
                // Preserve independent timeline/constraint state for later
                // clicks, scale changes, display changes and hidden pets.
                runtime.call(L"advance",number(actor.local),number(input.dt));
            } else {
                auto [p,n]=runtime.frame(actor.local,input.dt,input.scale,input.opacity);
                if(n==0 || !(p[0]>=1 && p[0]<=n)) throw runtime_error("Invalid animation packet");
                actor.packet.assign(p,p+unsigned(p[0]));
            }
            if(profile) profile->step();
            js(JsNumberToInt(runtime.call(L"track",number(actor.local)),&actor.track));
        }
    }
    void run(Lane& lane) {
        try {
            Spine runtime;
            initialize(runtime,lane);
            lane.done.release();
            for (;;) {
                lane.go.acquire();
                if(lane.stop) break;
                evaluate(runtime,lane);
                lane.done.release();
            }
        } catch(...) {
            lane.fault=current_exception();
            lane.done.release();
        }
    }
    void waitWorkers() {
        for(size_t i=1;i<lanes.size();++i) lanes[i]->done.acquire();
        for(auto& lane:lanes) if(lane->fault) rethrow_exception(lane->fault);
    }
public:
    Animations(const Options& options,Spine& runtime):opt(options),mainRuntime(runtime),actors(opt.models.size()) {
        int count=int(actors.size());
        int available=max(1,int(thread::hardware_concurrency()));
        int workers=opt.profile ? 1 : opt.threads ? opt.threads : min(opt.bridgeParent ? (count<=4 ? 2 : 3) : 4,available);
        workers=clamp(workers,1,count);
        for(int i=0;i<workers;++i) lanes.emplace_back(make_unique<Lane>());
        // Use skeleton size as a cheap estimate of the number of timelines.
        // Spread the largest models first to avoid one worker owning them all.
        vector<pair<uintmax_t,int>> sizes;
        for(int i=0;i<count;++i) {
            try { sizes.emplace_back(fs::file_size(Spine::skeletonPath(opt.models[i])),i); }
            catch(const exception& e) {
                if(!opt.bridgeParent) throw;
                throw runtime_error("Actor["+to_string(i)+"] "+e.what());
            }
            for(int j=0;j<i;++j) if(opt.models[j]==opt.models[i]) {
                actors[i].source=j;
                break;
            }
        }
        sort(sizes.rbegin(),sizes.rend());
        vector<double> costs(workers);
        for(auto [bytes,id]:sizes) {
            auto it=min_element(costs.begin(),costs.end());
            lanes[it-costs.begin()]->ids.push_back(id);
            *it+=sqrt(double(bytes));
        }
        for(size_t i=1;i<lanes.size();++i) {
            auto ptr=lanes[i].get();
            ptr->worker=thread([this,ptr]{run(*ptr);});
        }
        initialize(mainRuntime,*lanes.front());
        waitWorkers();
    }
    ~Animations() { lanes.clear(); }
    void instrument(Profile& p) {
        if(lanes.size()!=1) throw runtime_error("Profiling requires one thread");
        profile=&p;
    }
    size_t concurrency() const { return lanes.size(); }
    vector<View> loadPages(GPU& gpu,int id) const {
        vector<View> pages;
        for(auto& name:actors[id].images) pages.push_back(gpu.loadPage(opt.models[id].parent_path(),name));
        return pages;
    }
    Animated& operator[](int id) {return actors[id];}
    void step() {
        // A divergence permanently ends sharing. Equal current poses alone
        // are insufficient evidence of equal future animation state.
        for(auto& actor:actors) if(actor.source>=0 && actor.input!=actors[actor.source].input)
            actor.source=-1;
        for(size_t i=1;i<lanes.size();++i) lanes[i]->go.release();
        try { evaluate(mainRuntime,*lanes.front()); }
        catch(...) { waitWorkers(); throw; }
        waitWorkers();
    }
    pair<float*,unsigned> frame(int id) {
        auto& actor=actors[id];
        auto& packet=actor.source>=0 ? actors[actor.source].packet : actor.packet;
        return {packet.data(),unsigned(packet.size())};
    }
};
