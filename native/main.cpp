#include "gpu.h"
#include <shellapi.h>

struct Options {
    vector<fs::path> models;
    fs::path capture;
    double dpr=1, seconds=0, scale=.75, opacity=1;
    int action=0, fps=0;
    bool test=false, show=false;
    Options(int argc, wchar_t** argv) {
        for (int i=1; i<argc; ++i) {
            wstring key=argv[i];
            if (key==L"--desktop") { show=true; continue; }
            if (key==L"--check-host") { test=true; continue; }
            if (++i>=argc) throw runtime_error("Expected a value for "+narrow(key));
            wstring value=argv[i];
            if (key==L"--atlas") models.emplace_back(value);
            else if (key==L"--capture") capture=value;
            else if (key==L"--dpr") dpr=stod(value);
            else if (key==L"--seconds") seconds=stod(value);
            else if (key==L"--scale") scale=stod(value);
            else if (key==L"--opacity") opacity=stod(value);
            else if (key==L"--fps") fps=stoi(value);
            else if (key==L"--action") action=stoi(value);
            else throw runtime_error("Invalid option "+narrow(key));
        }
        if (int(test)+int(show)+int(!capture.empty())!=1 || fps<0 || fps>240) throw runtime_error("Select exactly one mode and valid fps");
        if (models.empty() || models.size()>12 || !(dpr>=1 && dpr<=4 && seconds>=0 && seconds<=3600 &&
            abs(scale)>=0.1 && abs(scale)<=3 && opacity>=.25 && opacity<=1 && action>=0 && action<=2))
            throw runtime_error("Expected 1..12 --atlas paths and valid render options");
    }
};

#include "host.h"

void capture(const Options& opt, GPU& gpu, Spine& spine) {
    fs::create_directories(opt.capture);
    Surface surface(gpu,opt.dpr);
    auto physical=gpu.texture(surface.physicalW,surface.physicalH,D3D11_BIND_RENDER_TARGET);
    Target target;
    HR(gpu.device->CreateRenderTargetView(physical.Get(),nullptr,&target));
    DXGI_ADAPTER_DESC desc{};
    HR(gpu.adapter->GetDesc(&desc));
    cout << narrow(desc.Description) << " MSAA=4 " << surface.width << "x" << surface.height << endl;
    for (int id=0; id<int(opt.models.size()); ++id) {
        auto pages=gpu.load(spine,id,opt.models[id]);
        if (opt.action) spine.call(L"action",number(id),number(opt.action));
        auto pose=surface.draw(gpu,spine.frame(id,opt.seconds,opt.scale,opt.opacity),pages);
        surface.compose(gpu,target.Get());
        auto write=[&](const string& suffix, ID3D11Texture2D* tex) {
            auto data=gpu.read(tex);
            if (!ofstream(opt.capture/(to_string(id)+suffix),ios::binary).write((char*)data.data(),data.size()))
                throw runtime_error("Capture write failed");
        };
        write(".bgra",surface.resolved.Get());
        write(".display.bgra",physical.Get());
        cout << id << " " << narrow(opt.models[id].filename()) << " runs=" << pose.runs.size()
             << " stencil=" << pose.clipped << " bounds=" << pose.left << "," << pose.top << ","
             << pose.right << "," << pose.bottom << endl;
    }
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    try {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        int argc;
        auto argv=CommandLineToArgvW(GetCommandLine(),&argc);
        Options opt(argc,argv);
        LocalFree(argv);
        HR(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
        {
            Spine spine;
            GPU gpu;
            if (opt.capture.empty()) desktop(opt,gpu,spine);
            else capture(opt,gpu,spine);
        }
        CoUninitialize();
        return 0;
    } catch (const exception& e) {
        cerr << e.what() << endl;
        return 1;
    }
}
