#include "gpu.h"
#include "launcher.h"

struct Options {
    vector<fs::path> models;
    fs::path capture, bench;
    int frames=0,warmup=120,threads=0,steps=1;
    double dpr=1, seconds=0, scale=.75, opacity=1;
    int action=0, fps=0;
    bool test=false, show=false, profile=false, checkPoses=false;
    DWORD bridgeParent=0;
    int bridgePma=-1;
    bool bridgeHidden=false,sheetCapture=false,checkBindings=false;
    bool startupTest=false, verify=false, stress=false;
    Options()=default;
    Options(int argc, wchar_t** argv) {
        for (int i=1; i<argc; ++i) {
            wstring key=argv[i];
            if (key==L"--verify-poses" || key==L"--stress-poses") {
                verify=checkPoses=true;
                stress=key==L"--stress-poses";
                continue;
            }
            if (key==L"--sheet") {sheetCapture=true; continue;}
            if (key==L"--check-bindings") {checkBindings=true; continue;}
            if (key==L"--check-poses") { checkPoses=true; continue; }
            if (key==L"--profile") { profile=true; continue; }
            if (key==L"--desktop") { show=true; continue; }
            if (key==L"--check-startup") { test=true; startupTest=true; continue; }
            if (key==L"--check-host") { test=true; continue; }
            if (++i>=argc) throw runtime_error("Expected a value for "+narrow(key));
            wstring value=argv[i];
            if (key==L"--bridge" || key==L"--bridge-hidden") {
                bridgeParent=stoul(value);
                bridgeHidden=key==L"--bridge-hidden";
            }
            else if (key==L"--bridge-pma") {
                if(!bridgeParent || (value!=L"0" && value!=L"1")) throw runtime_error("Invalid PMA");
                bridgePma=stoi(value);
            }
            else if (key==L"--atlas") models.emplace_back(value);
            else if (key==L"--list") {
                if (!checkPoses) throw runtime_error("--list requires --check-poses");
                ifstream input{fs::path(value)};
                if (!input) throw runtime_error("Cannot read list");
                string line;
                while (getline(input,line)) {
                    if (line.starts_with("\xef\xbb\xbf")) line.erase(0,3);
                    if (!line.empty()) models.emplace_back(wide(line));
                }
            }
            else if (key==L"--bench") bench=value;
            else if (key==L"--threads") threads=stoi(value);
            else if (key==L"--frames") frames=stoi(value);
            else if (key==L"--warmup") warmup=stoi(value);
            else if (key==L"--capture") capture=value;
            else if (key==L"--dpr") dpr=stod(value);
            else if (key==L"--steps") steps=stoi(value);
            else if (key==L"--seconds") seconds=stod(value);
            else if (key==L"--scale") scale=stod(value);
            else if (key==L"--opacity") opacity=stod(value);
            else if (key==L"--fps") fps=stoi(value);
            else if (key==L"--action") action=stoi(value);
            else throw runtime_error("Invalid option "+narrow(key));
        }
        if(checkBindings && (!sheetCapture || models.size()!=2)) throw runtime_error("Binding check requires --sheet and two models");
        if(sheetCapture && capture.empty()) throw runtime_error("--sheet needs --capture");
        if (steps<1 || steps>10000 || (steps!=1 && capture.empty())) throw runtime_error("Invalid capture step count");
        if (!bench.empty() && (fps<=0 || frames<1 || frames>1000000 || warmup<0 || warmup>10000))
            throw runtime_error("Invalid frame count or rate");
        if (int(bridgeParent!=0)+int(checkPoses)+int(test)+int(show)+int(!capture.empty())+int(!bench.empty())!=1 || fps<0 || fps>240) throw runtime_error("Select exactly one mode and valid fps");
        if (threads<0 || threads>6 || models.empty() || (!checkPoses && models.size()>12) || !(dpr>=1 && dpr<=4 && seconds>=0 && seconds<=3600 &&
            abs(scale)>=0.1 && abs(scale)<=3 && opacity>=.25 && opacity<=1 && action>=0 && action<=2))
            throw runtime_error("Expected 1..12 --atlas paths and valid render options");
    }
};

