#pragma once
#include <mmdeviceapi.h>
#include <atomic>

// Register for endpoint notifications only. Never open a capture or playback
// stream, change the selected endpoint, or access device contents.
class AudioEvents final : public IMMNotificationClient {
    volatile LONG refs=1;
    std::atomic_bool changed=false;
    HRESULT invalidate() { changed.store(true); return S_OK; }
public:
    bool take() { return changed.exchange(false); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void** obj) override {
        if(!obj) return E_POINTER;
        *obj=nullptr;
        if(id!=__uuidof(IUnknown) && id!=__uuidof(IMMNotificationClient)) return E_NOINTERFACE;
        *obj=static_cast<IMMNotificationClient*>(this);
        AddRef();
        return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&refs); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count=InterlockedDecrement(&refs);
        if(!count) delete this;
        return count;
    }
    HRESULT STDMETHODCALLTYPE OnDefaultDeviceChanged(EDataFlow,ERole,LPCWSTR) override {return invalidate();}
    HRESULT STDMETHODCALLTYPE OnDeviceAdded(LPCWSTR) override {return invalidate();}
    HRESULT STDMETHODCALLTYPE OnDeviceRemoved(LPCWSTR) override {return invalidate();}
    HRESULT STDMETHODCALLTYPE OnDeviceStateChanged(LPCWSTR,DWORD) override {return invalidate();}
    HRESULT STDMETHODCALLTYPE OnPropertyValueChanged(LPCWSTR,const PROPERTYKEY) override {return S_OK;}
};
struct AudioWatch {
    ComPtr<IMMDeviceEnumerator> devices;
    ComPtr<AudioEvents> events;
    bool registered=false;
    AudioWatch() {
        events.Attach(new AudioEvents);
        if(SUCCEEDED(CoCreateInstance(__uuidof(MMDeviceEnumerator),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&devices))))
            registered=SUCCEEDED(devices->RegisterEndpointNotificationCallback(events.Get()));
    }
    ~AudioWatch() {
        if(registered) devices->UnregisterEndpointNotificationCallback(events.Get());
    }
};
