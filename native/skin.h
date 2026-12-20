#pragma once
#include "timelines.h"

namespace skin {
// VertexAttachment weighted layout. The JS runtime retains its parsed
// weights, the influence stream is converted once and reused across frames.
// Read the matrices after Spine has applied all constraints.
bool vertices(span<const double> matrices,span<const unsigned> bones,span<const float> weights,
              span<const double> deform,span<float> xy) {
    if(matrices.size()%6 || xy.empty() || xy.size()%2 || weights.size()%3 ||
       (!deform.empty() && deform.size()!=weights.size()/3*2)) return false;
    size_t index=0,w=0,d=0;
    for(size_t i=0;i<xy.size();i+=2) {
        if(index>=bones.size()) return false;
        size_t n=bones[index++];
        if(n>bones.size()-index || n>(weights.size()-w)/3) return false;
        double x=0,y=0;
        for(size_t j=0;j<n;++j,w+=3,d+=2) {
            size_t id=bones[index++];
            if(id>=matrices.size()/6) return false;
            const double* m=matrices.data()+id*6;
            double vx=weights[w],vy=weights[w+1],weight=weights[w+2];
            if(!deform.empty()) { vx+=deform[d]; vy+=deform[d+1]; }
            x+=(vx*m[0]+vy*m[2]+m[4])*weight;
            y+=(vx*m[1]+vy*m[3]+m[5])*weight;
        }
        xy[i]=float(x); xy[i+1]=float(y);
    }
    return index==bones.size() && w==weights.size();
}
// Layout and bind-pose weights do not change between deformations. Move
// all weighted XY outputs in one checked call, leaving UVs and indices intact.
bool batch(span<const double> matrices,span<const unsigned> layout,span<const float> weights,
           span<const double> deform,span<float> packet) {
    if(layout.empty() || packet.empty()) return false;
    while(!layout.empty()) {
        if(layout.size()<5) return false;
        size_t off=layout[0],xy=layout[1],b=layout[2],w=layout[3],d=layout[4];
        layout=layout.subspan(5);
        if(off>packet.size() || xy>packet.size()-off || b>layout.size() ||
            w>weights.size() || d>deform.size()) return false;
        if(!vertices(matrices,layout.first(b),weights.first(w),deform.first(d),
                     packet.subspan(off,xy))) return false;
        layout=layout.subspan(b);
        weights=weights.subspan(w);
        deform=deform.subspan(d);
    }
    return weights.empty() && deform.empty();
}
JsValueRef CALLBACK applyBatch(JsValueRef,bool,JsValueRef* argv,unsigned short argc,void*) {
    using tracks::arrayView;
    JsValueRef result;
    bool ok=argc==6 && batch(arrayView<double>(argv[1],JsArrayTypeFloat64),
        arrayView<unsigned>(argv[2],JsArrayTypeUint32),arrayView<float>(argv[3],JsArrayTypeFloat32),
        arrayView<double>(argv[4],JsArrayTypeFloat64),arrayView<float>(argv[5],JsArrayTypeFloat32));
    JsBoolToBoolean(ok,&result);
    return result;
}
JsValueRef CALLBACK apply(JsValueRef,bool,JsValueRef* argv,unsigned short argc,void*) {
    using tracks::arrayView;
    JsValueRef result;
    bool ok=false;
    if(argc==6) {
        auto matrices=arrayView<double>(argv[1],JsArrayTypeFloat64);
        auto bones=arrayView<unsigned>(argv[2],JsArrayTypeUint32);
        auto weights=arrayView<float>(argv[3],JsArrayTypeFloat32);
        auto deform=arrayView<double>(argv[4],JsArrayTypeFloat64);
        auto xy=arrayView<float>(argv[5],JsArrayTypeFloat32);
        ok=vertices(matrices,bones,weights,deform,xy);
    }
    JsBoolToBoolean(ok,&result);
    return result;
}
}