#include "animation.h"
#include "host.h"
#include "bench.h"
#include "check.h"
#include "bridge.h"

void capture(const Options& opt, GPU& gpu, Spine& spine) {
    fs::create_directories(opt.capture);
    Animations animation(opt,spine);
    for(int step=0;step<opt.steps;++step) {
        for(int i=0;i<int(opt.models.size());++i)
            animation[i].input={true,opt.seconds/opt.steps,opt.scale,opt.opacity,!step && opt.action ? opt.action : -1,false};
        animation.step();
    }
    Surface surface(gpu,opt.dpr);
    auto physical=gpu.texture(surface.physicalW,surface.physicalH,D3D11_BIND_RENDER_TARGET);
    Target target;
    HR(gpu.device->CreateRenderTargetView(physical.Get(),nullptr,&target));
    DXGI_ADAPTER_DESC desc{};
    HR(gpu.adapter->GetDesc(&desc));
    cout << narrow(desc.Description) << " MSAA=4 " << surface.width << "x" << surface.height << endl;
    for (int id=0; id<int(opt.models.size()); ++id) {
        auto pages=animation.loadPages(gpu,id);
        auto pose=surface.draw(gpu,animation.frame(id),pages);
        surface.compose(gpu,target.Get());
        auto write=[&](const string& suffix, ID3D11Texture2D* tex) {
            auto data=tex==surface.resolved.Get() ? surface.fullRead(gpu) : gpu.read(tex);
            if (!ofstream(opt.capture/(to_string(id)+suffix),ios::binary).write((char*)data.data(),data.size()))
                throw runtime_error("Capture write failed");
        };
        write(".bgra",surface.resolved.Get());
        write(".display.bgra",physical.Get());
        cout << id << " " << narrow(opt.models[id].filename()) << " runs=" << pose.runs.size()
             << " scratch=" << surface.right-surface.left << "x" << surface.bottom-surface.top
             << " stencil=" << pose.clipped << " bounds=" << pose.left << "," << pose.top << ","
             << pose.right << "," << pose.bottom << endl;
    }
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    bool interactive=false;
    try {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        int argc;
        auto argv=CommandLineToArgvW(GetCommandLine(),&argc);
        if(!argv) throw runtime_error("Command line");
        interactive=argc==1 || (argc>1 && wstring_view(argv[1])==L"--desktop");
        if(argc==2 && wstring_view(argv[1])==L"--locate") {
            auto file=defaultAtlas();
            cout << narrow(file) << endl;
            LocalFree(argv);
            return file.empty()?2:0;
        }
        Options opt;
        if(argc==1) {
            HR(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
            auto file=chooseAtlas();
            CoUninitialize();
            if(file.empty()) return 0;
            opt.show=true;
            opt.models.push_back(file);
        } else {
            opt=Options(argc,argv);
            interactive=opt.show;
        }
        LocalFree(argv);
        if (opt.checkPoses) return verifyPoses(opt);
        HR(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
        {
            Spine spine;
            GPU gpu;
            if (opt.sheetCapture) captureSheet(opt,gpu,spine);
            else if (opt.bridgeParent) bridge(opt,gpu,spine);
            else if (!opt.bench.empty()) benchmark(opt,gpu,spine);
            else if (opt.capture.empty()) desktop(opt,gpu,spine);
            else capture(opt,gpu,spine);
        }
        CoUninitialize();
        return 0;
    } catch (const exception& e) {
        auto message=readableError(e.what());
        cerr << narrow(message) << endl;
        if(interactive) MessageBox(nullptr,message.c_str(),appTitle,MB_OK|MB_ICONERROR);
        return 1;
    }
}
