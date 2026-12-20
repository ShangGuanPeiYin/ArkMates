#pragma once
// Each DPI/refresh group owns a single flip queue. The windows retain their
// individual transforms, stacking and clipping. Only their content is shared.
struct Sheet {
    ComPtr<IDXGISwapChain1> chain;
    Target back;
    UINT width=0,height=0;
    int cols=0,cellW=0,cellH=0,left=0,top=0;
    vector<Pet*> members;
    unsigned generation=0;
    POINT origin(int i) const {
        // Two clear pixels between adjacent tiles for DComp interpolation.
        return {i%cols*(cellW+2)+1,i/cols*(cellH+2)+1};
    }
    void configure(Desktop& desk,Surface& surface,const vector<Pet*>& pets) {
        const double scale=surface.ratio/surface.res;
        int x=int(round(surface.left*scale)),y=int(round(surface.top*scale));
        int w=int(round(surface.right*scale))-x,h=int(round(surface.bottom*scale))-y;
        // Hidden or slower peers can retain an otherwise unchanged sheet
        // after one of its visuals has been rebound on another monitor.
        if(pets==members && left==x && top==y && cellW==w && cellH==h &&
           all_of(pets.begin(),pets.end(),[this](Pet* p){return p->imageChain.Get()==chain.Get();})) return;
        int count=int(pets.size());
        cols=int(ceil(sqrt(count)));
        int rows=(count+cols-1)/cols;
        UINT fullW=cols*(w+2),fullH=rows*(h+2);
        require(fullW<=16384 && fullH<=16384 && w>0 && h>0,"Native group surface too large");
        if(!chain || width!=fullW || height!=fullH) {
            DXGI_SWAP_CHAIN_DESC1 desc{};
            desc.Width=fullW; desc.Height=fullH; desc.Format=formatBGRA;
            desc.SampleDesc.Count=1;
            desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.BufferCount=2;
            desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
            desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
            desc.Scaling=DXGI_SCALING_STRETCH;
            HR(desk.factory->CreateSwapChainForComposition(desk.gpu.device.Get(),&desc,nullptr,chain.ReleaseAndGetAddressOf()));
            Texture tex;
            HR(chain->GetBuffer(0,IID_PPV_ARGS(&tex)));
            HR(desk.gpu.device->CreateRenderTargetView(tex.Get(),nullptr,back.ReleaseAndGetAddressOf()));
            width=fullW; height=fullH;
        }
        left=x; top=y; cellW=w; cellH=h; members=pets;
        for(int i=0;i<count;i++) {
            auto p=pets[i];
            auto cell=origin(i);
            D2D_RECT_F clip{float(x),float(y),float(x+w),float(y+h)};
            HR(p->tile->SetClip(clip));
            HR(p->image->SetOffsetX(float(left-cell.x)));
            HR(p->image->SetOffsetY(float(top-cell.y)));
            p->bindImage(chain.Get());
        }
        ++generation;
    }
    // Limit readback to startup, never a steady-state synchronization point.
    void probe(Desktop& desk,const vector<Pet*>& pets) {
        auto& gpu=desk.gpu;
        for(int i=0;i<int(pets.size());++i) {
            auto& p=*pets[i];
            if(p.seen) continue;
            if(p.alphaProbe) {
                D3D11_MAPPED_SUBRESOURCE mapped{};
                auto result=gpu.ctx->Map(p.alphaProbe.Get(),0,D3D11_MAP_READ,D3D11_MAP_FLAG_DO_NOT_WAIT,&mapped);
                if(result==DXGI_ERROR_WAS_STILL_DRAWING) continue;
                HR(result);
                for(UINT y=0;y<p.probeH && !p.seen;++y) {
                    auto row=static_cast<const BYTE*>(mapped.pData)+y*mapped.RowPitch;
                    for(UINT x=0;x<p.probeW;++x) if(row[x*4+3]) {p.seen=true;break;}
                }
                gpu.ctx->Unmap(p.alphaProbe.Get(),0);
                p.alphaProbe.Reset();
            }
            if(p.seen || p.invisibleTime>=3.) continue;
            p.invisibleTime+=min(.25,desk.animation[p.id].input.dt);
            if(p.invisibleTime<p.nextProbe) continue;
            auto cell=origin(i);
            p.probeW=cellW;
            p.probeH=cellH;
            p.alphaProbe=gpu.texture(p.probeW,p.probeH,0);
            Texture tex;
            HR(chain->GetBuffer(0,IID_PPV_ARGS(&tex)));
            D3D11_BOX box{UINT(cell.x),UINT(cell.y),0,UINT(cell.x+cellW),UINT(cell.y+cellH),1};
            gpu.ctx->CopySubresourceRegion(p.alphaProbe.Get(),0,0,0,0,tex.Get(),0,&box);
            p.nextProbe=p.invisibleTime+.25;
        }
    }
    void capture(Desktop& desk,const fs::path& dir,const Surface& surface) {
        Texture tex;
        HR(chain->GetBuffer(0,IID_PPV_ARGS(&tex)));
        auto raw=desk.gpu.read(tex.Get());
        for(int i=0;i<int(members.size());++i) {
            auto cell=origin(i);
            vector<BYTE> image(surface.physicalW*surface.physicalH*4);
            require(left>=0 && top>=0 && left+cellW<=int(surface.physicalW) &&
                top+cellH<=int(surface.physicalH),"Tile outside logical window");
            for(int y=0;y<cellH;++y)
                memcpy(image.data()+((top+y)*surface.physicalW+left)*4,
                    raw.data()+((cell.y+y)*width+cell.x)*4,cellW*4);
            if(!ofstream(dir/(to_string(members[i]->id)+".display.bgra"),ios::binary).write((char*)image.data(),image.size()))
                throw runtime_error("Sheet capture failed");
        }
    }
    bool render(Desktop& desk,const vector<Pet*>& pets,Pose* poses,SceneCost* cost,const fs::path* dir) {
        auto& gpu=desk.gpu;
        auto& surface=*pets.front()->surface;
        auto at=cost ? Clock::now() : Clock::time_point{};
        gpu.verticesCPU.clear();
        for(auto p:pets) {
            auto& pose=poses[p->id];
            pose.parse(desk.animation.frame(p->id),p->pages.size(),gpu.verticesCPU,true);
            surface.ensure(gpu,pose,true);
            if(cost) {cost->draw[p->id]+=ms(at); at=Clock::now();}
        }
        auto previous=generation;
        configure(desk,surface,pets);
        gpu.upload();
        audit.tick(2);
        audit.beginGPU(gpu);
        const float clear[4]{};
        gpu.ctx->ClearRenderTargetView(back.Get(),clear);
        if(cost) {cost->compose+=ms(at); at=Clock::now();}
        for(int i=0;i<int(pets.size());i++) {
            auto p=pets[i];
            auto cell=origin(i);
            audit.size(surface,poses[p->id]);
            surface.paint(gpu,poses[p->id],p->pages);
            if(cost) {cost->draw[p->id]+=ms(at); at=Clock::now();}
            surface.compose(gpu,back.Get(),&poses[p->id],cell.x-left,cell.y-top);
            if(cost) {cost->compose+=ms(at); at=Clock::now();}
        }
        if(dir) capture(desk,*dir,surface);
        probe(desk,pets);
        audit.endGPU(gpu);
        audit.tick(3);
        HR(chain->Present(0,0));
        audit.tick(4);
        if(cost) {cost->present+=ms(at); ++cost->presents;}
        for(auto p:pets) desk.animation[p->id].input.active=false;
        return previous!=generation;
    }
};
struct Sheets {
    using Key=pair<unsigned,long long>;
    map<Key,Sheet> groups;
    Pose poses[13];
    void draw(Desktop& desk,vector<unique_ptr<Pet>>& pets,SceneCost* cost,const fs::path* dir=nullptr,bool commit=false) {
        map<Key,vector<Pet*>> ready;
        for(auto& pet:pets) if(pet && desk.animation[pet->id].input.active) {
            poses[pet->id]=Pose{};
            ready[{pet->dpi,pet->period.count()}].push_back(pet.get());
        }
        for(auto& [key,actors]:ready)
            commit|=groups[key].render(desk,actors,poses,cost,dir);
        if(commit) {
            auto at=cost ? Clock::now() : Clock::time_point{};
            HR(desk.compositor->Commit());
            if(cost) cost->position+=ms(at);
        }
        // Retain unmodified content for slower displays until they are due.
        erase_if(groups,[&](auto& item) {
            for(auto& pet:pets) if(pet && Key{pet->dpi,pet->period.count()}==item.first) return false;
            return true;
        });
    }
};
