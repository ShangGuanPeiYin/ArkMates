#pragma once
// Exercise exactly the CPU path used before the D3D upload, without a GPU,
// window, animation timer or texture decode. Empty frames are data, not passes.
int verifyPoses(const Options& opt) {
    Spine spine;
    size_t errors=0,empty=0;
    vector<float> vertices;
    cout << "atlas\tresult\tpages\tframes\tvertices\tmasks\temptyMask\tdetail\n";
    for (size_t index=0; index<opt.models.size(); ++index) {
        auto& atlas=opt.models[index];
        int pages=0,frames=0,masks=0,missing=0;
        size_t count=0;
        string fault;
        try {
            pages=spine.load(atlas);
            require(pages>0,"No texture pages");
            for (int action:{0,2,1}) {
                if(action) spine.call(L"action",number(0),number(action));
                for (double dt:{0.,.125,.25}) {
                    auto frame=spine.frame(0,dt,opt.scale,opt.opacity);
                    Pose pose;
                    pose.parse(frame,pages,vertices);
                    require(all_of(vertices.begin(),vertices.end(),[](float value){return isfinite(value);}),
                        "Non-finite vertex data");
                    bool visible=false;
                    for (auto draw:pose.runs) {
                        if(draw.mode==4) masks++;
                        if(draw.mode>=4) continue;
                        count+=draw.count;
                        visible|=draw.count>0;
                    }
                    if (!visible || pose.right<=pose.left || pose.bottom<=pose.top) missing|=1<<frames;
                    frames++;
                }
            }
            if (missing) empty++;
        } catch(const exception& e) {
            fault=e.what();
            for(auto& c:fault) if(c=='\n'||c=='\r'||c=='\t') c=' ';
            errors++;
        }
        cout << narrow(atlas) << "\t" << (!fault.empty() ? "ERROR" : missing ? "EMPTY" : "OK")
             << "\t" << pages << "\t" << frames << "\t" << count << "\t" << masks
             << "\t" << missing << "\t" << fault << endl;
        spine.call(L"release");
        if(index%64==63) js(JsCollectGarbage(spine.runtime));
    }
    cerr << "models=" << opt.models.size() << " errors=" << errors << " empty=" << empty << endl;
    return errors ? 1 : empty ? 2 : 0;
}
