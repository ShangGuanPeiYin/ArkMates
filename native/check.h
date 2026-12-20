#pragma once
#include <bit>
// Exercise the CPU path used before D3D upload. Verify mode loads a second
// independent Spine instance and compares the *whole* packet at every step.
struct Comparison {
    uint64_t fast=14695981039346656037ULL,reference=fast,values=0,different=0;
    double maximum=0;
    int first=-1,offset=-1;
    vector<float> copy;
    static void digest(uint64_t& hash,const float* data,size_t n) {
        auto bytes=reinterpret_cast<const unsigned char*>(data);
        for(size_t i=0;i<n*sizeof(float);++i)
            hash=(hash^bytes[i])*1099511628211ULL;
    }
    void compare(Spine& spine,int index,pair<float*,unsigned> frame,double dt,double scale,double opacity) {
        auto [p,n]=frame;
        require(n && p[0]>=1 && p[0]<=n && p[0]==unsigned(p[0]),"Invalid fast packet");
        // The module reuses one output buffer across calls.
        copy.assign(p,p+unsigned(p[0]));
        auto [r,len]=spine.frame(1,dt,scale,opacity,true);
        if(!len || r[0]!=copy.size() || len<copy.size())
            throw runtime_error("Different packet sizes at frame "+to_string(index));
        digest(fast,copy.data(),copy.size());
        digest(reference,r,copy.size());
        values+=copy.size();
        for(size_t i=0;i<copy.size();++i) {
            require(isfinite(r[i]) && isfinite(copy[i]),"Non-finite packet");
            if(bit_cast<unsigned>(copy[i])==bit_cast<unsigned>(r[i])) continue;
            if(first<0) { first=index; offset=int(i); }
            ++different;
            maximum=max(maximum,abs(double(copy[i])-r[i]));
        }
        auto track=[&](int id) {
            int kind;
            js(JsNumberToInt(spine.call(L"track",number(id)),&kind));
            return kind;
        };
        require(track(0)==track(1),"Animation track mismatch");
    }
};
int verifyPoses(const Options& opt) {
    Spine spine;
    size_t errors=0,empty=0;
    vector<float> vertices;
    cout << "atlas\tresult\tpages\tframes\tvertices\tmasks\temptyMask\tdetail";
    if(opt.verify) cout << "\tfloats\tfastFNV64\treferenceFNV64\tdifferent\tmaxAbs\tfirstFrame\tfirstOffset";
    cout << "\n";
    for (size_t index=0; index<opt.models.size(); ++index) {
        auto& atlas=opt.models[index];
        int pages=0,frames=0,masks=0,missing=0;
        size_t count=0;
        Comparison stats;
        string fault;
        try {
            pages=spine.load(atlas);
            require(pages>0,"No texture pages");
            if(opt.verify) require(spine.load(atlas)==pages,"Different page count");
            auto act=[&](int action) {
                for(int id=0;id<=(opt.verify?1:0);++id)
                    spine.call(L"action",number(id),number(action));
            };
            auto draw=[&](double dt,double scale) {
                auto frame=spine.frame(0,dt,scale,opt.opacity);
                Pose pose;
                pose.parse(frame,pages,vertices);
                require(all_of(vertices.begin(),vertices.end(),[](float value){return isfinite(value);}),
                    "Non-finite vertex data");
                bool visible=false;
                for (auto run:pose.runs) {
                    if(run.mode==4) masks++;
                    if(run.mode>=4) continue;
                    count+=run.count;
                    visible|=run.count>0;
                }
                if (!visible || pose.right<=pose.left || pose.bottom<=pose.top)
                    missing|=1<<min(frames,30);
                if(opt.verify) stats.compare(spine,frames,frame,dt,scale,opt.opacity);
                frames++;
            };
            for (int action:{0,2,1}) {
                if(action) act(action);
                for (double dt:{0.,.125,.25}) draw(dt,opt.scale);
            }
            if(opt.stress) {
                for(int action:{0,2,1}) {
                    act(action);
                    double duration;
                    js(JsNumberToDouble(spine.call(L"duration",number(0)),&duration));
                    require(isfinite(duration) && duration>=0,"Invalid duration");
                    const double epsilon=min(1.e-6,duration*.5);
                    for(double dt:{0.,0.,0.,duration-epsilon,epsilon,0.,epsilon,1./165.,0.})
                        draw(dt,-opt.scale);
                    for(int i=0;i<180;++i) {
                        if(action==1 && (i==50 || i==51)) act(1);
                        draw(i%7==0 ? 1./60. : 1./165.,i%4==0 ? -opt.scale:opt.scale);
                    }
                }
            }
            require(!stats.different,"Packet bits differ");
            if (missing) empty++;
        } catch(const exception& e) {
            fault=e.what();
            for(auto& c:fault) if(c=='\n'||c=='\r'||c=='\t') c=' ';
            errors++;
        }
        cout << narrow(atlas) << "\t" << (!fault.empty() ? "ERROR" : missing ? "EMPTY" : "OK")
             << "\t" << pages << "\t" << frames << "\t" << count << "\t" << masks
             << "\t" << missing << "\t" << fault;
        if(opt.verify) cout << "\t" << stats.values << "\t" << hex << stats.fast << "\t" << stats.reference
                            << dec << "\t" << stats.different << "\t" << stats.maximum << "\t" << stats.first << "\t" << stats.offset;
        cout << endl;
        spine.call(L"release");
        if(index%64==63) js(JsCollectGarbage(spine.runtime));
    }
    cerr << "models=" << opt.models.size() << " errors=" << errors << " empty=" << empty << endl;
    return errors ? 1 : empty ? 2 : 0;
}
