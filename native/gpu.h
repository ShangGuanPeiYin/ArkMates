#pragma once
#include "spine.h"
#include <d3d11.h>
#include <dxgi1_4.h>
#include <wincodec.h>
#include <map>

using Texture = ComPtr<ID3D11Texture2D>;
using View = ComPtr<ID3D11ShaderResourceView>;
using Target = ComPtr<ID3D11RenderTargetView>;
constexpr auto formatBGRA = DXGI_FORMAT_B8G8R8A8_UNORM;
struct Draw {
    UINT page, mode, start, count;
};
struct Pose {
    vector<Draw> runs;
    bool clipped = false;
    float left = 360, right = 0, top = 420, bottom = 0;
    // Validate stream boundaries before using the data as indices or offsets.
    void parse(pair<float*, unsigned> frame, size_t pages, vector<float>& vertices, bool append=false) {
        auto [p,length]=frame;
        if (!length || !(p[0]>=1 && p[0]<=length)) throw runtime_error("Bad pose size");
        if(!append) vertices.clear();
        for (UINT i=1,end=UINT(p[0]); i<end;) {
            const float* h=p+i;
            UINT remain=end-i;
            if (remain<12 || !(h[0]>=0 && h[0]<pages && h[1]>=0 && h[1]<=5 &&
                h[2]>=0 && h[2]<=remain && h[3]>=0 && h[3]<=remain && h[4]>=0 && h[4]<=16777215))
                throw runtime_error("Invalid packet");
            UINT page=UINT(h[0]),mode=UINT(h[1]),count=UINT(h[2]),n=UINT(h[3]),tint=UINT(h[4]);
            UINT size=12+count*(mode<4 ? 2 : 1)+n;
            if (p[0]!=float(end) || h[0]!=float(page) || h[1]!=float(mode) || h[2]!=float(count) ||
                h[3]!=float(n) || size>remain || count%2 || n%3 || n>8388608/8-vertices.size()/8)
                throw runtime_error("Invalid triangle list");
            i+=size;
            if (!runs.empty() && mode<4 && runs.back().mode==mode && runs.back().page==page)
                runs.back().count+=n;
            else runs.push_back({page,mode,UINT(vertices.size()),n});
            if (mode>=4) clipped=true;
            if (!n) continue;
            const float* xy=h+12;
            const float* uv=xy+count;
            const float* indices=p+i-n;
            auto prev=vertices.size();
            vertices.resize(prev+n*8);
            float* v=vertices.data()+prev;
            const float a=h[5],r=(tint>>16)*a/255,g=((tint>>8)&255)*a/255,b=(tint&255)*a/255;
            for(UINT j=0;j<n;++j,v+=8) {
                if (!(indices[j]>=0 && indices[j]<count/2)) throw runtime_error("Invalid mesh index");
                UINT k=UINT(indices[j])*2;
                if (indices[j]!=float(k/2)) throw runtime_error("Fractional mesh index");
                v[0]=xy[k]*h[6]+xy[k+1]*h[8]+h[10];
                v[1]=xy[k]*h[7]+xy[k+1]*h[9]+h[11];
                if (mode<4) {
                    left=min(left,v[0]); right=max(right,v[0]);
                    top=min(top,v[1]); bottom=max(bottom,v[1]);
                    v[2]=uv[k]; v[3]=uv[k+1];
                } else v[2]=v[3]=0;
                v[4]=r; v[5]=g; v[6]=b; v[7]=a;
            }
        }
    }
};
struct GPU {
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> ctx;
    ComPtr<IDXGIAdapter> adapter;
    ComPtr<IWICImagingFactory> wic;
    ComPtr<ID3D11VertexShader> vertices, output;
    ComPtr<ID3D11PixelShader> pixel;
    ComPtr<ID3D11InputLayout> layout;
    ComPtr<ID3D11SamplerState> anisotropic, linear;
    ComPtr<ID3D11BlendState> blends[5];
    ComPtr<ID3D11DepthStencilState> writeMask, testMask, noDepth;
    ComPtr<ID3D11RasterizerState> raster,crop;
    ComPtr<ID3D11Buffer> stream;
    UINT capacity = 0;
    map<fs::path, View> cache;

