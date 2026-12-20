#pragma once
#include "common.h"
#include <span>

// Single full-weight Spine 3.8 bone timelines. Keep local state and all
// interpolated results in doubles, including the original order of rounding.
// The JS caller owns the arrays. No pointers survive the synchronous call.
namespace tracks {
constexpr size_t fields=15; // 7 setup, 7 live local values, active flag
constexpr size_t curveSize=19;
double interpolate(const float* samples,double x) {
    x=clamp(x,0.,1.);
    if(samples[0]==0) return x;
    if(samples[0]==1) return 0;
    double px=0,py=0;
    for(int i=1;i<curveSize;i+=2) {
        double nx=samples[i],ny=samples[i+1];
        if(nx>=x) return py+(ny-py)*(x-px)/(nx-px);
        px=nx; py=ny;
    }
    return py+(1-py)*(x-px)/(1-px);
}
double wrap(double angle) {
    // Match JS ToInt32 without invoking undefined integer conversions.
    double turns=16384.499999999996-angle/360;
    if(!(turns>=-2147483648. && turns<2147483648.)) {
        turns=isfinite(turns)?fmod(trunc(turns),4294967296.):0.;
        if(turns>=2147483648.) turns-=4294967296.;
        if(turns< -2147483648.) turns+=4294967296.;
    }
    return angle-(16384.-int(turns))*360.;
}
bool evaluate(span<const float> data,span<double> bones,double time) {
    if(bones.size()%fields) return false;
    while(!data.empty()) {
        if(data.size()<3 || !(data[0]>=0 && data[0]<bones.size()/fields &&
            data[1]>=0 && data[1]<=3 && data[2]>=1 && data[2]<=data.size())) return false;
        size_t id=size_t(data[0]),kind=size_t(data[1]),n=size_t(data[2]);
        size_t stride=kind?3:2, size=3+n*stride+(n-1)*curveSize;
        if(size>data.size() || id>=bones.size()/fields) return false;
        const float* keys=data.data()+3;
        data=data.subspan(size);
        auto setup=bones.data()+id*fields;
        if(!setup[14]) continue;
        auto live=setup+7;
        const bool before=time<keys[0];
        double x=0,y=0;
        if(!before) {
            size_t lo=0,hi=n;
            while(lo+1<hi) {
                size_t mid=(lo+hi)/2;
                if(keys[mid*stride]<=time) lo=mid; else hi=mid;
            }
            const float* k=keys+stride*lo;
            x=k[1];
            if(kind) y=k[2];
            if(hi<n) {
                double end=k[stride];
                auto curve=keys+n*stride+curveSize*lo;
                double t=interpolate(curve,1-(time-end)/(k[0]-end));
                double dx=k[stride+1]-x;
                x+=(kind?dx:wrap(dx))*t;
                if(kind) y+=(k[stride+2]-y)*t;
            }
        }
        if(!kind) live[0]+=wrap(x+(setup[0]-live[0]));
        else {
            size_t j=kind*2-1;
            if(kind==2 && !before) {
                live[j]=setup[j]*x;
                live[j+1]=setup[j+1]*y;
            } else {
                live[j]+=setup[j]+x-live[j];
                live[j+1]+=setup[j+1]+y-live[j+1];
            }
        }
    }
    return true;
}
template<class T>
span<T> arrayView(JsValueRef ref,JsTypedArrayType expected) {
    JsTypedArrayType type;
    BYTE* data;
    unsigned bytes;
    if(JsGetTypedArrayStorage(ref,&data,&bytes,&type,nullptr)!=JsNoError ||
        type!=expected || bytes%sizeof(T)) return {};
    return {reinterpret_cast<T*>(data),bytes/sizeof(T)};
}
JsValueRef CALLBACK apply(JsValueRef,bool,JsValueRef* argv,unsigned short argc,void*) {
    JsValueRef result;
    double time;
    bool ok=false;
    if(argc==4 && JsNumberToDouble(argv[3],&time)==JsNoError && isfinite(time)) {
        auto data=arrayView<float>(argv[1],JsArrayTypeFloat32);
        auto bones=arrayView<double>(argv[2],JsArrayTypeFloat64);
        ok=!data.empty() && !bones.empty() && evaluate(data,bones,time);
    }
    JsBoolToBoolean(ok,&result);
    return result;
}
}
