#pragma once
#include "common.h"
#include "timelines.h"
#include "skin.h"
using Value = JsValueRef;
string jsText(Value v) {
    const wchar_t* p;
    size_t n;
    if (JsConvertValueToString(v, &v) || JsStringToPointer(v, &p, &n)) return "JS error";
    return narrow(wstring(p, n));
}
void js(JsErrorCode error) {
    if (!error) return;
    Value e, stack;
    JsPropertyIdRef id;
    if (JsGetAndClearException(&e)) throw runtime_error("JSRT " + to_string(error));
    if (JsGetPropertyIdFromName(L"stack", &id) || JsGetProperty(e, id, &stack))
        throw runtime_error(jsText(e));
    throw runtime_error(jsText(e) + "\n" + jsText(stack));
}
Value number(double n) {
    Value v;
    js(JsDoubleToNumber(n, &v));
    return v;
}
Value str(const string& s) {
    Value v;
    auto w = wide(s);
    js(JsPointerToString(w.data(), w.size(), &v));
    return v;
}
struct Profile {
    Clock::time_point last;
    Clock::time_point skinStart;
    double phases[5]{},skin=0;
    bool inSkin=false;
    int index=0;
    void begin() { index=0; last=Clock::now(); }
    void step() {
        auto now=Clock::now();
        if(index<5) phases[index++]+=chrono::duration<double,milli>(now-last).count();
        last=now;
    }
    static Value CALLBACK mark(Value, bool, Value*, unsigned short argc, void* context) {
        auto& p=*static_cast<Profile*>(context);
        if(argc==1) p.step();
        else {
            if(p.inSkin) p.skin+=ms(p.skinStart);
            else p.skinStart=Clock::now();
            p.inSkin=!p.inSkin;
        }
        Value result;
        JsGetUndefinedValue(&result);
        return result;
    }
};
struct Spine {
    JsRuntimeHandle runtime;
    Value api;
    vector<BYTE> compiled;
    Spine() {
        JsContextRef ctx;
        js(JsCreateRuntime(JsRuntimeAttributeNone, nullptr, &runtime));
        js(JsCreateContext(runtime, &ctx));
        js(JsSetCurrentContext(ctx));
        Resource code(100);
        static const auto source = wide(string((char*)code.data, code.size)) + L"\npose;";
        static const auto bytecode=[] {
            unsigned long bytes=0;
            js(JsSerializeScript(source.c_str(),nullptr,&bytes));
            vector<BYTE> data(bytes);
            js(JsSerializeScript(source.c_str(),data.data(),&bytes));
            return data;
        }();
        compiled=bytecode;
        js(JsRunSerializedScript(source.c_str(),compiled.data(),1,L"pose.js",&api));
        js(JsAddRef(api, nullptr));
        Value evaluate;
        js(JsCreateFunction(tracks::apply,nullptr,&evaluate));
        call(L"bindTracks",evaluate);
        js(JsCreateFunction(skin::apply,nullptr,&evaluate));
        call(L"bindSkin",evaluate);
        js(JsCreateFunction(skin::applyBatch,nullptr,&evaluate));
        call(L"bindBatch",evaluate);
    }
    ~Spine() {
        JsSetCurrentContext(nullptr);
        JsDisposeRuntime(runtime);
    }
    template<typename... Args> Value call(const wchar_t* name, Args... args) {
        JsPropertyIdRef id;
        Value fn, result, argv[] = {api, args...};
        js(JsGetPropertyIdFromName(name, &id));
        js(JsGetProperty(api, id, &fn));
        js(JsCallFunction(fn, argv, static_cast<unsigned short>(size(argv)), &result));
        return result;
    }
    fs::path metadata;
    int defaultPma=0;
    static fs::path skeletonPath(fs::path atlas) {
        atlas.replace_extension();
        for (auto ext : {L".skel", L".json", L""}) {
            auto path=atlas;
            path+=ext;
            if (fs::is_regular_file(path)) return path;
        }
        throw runtime_error("Missing skeleton for "+narrow(atlas));
    }
    int load(fs::path atlas,int catalogPma=-1,int slot=-1) {
        auto index=fs::absolute(atlas).parent_path().parent_path().parent_path()/L"models_data.json";
        if (catalogPma>=0) defaultPma=catalogPma;
        else if (metadata!=index) {
            metadata=index;
            defaultPma=0;
            if (fs::is_regular_file(index))
                js(JsNumberToInt(call(L"libraryPma",str(readFile(index))),&defaultPma));
        }
        auto data = readFile(skeletonPath(atlas));
        if (data.starts_with("\xef\xbb\xbf")) data.erase(0, 3);
        Value v;
        if (data.find_first_not_of(" \t\r\n") == data.find('{') && data.find('{') != string::npos)
            v = str(data);
        else {
            BYTE* p;
            unsigned len;
            js(JsCreateArrayBuffer(unsigned(data.size()), &v));
            js(JsGetArrayBufferStorage(v, &p, &len));
            memcpy(p, data.data(), len);
        }
        int count;
        js(JsNumberToInt(call(L"load", str(readFile(atlas)), v, number(defaultPma), number(slot)), &count));
        return count;
    }
    // Buffer is rooted by the module, valid until the next frame call.
    pair<float*, unsigned> frame(int id, double dt, double scale, double opacity, bool reference=false) {
        auto v = call(L"frame", number(id), number(dt), number(scale), number(opacity), number(reference));
        BYTE* p;
        unsigned len;
        js(JsGetTypedArrayStorage(v, &p, &len, nullptr, nullptr));
        return {(float*)p, len/4};
    }
};
