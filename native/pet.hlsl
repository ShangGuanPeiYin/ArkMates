struct Vertex {
    float2 position : POSITION;
    float2 uv : TEXCOORD;
    float4 color : COLOR;
};
struct Fragment {
    float4 position : SV_POSITION;
    float2 uv : TEXCOORD;
    float4 color : COLOR;
};
Fragment poseVS(Vertex v) {
    Fragment result;
    result.position = float4(v.position * float2(2.0/360, -2.0/420) + float2(-1, 1), 0, 1);
    result.uv = v.uv;
    result.color = v.color;
    return result;
}
Fragment outputVS(uint id : SV_VertexID) {
    Fragment result;
    result.uv = float2((id << 1) & 2, id & 2);
    result.position = float4(result.uv * float2(2, -2) + float2(-1, 1), 0, 1);
    result.color = 1;
    return result;
}
Texture2D page : register(t0);
SamplerState filtering : register(s0);
float4 samplePS(Fragment f) : SV_TARGET {
    return page.Sample(filtering, f.uv) * f.color;
}