    GPU() {
        D3D_FEATURE_LEVEL level = D3D_FEATURE_LEVEL_11_0;
        HR(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            &level, 1, D3D11_SDK_VERSION, &device, nullptr, &ctx));
        ComPtr<IDXGIDevice1> dx;
        HR(device.As(&dx));
        HR(dx->GetAdapter(&adapter));
        HR(dx->SetMaximumFrameLatency(1));
        HR(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic)));
        Resource vs(101), down(102), ps(103);
        HR(device->CreateVertexShader(vs.data, vs.size, nullptr, &vertices));
        HR(device->CreateVertexShader(down.data, down.size, nullptr, &output));
        HR(device->CreatePixelShader(ps.data, ps.size, nullptr, &pixel));
        D3D11_INPUT_ELEMENT_DESC fields[] = {
            {"POSITION",0,DXGI_FORMAT_R32G32_FLOAT,0,0,D3D11_INPUT_PER_VERTEX_DATA,0},
            {"TEXCOORD",0,DXGI_FORMAT_R32G32_FLOAT,0,8,D3D11_INPUT_PER_VERTEX_DATA,0},
            {"COLOR",0,DXGI_FORMAT_R32G32B32A32_FLOAT,0,16,D3D11_INPUT_PER_VERTEX_DATA,0}
        };
        HR(device->CreateInputLayout(fields, 3, vs.data, vs.size, &layout));
        D3D11_SAMPLER_DESC filter{};
        filter.Filter = D3D11_FILTER_ANISOTROPIC;
        filter.AddressU = filter.AddressV = filter.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
        filter.MaxAnisotropy = 4;
        filter.MaxLOD = D3D11_FLOAT32_MAX;
        filter.ComparisonFunc = D3D11_COMPARISON_NEVER;
        HR(device->CreateSamplerState(&filter, &anisotropic));
        filter.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        HR(device->CreateSamplerState(&filter, &linear));
        for (int i=0; i<5; ++i) {
            D3D11_BLEND_DESC desc{};
            auto& rt = desc.RenderTarget[0];
            rt.BlendEnable = true;
            rt.RenderTargetWriteMask = i==4 ? 0 : D3D11_COLOR_WRITE_ENABLE_ALL;
            rt.SrcBlend = i==2 ? D3D11_BLEND_DEST_COLOR : D3D11_BLEND_ONE;
            rt.SrcBlendAlpha = D3D11_BLEND_ONE;
            rt.DestBlendAlpha = i==1 ? D3D11_BLEND_ONE : D3D11_BLEND_INV_SRC_ALPHA;
            rt.DestBlend = i==3 ? D3D11_BLEND_INV_SRC_COLOR : rt.DestBlendAlpha;
            rt.BlendOp = rt.BlendOpAlpha = D3D11_BLEND_OP_ADD;
            HR(device->CreateBlendState(&desc, &blends[i]));
        }
        D3D11_DEPTH_STENCIL_DESC stencil{};
        HR(device->CreateDepthStencilState(&stencil, &noDepth));
        stencil.StencilEnable = true;
        stencil.StencilReadMask = stencil.StencilWriteMask = 255;
        stencil.FrontFace = stencil.BackFace = {D3D11_STENCIL_OP_KEEP,D3D11_STENCIL_OP_KEEP,
            D3D11_STENCIL_OP_REPLACE,D3D11_COMPARISON_ALWAYS};
        HR(device->CreateDepthStencilState(&stencil, &writeMask));
        stencil.FrontFace = stencil.BackFace = {D3D11_STENCIL_OP_KEEP,D3D11_STENCIL_OP_KEEP,
            D3D11_STENCIL_OP_KEEP,D3D11_COMPARISON_EQUAL};
        HR(device->CreateDepthStencilState(&stencil, &testMask));
        D3D11_RASTERIZER_DESC rs{};
        rs.FillMode = D3D11_FILL_SOLID;
        rs.CullMode = D3D11_CULL_NONE;
        rs.MultisampleEnable = true;
        rs.DepthClipEnable = true;
        HR(device->CreateRasterizerState(&rs, &raster));
        rs.ScissorEnable=true;
        HR(device->CreateRasterizerState(&rs,&crop));
        ctx->RSSetState(raster.Get());
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ctx->PSSetShader(pixel.Get(), nullptr, 0);
    }
    Texture texture(UINT w, UINT h, UINT flags, UINT samples=1, DXGI_FORMAT fmt=formatBGRA, bool mips=false) {
        D3D11_TEXTURE2D_DESC d{};
        d.Width=w; d.Height=h; d.MipLevels=mips ? 0 : 1; d.ArraySize=1;
        d.Format=fmt; d.SampleDesc.Count=samples;
        d.BindFlags=flags;
        if (mips) d.MiscFlags=D3D11_RESOURCE_MISC_GENERATE_MIPS;
        if (!flags) { d.Usage=D3D11_USAGE_STAGING; d.CPUAccessFlags=D3D11_CPU_ACCESS_READ; }
        Texture tex;
        HR(device->CreateTexture2D(&d, nullptr, &tex));
        return tex;
    }
    struct Decoded {
        UINT w=0,h=0;
        vector<BYTE> data;
    };
    static fs::path pagePath(const fs::path& dir,const string& name) {
        if (name.size()<2 || name.find_first_of("/\\:")!=string::npos || name.find('\0')!=string::npos)
            throw runtime_error("Invalid atlas page");
        auto path = dir / wide(name.substr(1));
        if (path.extension()!=L".png" || fs::canonical(path).parent_path()!=fs::canonical(dir))
            throw runtime_error("Atlas page must be a local PNG");
        return path;
    }
    static Decoded decode(IWICImagingFactory* factory,const fs::path& path,bool pma) {
        ComPtr<IWICBitmapDecoder> decoder;
        ComPtr<IWICBitmapFrameDecode> image;
        ComPtr<IWICFormatConverter> convert;
        HR(factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &decoder));
        HR(decoder->GetFrame(0, &image));
        HR(factory->CreateFormatConverter(&convert));
        HR(convert->Initialize(image.Get(), pma ? GUID_WICPixelFormat32bppBGRA : GUID_WICPixelFormat32bppPBGRA,
            WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom));
        UINT w,h;
        HR(convert->GetSize(&w,&h));
        if (!w || !h || w>8192 || h>8192) throw runtime_error("Invalid page dimensions");
        vector<BYTE> data(w*h*4);
        HR(convert->CopyPixels(nullptr, w*4, UINT(data.size()), data.data()));
        return {w,h,std::move(data)};
    }
    View loadPage(const fs::path& dir,const string& name,Decoded* ready=nullptr) {
        auto path=pagePath(dir,name);
        if(cache.contains(path)) return cache.at(path);
        auto [w,h,data]=ready ? std::move(*ready) : decode(wic.Get(),path,name[0]=='1');
        auto tex=texture(w,h,D3D11_BIND_SHADER_RESOURCE|D3D11_BIND_RENDER_TARGET,1,formatBGRA,true);
        ctx->UpdateSubresource(tex.Get(), 0, nullptr, data.data(), w*4, 0);
        View srv;
        HR(device->CreateShaderResourceView(tex.Get(), nullptr, &srv));
        ctx->GenerateMips(srv.Get());
        return cache[path]=srv;
    }
    vector<float> verticesCPU;
    void upload() {
        UINT bytes=UINT(verticesCPU.size())*4;
        if (!bytes) return;
        if (bytes>capacity) {
            D3D11_BUFFER_DESC desc{};
            desc.ByteWidth=capacity=max(65536u,bytes*2);
            desc.Usage=D3D11_USAGE_DYNAMIC;
            desc.BindFlags=D3D11_BIND_VERTEX_BUFFER;
            desc.CPUAccessFlags=D3D11_CPU_ACCESS_WRITE;
            HR(device->CreateBuffer(&desc, nullptr, stream.ReleaseAndGetAddressOf()));
        }
        D3D11_MAPPED_SUBRESOURCE mapped{};
        HR(ctx->Map(stream.Get(),0,D3D11_MAP_WRITE_DISCARD,0,&mapped));
        memcpy(mapped.pData,verticesCPU.data(),bytes);
        ctx->Unmap(stream.Get(),0);
    }
    void viewport(UINT w, UINT h) {
        D3D11_VIEWPORT vp{0,0,float(w),float(h),0,1};
        ctx->RSSetViewports(1,&vp);
    }
    vector<BYTE> read(ID3D11Texture2D* tex) {
        D3D11_TEXTURE2D_DESC d;
        tex->GetDesc(&d);
        auto staging=texture(d.Width,d.Height,0);
        ctx->CopyResource(staging.Get(),tex);
        vector<BYTE> data(d.Width*d.Height*4);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        HR(ctx->Map(staging.Get(),0,D3D11_MAP_READ,0,&mapped));
        for (UINT y=0; y<d.Height; ++y)
            memcpy(data.data()+y*d.Width*4, (BYTE*)mapped.pData+y*mapped.RowPitch,d.Width*4);
        ctx->Unmap(staging.Get(),0);
        return data;
    }
};

