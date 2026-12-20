#pragma once
#include "gpu.h"
#include <semaphore>
#include <functional>
#include <atomic>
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
    fs::path atlas;
    int local=0, track=0, source=-1;
    string description;
    vector<string> images;
    vector<GPU::Decoded> prepared;
    vector<float> packet;
};
class Animations {
    struct Lane {
        vector<int> ids;
        binary_semaphore go{0},done{0};
        bool stop=false,priming=false;
        atomic_bool finished=false;
        Clock::time_point emptySince{};
        exception_ptr fault,operationFault;
        function<void(Spine&)> operation;
        thread worker;
        void requestStop() {
            if(!stop && worker.joinable()) {
                stop=true;
                go.release();
            }
        }
        ~Lane() {
            if(priming) done.acquire();
            requestStop();
            if(worker.joinable()) worker.join();
        }
    };
    const Options& opt;
    Spine& mainRuntime;
    Profile* profile=nullptr;
    vector<Animated> actors;
    vector<unique_ptr<Lane>> lanes,retiring;
    void retire(unique_ptr<Lane> lane) {
        if(!lane->priming) lane->requestStop();
        retiring.push_back(std::move(lane));
    }
    void initialize(Spine& runtime,Lane& lane) {
        int local=0;
        for (int id:lane.ids) {
            auto& actor=actors[id];
            actor.local=local++;
            actor.atlas=opt.models[id];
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
    void run(Lane& lane,bool firstLoad=false) {
        try {
            Spine runtime;
            if(firstLoad) lane.operation(runtime);
            else initialize(runtime,lane);
            lane.done.release();
            for (;;) {
                lane.go.acquire();
                if(lane.stop) break;
                if(lane.operation) {
                    try { lane.operation(runtime); }
                    catch(...) {lane.operationFault=current_exception();}
                } else evaluate(runtime,lane);
                lane.done.release();
            }
        } catch(...) {
            lane.fault=current_exception();
            lane.done.release();
        }
        lane.finished.store(true);
    }
    // Deployment commands run between complete frames. A runtime is only
    // accessed by its owner, and a bad replacement cannot kill that worker.
    void invoke(Lane& lane,function<void(Spine&)> work) {
        if(&lane==lanes[0].get()) {work(mainRuntime); return;}
        lane.operation=move(work);
        lane.operationFault=nullptr;
        lane.go.release();
        lane.done.acquire();
        lane.operation=nullptr;
        if(lane.fault) rethrow_exception(lane.fault);
        if(lane.operationFault) rethrow_exception(lane.operationFault);
    }
    void waitWorkers() {
        for(size_t i=1;i<lanes.size();++i) if(!lanes[i]->ids.empty() && !lanes[i]->priming) lanes[i]->done.acquire();
        for(auto& lane:lanes) if(!lane->priming && lane->fault) rethrow_exception(lane->fault);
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
    ~Animations() {
        if(loading && loading->worker.joinable()) loading->done.acquire();
        loading.reset();
        lanes.clear();
    }
    void instrument(Profile& p) {
        if(lanes.size()!=1) throw runtime_error("Profiling requires one thread");
        profile=&p;
    }
    size_t concurrency() const { return lanes.size(); }
    bool firstFrame(int id,int& requested,double scale,double opacity) {
        for(auto& lane:lanes) {
            if(lane->ids.size()!=1 || lane->ids[0]!=id || !lane->worker.joinable()) continue;
            if(lane->priming) {
                if(!lane->done.try_acquire()) return false;
                lane->priming=false;
                lane->operation=nullptr;
                if(lane->operationFault) rethrow_exception(lane->operationFault);
                return true;
            }
            if(requested<0) return true;
            auto local=actors[id].local;
            lane->operation=[=](Spine& r) {
                r.call(L"action",number(local),number(requested),number(0));
                r.frame(local,0,scale,opacity);
            };
            lane->priming=true;
            requested=-1;
            lane->go.release();
            return false;
        }
        return true;
    }
    void removeActor(int id) {
        if(id>=int(actors.size())) return;
        for(auto& lane:lanes) {
            auto found=find(lane->ids.begin(),lane->ids.end(),id);
            if(found==lane->ids.end()) continue;
            if(lane->priming) {
                auto index=&lane-lanes.data();
                retire(std::move(lane));
                lanes.erase(lanes.begin()+index);
                actors[id]=Animated{};
                return;
            }
            invoke(*lane,[&](Spine& runtime){ runtime.call(L"removeActor",number(actors[id].local)); });
            lane->ids.erase(found);
            if(lane->ids.empty()) lane->emptySince=Clock::now();
            for(auto& a:actors) if(a.source==id) a.source=-1;
            actors[id]=Animated{};
            return;
        }
    }
    // Load one candidate at a time. A vacant worker is removed from the
    // frame barrier until initialization finishes. Its owner never changes.
    void reclaim(Clock::time_point now) {
        // Let a rapid series reuse one spare. Tear down idle JSRT heaps on
        // their own threads, never joining an active collector in a frame.
        erase_if(retiring,[](auto& lane){
            if(lane->priming && lane->done.try_acquire()) {
                lane->priming=false;
                lane->requestStop();
            }
            return !lane->priming && lane->finished.load();
        });
        bool spare=false;
        for(size_t i=lanes.size();i-->1;) {
            auto& lane=lanes[i];
            if(!lane->ids.empty()) continue;
            if(spare || now-lane->emptySince>=chrono::seconds(2)) {
                retire(std::move(lane));
                lanes.erase(lanes.begin()+i);
            } else spare=true;
        }
    }
    shared_ptr<Animated> candidate;
    unique_ptr<Lane> loading;
    void beginAsync(const fs::path& path,int pma) {
        auto idle=find_if(lanes.begin()+1,lanes.end(),[](auto& lane){return lane->ids.empty();});
        // One serialized loader and at most one outstanding slot per actor.
        // Never make a live animation worker decode a new atlas inline.
        if(loading || (idle==lanes.end() && lanes.size()>=14)) throw runtime_error("Native loader busy");
        candidate=make_shared<Animated>();
        candidate->atlas=path;
        if(idle==lanes.end()) loading=make_unique<Lane>();
        else {
            loading=std::move(*idle);
            lanes.erase(idle);
        }
        auto& lane=*loading;
        lane.operationFault=nullptr;
        lane.operation=[next=candidate,pma,this](Spine& runtime){
            HR(CoInitializeEx(nullptr,COINIT_MULTITHREADED));
            struct Apartment { ~Apartment(){CoUninitialize();} } apartment;
            ComPtr<IWICImagingFactory> factory;
            HR(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory)));
            int n=runtime.load(next->atlas,pma,0);
            next->description=jsText(runtime.call(L"describe",number(0)));
            runtime.call(L"action",number(0),number(opt.action),number(0));
            auto [p,length]=runtime.frame(0,0,opt.scale,opt.opacity);
            if(!length || !(p[0]>=1 && p[0]<=length)) throw runtime_error("Invalid initial packet");
            next->packet.assign(p,p+unsigned(p[0]));
            runtime.call(L"warmMovement",number(0));
            for(int i=0;i<n;i++) {
                auto name=jsText(runtime.call(L"page",number(0),number(i)));
                next->images.push_back(name);
                auto file=GPU::pagePath(next->atlas.parent_path(),name);
                next->prepared.push_back(GPU::decode(factory.Get(),file,name[0]=='1'));
            }
        };
        if(lane.worker.joinable()) lane.go.release();
        else lane.worker=thread([this,ptr=&lane]{run(*ptr,true);});
    }
    bool finishAsync(int id,bool cancelled) {
        if(!loading || !loading->done.try_acquire()) return false;
        auto lane=std::move(loading);
        lane->operation=nullptr;
        auto next=std::move(candidate);
        if(cancelled || lane->fault || lane->operationFault) {
            auto error=lane->fault ? lane->fault : lane->operationFault;
            retire(std::move(lane));
            if(!cancelled) rethrow_exception(error);
            return true;
        }
        if(actors.size()<13) actors.resize(13);
        actors[id]=std::move(*next);
        lane->ids.push_back(id);
        lanes.push_back(std::move(lane));
        return true;
    }
    vector<View> loadPages(GPU& gpu,int id) {
        vector<View> pages;
        auto& actor=actors[id];
        for(size_t i=0;i<actor.images.size();++i)
            pages.push_back(gpu.loadPage(actor.atlas.parent_path(),actor.images[i],
                actor.prepared.empty() ? nullptr : &actor.prepared.at(i)));
        actor.prepared.clear();
        return pages;
    }
    Animated& operator[](int id) {return actors[id];}
    vector<HANDLE> threadHandles() {
        vector<HANDLE> handles{GetCurrentThread()};
        for(size_t i=1;i<lanes.size();++i) if(lanes[i]->worker.joinable())
            handles.push_back(lanes[i]->worker.native_handle());
        return handles;
    }
    void step() {
        // A divergence permanently ends sharing. Equal current poses alone
        // are insufficient evidence of equal future animation state.
        for(auto& actor:actors) if(actor.source>=0 && actor.input!=actors[actor.source].input)
            actor.source=-1;
        for(size_t i=1;i<lanes.size();++i) if(!lanes[i]->ids.empty() && !lanes[i]->priming) lanes[i]->go.release();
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
