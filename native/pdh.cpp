// Opt-in measurement sidecar. Select only descendants of the benchmark
// launcher, never an already-running copy of the application.
#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <pdh.h>
#include <pdhmsg.h>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <map>
#include <set>
#include <vector>
#include <string>
using namespace std;
namespace fs=std::filesystem;

// A snapshot records numeric parent IDs, even if the original parent has
// already exited and the OS has reused its ID. Check candidate chains only.
template<class Created>
bool belongsToRun(const map<DWORD,DWORD>& parents,DWORD pid,DWORD launcher,Created created) {
    DWORD chain[13]={pid};
    for(int i=1;i<=12;i++) {
        auto item=parents.find(chain[i-1]);
        if(item==parents.end() || !item->second || item->second==chain[i-1]) return false;
        chain[i]=item->second;
        if(chain[i]!=launcher) continue;
        auto previous=created(launcher);
        if(!previous) return false;
        while(i>0) {
            auto current=created(chain[--i]);
            if(current<previous) return false;
            previous=current;
        }
        return true;
    }
    return false;
}
ULONGLONG creationTime(DWORD pid) {
    HANDLE h=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
    if(!h) return 0;
    FILETIME born{},exitTime{},kernel{},user{};
    BOOL ok=GetProcessTimes(h,&born,&exitTime,&kernel,&user);
    CloseHandle(h);
    return ok ? (ULONGLONG(born.dwHighDateTime)<<32)|born.dwLowDateTime : 0;
}
int checkAncestry() {
    const map<DWORD,DWORD> parents{{4,3},{3,2},{2,1},{6,5},{7,7}};
    map<DWORD,ULONGLONG> born{{1,10},{2,20},{3,30},{4,40}};
    auto belongs=[&](DWORD pid) {
        return belongsToRun(parents,pid,1,[&](DWORD id){return born.at(id);});
    };
    if(!belongs(2) || !belongs(4) || belongs(6) || belongs(7)) return 1;
    born[3]=50; // current owner of parent PID 3 is younger than child 4
    if(belongs(4)) return 2;
    born[3]=0;
    if(belongs(4)) return 3;
    born[3]=20; // two processes started within one clock tick
    if(!belongs(4)) return 4;
    born[1]=100;
    if(belongs(4)) return 5;
    puts("ANCESTRY_OK");
    return 0;
}
set<DWORD> applicationPids(DWORD launcher) {
    auto snapshot=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);
    if(snapshot==INVALID_HANDLE_VALUE) return {};
    PROCESSENTRY32W entry{};
    entry.dwSize=sizeof(entry);
    map<DWORD,DWORD> parents;
    set<DWORD> candidates,ids;
    if(Process32FirstW(snapshot,&entry)) do {
        parents[entry.th32ProcessID]=entry.th32ParentProcessID;
        if(!_wcsicmp(entry.szExeFile,L"electron.exe") ||
           !_wcsicmp(entry.szExeFile,L"ArkMates Native Experimental.exe") ||
           !_wcsicmp(entry.szExeFile,L"ArkMatesNative.exe"))
            candidates.insert(entry.th32ProcessID);
    } while(Process32NextW(snapshot,&entry));
    CloseHandle(snapshot);
    map<DWORD,ULONGLONG> cache;
    auto created=[&](DWORD id) {
        auto [it,inserted]=cache.try_emplace(id,0);
        if(inserted) it->second=creationTime(id);
        return it->second;
    };
    for(DWORD pid:candidates)
        if(belongsToRun(parents,pid,launcher,created)) ids.insert(pid);
    return ids;
}

int wmain(int argc,wchar_t** argv) {
    if(argc==2 && !wcscmp(argv[1],L"--self-test")) return checkAncestry();
    if(argc!=3) return 1;
    const DWORD launcher=wcstoul(argv[1],nullptr,10);
    HANDLE owner=OpenProcess(SYNCHRONIZE,FALSE,launcher);
    if(!owner) return 2;
    auto dir=fs::canonical(argv[2]);
    if(dir.parent_path()!=fs::canonical("out") || !dir.filename().wstring().starts_with(L"full-ab-")) return 3;
    FILE* file=nullptr;
    if(_wfopen_s(&file,(dir/"pdh.tsv").c_str(),L"wx") || !file) return 4;
    PDH_HQUERY query{};
    if(PdhOpenQueryW(nullptr,0,&query)!=ERROR_SUCCESS) return 5;
    struct Metric { const char* name; const wchar_t* path; PDH_HCOUNTER handle{}; };
    Metric counters[]={
        {"dedicated",L"\\GPU Process Memory(*)\\Dedicated Usage"},
        {"shared",L"\\GPU Process Memory(*)\\Shared Usage"},
        {"engine",L"\\GPU Engine(*)\\Utilization Percentage"},
        {"running",L"\\GPU Engine(*)\\Running Time"},
    };
    fprintf(file,"time\tpid\tname\tvalue\tinstance\n");
    for(auto& m:counters)
        if(PdhAddEnglishCounterW(query,m.path,0,&m.handle)!=ERROR_SUCCESS) m.handle=nullptr;
    do {
        auto ids=applicationPids(launcher);
        if(ids.empty() || PdhCollectQueryData(query)!=ERROR_SUCCESS) continue;
        auto ts=chrono::duration_cast<chrono::milliseconds>(chrono::system_clock::now().time_since_epoch()).count();
        for(auto pid:ids) fprintf(file,"%lld\t%lu\tprocess\t1\t-\n",ts,pid);
        for(const auto& m:counters) if(m.handle) {
            DWORD bytes=0,count=0;
            if(PdhGetFormattedCounterArrayW(m.handle,PDH_FMT_DOUBLE,&bytes,&count,nullptr)!=PDH_MORE_DATA) continue;
            vector<BYTE> buffer(bytes);
            auto entries=reinterpret_cast<PDH_FMT_COUNTERVALUE_ITEM_W*>(buffer.data());
            if(PdhGetFormattedCounterArrayW(m.handle,PDH_FMT_DOUBLE,&bytes,&count,entries)!=ERROR_SUCCESS) continue;
            for(DWORD i=0;i<count;i++) {
                auto& item=entries[i];
                DWORD pid=0;
                if(item.FmtValue.CStatus>PDH_CSTATUS_NEW_DATA ||
                   swscanf_s(item.szName,L"pid_%lu_",&pid)!=1 || !ids.contains(pid)) continue;
                fprintf(file,"%lld\t%lu\t%s\t%.12g\t%ls\n",ts,pid,m.name,item.FmtValue.doubleValue,item.szName);
            }
        }
        fflush(file);
    } while(WaitForSingleObject(owner,1000)==WAIT_TIMEOUT);
    PdhCloseQuery(query);
    fclose(file);
    CloseHandle(owner);
    return 0;
}
