#pragma once
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#define USE_EDGEMODE_JSRT
#include <windows.h>
#include <jsrt.h>
#include <wrl/client.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <vector>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <stdexcept>
#include <string>
#include <cstring>

namespace fs = std::filesystem;
using Microsoft::WRL::ComPtr;
using namespace std;
using Clock = chrono::steady_clock;
double ms(Clock::time_point start) {
    return chrono::duration<double, milli>(Clock::now() - start).count();
}
void check(HRESULT hr, int line) {
    if (FAILED(hr)) throw runtime_error("HRESULT " + to_string(unsigned(hr)) + " line " + to_string(line));
}
#define HR(expr) check((expr), __LINE__)

wstring wide(const string& text) {
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), nullptr, 0);
    if (!n) throw runtime_error("Expected UTF-8");
    wstring result(n, 0);
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), result.data(), n);
    return result;
}
string narrow(const wstring& text) {
    int n = WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), nullptr, 0, nullptr, nullptr);
    string result(n, 0);
    WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), result.data(), n, nullptr, nullptr);
    return result;
}
string readFile(const fs::path& path) {
    auto size = fs::file_size(path);
    if (!size || size > 64*1024*1024) throw runtime_error("Invalid model size");
    string bytes(size, 0);
    if (!ifstream(path, ios::binary).read(bytes.data(), size)) throw runtime_error("Read failed");
    return bytes;
}
struct Resource {
    void* data;
    DWORD size;
    Resource(int id) {
        auto res = FindResource(nullptr, MAKEINTRESOURCE(id), RT_RCDATA);
        data = LockResource(LoadResource(nullptr, res));
        size = SizeofResource(nullptr, res);
        if (!data) throw runtime_error("Missing resource");
    }
};