// One supersampled scratch surface can serve multiple actors on the same DPI.
struct Surface {
    UINT width, height, physicalW, physicalH;
    Texture color, resolved;
    Target target;
    View view;
    ComPtr<ID3D11DepthStencilView> stencil;
    double ratio, res;
    UINT left=0, top=0, right=0, bottom=0;
    Surface(GPU&, double dpr):ratio(dpr),res(clamp(dpr*2.,2.,4.)) {
        width=UINT(round(360*res)); height=UINT(round(420*res));
        physicalW=UINT(round(360*dpr)); physicalH=UINT(round(420*dpr));
    }
    // Like petStage.js, only shift the original projection by whole texels
    // and output pixels. A shared scratch target grows to the union of poses.
    void ensure(GPU& g,const Pose& pose,bool sheet=false) {
        UINT x=0,y=0,r=width,b=height;
        if (!pose.clipped && !(pose.right>pose.left && pose.bottom>pose.top)) {
            if(color) return;
            r=b=8;
        } else if ((!pose.clipped || (sheet && floor(ratio*4)==ratio*4)) && floor(ratio*8)==ratio*8 && floor(res*8)==res*8 &&
            pose.right>pose.left && pose.bottom>pose.top) {
            auto low=[&](double v){return UINT(max(0.,floor((v-16)/8)*8*res));};
            auto high=[&](double v,UINT limit){return UINT(min(double(limit),ceil((v+16)/8)*8*res));};
            // The mask only rejects fragments. Keep the existing projection
            // origin for subpixel coverage. Crop the far edges only.
            if(!pose.clipped) { x=low(pose.left); y=low(pose.top); }
            r=high(pose.right,width); b=high(pose.bottom,height);
        }
        if (color) {
            x=min(left,x); y=min(top,y); r=max(right,r); b=max(bottom,b);
            if (x==left && y==top && r==right && b==bottom) return;
        }
        left=x; top=y; right=r; bottom=b;
        stencil.Reset();
        target.Reset();
        view.Reset();
        color=g.texture(r-x,b-y,D3D11_BIND_RENDER_TARGET,4);
        resolved=g.texture(r-x,b-y,D3D11_BIND_SHADER_RESOURCE);
        HR(g.device->CreateRenderTargetView(color.Get(),nullptr,&target));
        HR(g.device->CreateShaderResourceView(resolved.Get(),nullptr,&view));
    }
    Pose draw(GPU& g, pair<float*,unsigned> frame, const vector<View>& pages) {
        Pose pose;
        pose.parse(frame,pages.size(),g.verticesCPU);
        ensure(g,pose);
        g.upload();
        paint(g,pose,pages);
        return pose;
    }
    void paint(GPU& g,const Pose& pose,const vector<View>& pages) {
        if (pose.clipped && !stencil) {
            auto mask=g.texture(right-left,bottom-top,D3D11_BIND_DEPTH_STENCIL,4,DXGI_FORMAT_D24_UNORM_S8_UINT);
            HR(g.device->CreateDepthStencilView(mask.Get(),nullptr,&stencil));
        }
        auto c=g.ctx.Get();
        D3D11_VIEWPORT viewport{-float(left),-float(top),float(width),float(height),0,1};
        c->RSSetViewports(1,&viewport);
        c->OMSetRenderTargets(1,target.GetAddressOf(),pose.clipped ? stencil.Get() : nullptr);
        const float clear[4]{};
        c->ClearRenderTargetView(target.Get(),clear);
        c->VSSetShader(g.vertices.Get(),nullptr,0);
        c->IASetInputLayout(g.layout.Get());
        c->PSSetSamplers(0,1,g.anisotropic.GetAddressOf());
        c->OMSetDepthStencilState(g.noDepth.Get(),0);
        for (auto d:pose.runs) {
            if (d.mode==5) {
                c->OMSetDepthStencilState(g.noDepth.Get(),0);
                continue;
            }
            if (d.mode==4) {
                c->ClearDepthStencilView(stencil.Get(),D3D11_CLEAR_STENCIL,1,0);
                c->OMSetDepthStencilState(g.writeMask.Get(),1);
            }
            c->OMSetBlendState(g.blends[d.mode].Get(),nullptr,UINT_MAX);
            c->PSSetShaderResources(0,1,pages[d.page].GetAddressOf());
            UINT stride=32, offset=d.start*4;
            c->IASetVertexBuffers(0,1,g.stream.GetAddressOf(),&stride,&offset);
            c->Draw(d.count,0);
            if (d.mode==4) c->OMSetDepthStencilState(g.testMask.Get(),1);
        }
        c->OMSetRenderTargets(0,nullptr,nullptr);
        c->ResolveSubresource(resolved.Get(),0,color.Get(),0,formatBGRA);
    }
    vector<BYTE> fullRead(GPU& g) {
        auto raw=g.read(resolved.Get());
        if (right-left==width && bottom-top==height) return raw;
        vector<BYTE> image(width*height*4);
        for (UINT y=top;y<bottom;y++)
            memcpy(image.data()+(width*y+left)*4, raw.data()+(y-top)*(right-left)*4,(right-left)*4);
        return image;
    }
    void compose(GPU& g, ID3D11RenderTargetView* dest, const Pose* sheet=nullptr, int x=0, int y=0) {
        auto c=g.ctx.Get();
        const float factor=float(ratio/res);
        D3D11_VIEWPORT viewport{left*factor,top*factor,(right-left)*factor,(bottom-top)*factor,0,1};
        if(sheet) {
            if(right-left==width && bottom-top==height)
                viewport={0,0,float(physicalW),float(physicalH),0,1};
            viewport.TopLeftX+=x; viewport.TopLeftY+=y;
            // Resolve the same samples and preserve UV interpolation. Avoid
            // sampling known transparent pixels in the already cleared sheet.
            auto edge=[&](float v,int limit) {return LONG(round(clamp(v,0.f,float(limit))*ratio));};
            D3D11_RECT clip{x+edge(sheet->left,360)-2,y+edge(sheet->top,420)-2,
                x+edge(sheet->right,360)+2,y+edge(sheet->bottom,420)+2};
            if(clip.right<=clip.left || clip.bottom<=clip.top) clip={0,0,0,0};
            c->RSSetScissorRects(1,&clip);
            c->RSSetState(g.crop.Get());
            c->RSSetViewports(1,&viewport);
        } else if (right-left==width && bottom-top==height) g.viewport(physicalW,physicalH);
        else {
            const float clear[4]{};
            c->ClearRenderTargetView(dest,clear);
            c->RSSetViewports(1,&viewport);
        }
        c->OMSetRenderTargets(1,&dest,nullptr);
        c->OMSetBlendState(nullptr,nullptr,UINT_MAX);
        c->OMSetDepthStencilState(g.noDepth.Get(),0);
        c->IASetInputLayout(nullptr);
        c->VSSetShader(g.output.Get(),nullptr,0);
        c->PSSetShaderResources(0,1,view.GetAddressOf());
        c->PSSetSamplers(0,1,g.linear.GetAddressOf());
        c->Draw(3,0);
        if(sheet) c->RSSetState(g.raster.Get());
        ID3D11ShaderResourceView* none=nullptr;
        c->PSSetShaderResources(0,1,&none);
        c->OMSetRenderTargets(0,nullptr,nullptr);
    }
};
