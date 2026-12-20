#pragma once
// Two hidden HWNDs. The second pet keeps A alive while X visits B and C.
// Record the chain actually accepted by the visual, not the pose count.
void checkSheetBindings(const Options& opt,Desktop& desk,vector<unique_ptr<Pet>>& pets,Sheets& sheets) {
    Pet& x=*pets[0];
    Pet& y=*pets[1];
    const auto fast=chrono::nanoseconds(1000000000/165);
    const auto slow=chrono::nanoseconds(1000000000/60);
    y.resize(96);
    y.period=fast;
    desk.animation[1].input.active=false;
    ComPtr<IDXGISwapChain1> original;
    ofstream log(opt.capture/"bindings.tsv");
    log<<"step\tdpi\tperiod\tbindings\tbound\tpresents\twidth\theight\n";
    auto step=[&](int index,UINT dpi,chrono::nanoseconds period,unsigned expected,double opacity) {
        x.resize(dpi);
        x.period=period;
        auto dir=opt.capture/to_string(index);
        fs::create_directories(dir);
        desk.animation[0].input={true,0.,opt.scale,opacity,-1,false};
        desk.animation.step();
        sheets.draw(desk,pets,nullptr,&dir);
        auto& sheet=sheets.groups.at({dpi,period.count()});
        const bool bound=x.imageChain.Get()==sheet.chain.Get();
        if(!original) original=x.imageChain;
        if(dpi==96 && period==fast) require(sheet.chain.Get()==original.Get(),"A chain unexpectedly replaced");
        UINT count=0;
        HR(x.imageChain->GetLastPresentCount(&count));
        log<<index<<'\t'<<dpi<<'\t'<<period.count()<<'\t'<<x.bindings<<'\t'<<bound<<'\t'
           <<count<<'\t'<<sheet.width<<'\t'<<sheet.height<<endl;
        require(bound,"Visual still references a different display group");
        require(x.bindings==expected && !y.bindings,"Unexpected visual rebind");
        require(!IsWindowVisible(x.hwnd) && !IsWindowVisible(y.hwnd),"Binding test exposed a window");
    };
    step(0,96,fast,1,1.);
    step(1,96,fast,1,.7);
    step(2,144,fast,2,1.);
    step(3,96,fast,3,1.);
    step(4,96,fast,3,.7);
    step(5,96,slow,4,1.);
    step(6,96,fast,5,1.);
    step(7,96,fast,5,.7);
}
