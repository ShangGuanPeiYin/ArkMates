using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace ArkMates.OnlineInstaller
{
    public sealed class MirrorEndpoint
    {
        public string Id;
        public string Name;
        public string ReleaseBase;
        public long LatencyMs;
        public double BytesPerSecond;
        public bool Reachable;

        public string BuildUrl(string version, string fileName)
        {
            return ReleaseBase.Replace("{version}", version) + fileName;
        }
    }

    public sealed class InstallerConfig
    {
        public int Schema;
        public string MinInstallerVersion;
        public string Repo;
        public string Website;
        public string LatestVersion;
        public Dictionary<string, string> ChecksumsSha512;
        public List<MirrorEndpoint> Mirrors;
    }

    public sealed class ReleaseManifest
    {
        public string Version;
        public string FileName;
        public string Sha512Base64;
        public long Size;
        public bool Authoritative;
    }

    public sealed class ExistingInstall
    {
        public string InstallDir;
        public string Version;
        public bool IsPerMachine;
    }

    public sealed class DownloadProgressInfo
    {
        public long Transferred;
        public long Total;
        public double BytesPerSecond;
        public int Percent;
        public int EtaSeconds;
        public string MirrorName;
        public string MirrorId;
    }

    public static class InstallerCore
    {
        public const string InstallerVersion = "1.0.0";
        public const string DefaultRepo = "ShangGuanPeiYin/ArkMates";
        public const string DefaultWebsite = "https://www.fromfuture.top/arkmates/";
        public const string DefaultConfigUrl = "https://www.fromfuture.top/arkmates/installer-config.json";
        public const string OfficialReleaseBaseTemplate = "https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v{version}/";

        private static readonly Regex StableVersionRe = new Regex(@"^\d+\.\d+\.\d+$", RegexOptions.Compiled);
        private static readonly Regex Base64Sha512Re = new Regex(@"^[A-Za-z0-9+/]{86}==$", RegexOptions.Compiled);
        private static readonly Regex TagLocationRe = new Regex(@"/releases/tag/v(\d+\.\d+\.\d+)(?:[/?#]|$)", RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex RepoRe = new Regex(@"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", RegexOptions.Compiled);

        public static void ConfigureNetworkDefaults()
        {
            try
            {
                ServicePointManager.SecurityProtocol =
                    SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;
            }
            catch
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            }
            ServicePointManager.DefaultConnectionLimit = 16;
            ServicePointManager.Expect100Continue = false;
        }

        public static bool IsValidStableVersion(string version)
        {
            return !string.IsNullOrEmpty(version) && StableVersionRe.IsMatch(version);
        }

        public static int CompareStableVersions(string a, string b)
        {
            if (!IsValidStableVersion(a) || !IsValidStableVersion(b)) return 0;
            string[] pa = a.Split('.');
            string[] pb = b.Split('.');
            for (int i = 0; i < 3; i++)
            {
                int va = int.Parse(pa[i], CultureInfo.InvariantCulture);
                int vb = int.Parse(pb[i], CultureInfo.InvariantCulture);
                if (va != vb) return va.CompareTo(vb);
            }
            return 0;
        }

        public static string ExpectedSetupName(string version)
        {
            if (!IsValidStableVersion(version))
            {
                throw new ArgumentException("无效的版本号");
            }
            return "ArkMates-Setup-" + version + ".exe";
        }

        public static InstallerConfig DefaultConfig()
        {
            var cfg = new InstallerConfig();
            cfg.Schema = 1;
            cfg.MinInstallerVersion = "1.0.0";
            cfg.Repo = DefaultRepo;
            cfg.Website = DefaultWebsite;
            cfg.ChecksumsSha512 = new Dictionary<string, string>(StringComparer.Ordinal);
            cfg.Mirrors = new List<MirrorEndpoint>
            {
                new MirrorEndpoint
                {
                    Id = "ghfast",
                    Name = "国内加速线路 1",
                    ReleaseBase = "https://ghfast.top/https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v{version}/"
                },
                new MirrorEndpoint
                {
                    Id = "ghproxy",
                    Name = "国内加速线路 2",
                    ReleaseBase = "https://gh-proxy.com/https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v{version}/"
                },
                new MirrorEndpoint
                {
                    Id = "github",
                    Name = "GitHub 官方直连",
                    ReleaseBase = OfficialReleaseBaseTemplate
                }
            };
            return cfg;
        }

        public static InstallerConfig ParseConfigJson(string json, bool allowHttpForTests)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                throw new InvalidDataException("配置内容为空");
            }
            var serializer = new JavaScriptSerializer();
            var raw = serializer.DeserializeObject(json) as Dictionary<string, object>;
            if (raw == null)
            {
                throw new InvalidDataException("配置 JSON 格式无效");
            }

            int schema = ReadInt(raw, "schema", 0);
            if (schema != 1)
            {
                throw new InvalidDataException("不支持的在线安装配置版本");
            }

            string repo = ReadString(raw, "repo", DefaultRepo).Trim();
            if (!RepoRe.IsMatch(repo) || !string.Equals(repo, DefaultRepo, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("配置中的仓库地址不受信任");
            }

            var cfg = new InstallerConfig();
            cfg.Schema = schema;
            string minVer = ReadString(raw, "minInstallerVersion", "1.0.0").Trim();
            cfg.MinInstallerVersion = IsValidStableVersion(minVer) ? minVer : "1.0.0";
            cfg.Repo = DefaultRepo;
            string rawWebsite = ReadString(raw, "website", DefaultWebsite).Trim();
            cfg.Website = ValidateUrl(rawWebsite, allowHttpForTests) ? rawWebsite : DefaultWebsite;
            string latest = ReadString(raw, "latestVersion", "").Trim();
            if (IsValidStableVersion(latest))
            {
                cfg.LatestVersion = latest;
            }

            cfg.ChecksumsSha512 = new Dictionary<string, string>(StringComparer.Ordinal);
            var rawChecksums = raw.ContainsKey("checksumsSha512") ? raw["checksumsSha512"] as Dictionary<string, object> : null;
            if (rawChecksums != null)
            {
                foreach (var kv in rawChecksums)
                {
                    string val = kv.Value as string;
                    if (IsValidStableVersion(kv.Key) && !string.IsNullOrEmpty(val) && Base64Sha512Re.IsMatch(val.Trim()))
                    {
                        cfg.ChecksumsSha512[kv.Key] = val.Trim();
                    }
                }
            }

            cfg.Mirrors = new List<MirrorEndpoint>();
            var rawMirrors = raw.ContainsKey("mirrors") ? raw["mirrors"] as object[] : null;
            if (rawMirrors != null)
            {
                var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (object item in rawMirrors)
                {
                    var dict = item as Dictionary<string, object>;
                    if (dict == null) continue;
                    string id = ReadString(dict, "id", "").Trim();
                    string name = ReadString(dict, "name", "").Trim();
                    string releaseBase = ReadString(dict, "releaseBase", "").Trim();
                    if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(name) || string.IsNullOrEmpty(releaseBase))
                    {
                        continue;
                    }
                    if (!releaseBase.Contains("{version}"))
                    {
                        continue;
                    }
                    if (!releaseBase.EndsWith("/", StringComparison.Ordinal))
                    {
                        releaseBase += "/";
                    }
                    string sampleUrl = releaseBase.Replace("{version}", "2.1.0");
                    if (!ValidateUrl(sampleUrl, allowHttpForTests))
                    {
                        continue;
                    }
                    if (seenIds.Add(id))
                    {
                        cfg.Mirrors.Add(new MirrorEndpoint
                        {
                            Id = id,
                            Name = name,
                            ReleaseBase = releaseBase
                        });
                    }
                }
            }

            if (cfg.Mirrors.Count == 0)
            {
                throw new InvalidDataException("配置中没有可用的下载线路");
            }
            return cfg;
        }

        private static bool ValidateUrl(string url, bool allowHttpForTests)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri)) return false;
            if (string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase)) return true;
            if (allowHttpForTests && string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase) && uri.IsLoopback)
            {
                return true;
            }
            return false;
        }

        private static string ReadString(Dictionary<string, object> dict, string key, string fallback)
        {
            object value;
            if (dict.TryGetValue(key, out value) && value is string)
            {
                return (string)value;
            }
            return fallback;
        }

        private static int ReadInt(Dictionary<string, object> dict, string key, int fallback)
        {
            object value;
            if (dict.TryGetValue(key, out value) && value != null)
            {
                int parsed;
                if (int.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), out parsed))
                {
                    return parsed;
                }
            }
            return fallback;
        }

        public static async Task<InstallerConfig> LoadConfigAsync(
            HttpClient client,
            string configUrl,
            CancellationToken ct,
            bool allowHttpForTests)
        {
            try
            {
                using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    cts.CancelAfter(TimeSpan.FromSeconds(6));
                    using (var req = new HttpRequestMessage(HttpMethod.Get, configUrl))
                    {
                        req.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
                        using (var res = await client.SendAsync(req, cts.Token).ConfigureAwait(false))
                        {
                            if (res.IsSuccessStatusCode)
                            {
                                string body = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                                return ParseConfigJson(body, allowHttpForTests);
                            }
                        }
                    }
                }
            }
            catch (OperationCanceledException)
            {
                if (ct.IsCancellationRequested) throw;
            }
            catch
            {
                // Fall back to embedded default config below.
            }
            return DefaultConfig();
        }

        public static async Task<string> ResolveLatestVersionAsync(
            InstallerConfig config,
            CancellationToken ct,
            string redirectBaseUrl)
        {
            string latestRedirectUrl = !string.IsNullOrEmpty(redirectBaseUrl)
                ? redirectBaseUrl
                : "https://github.com/" + config.Repo + "/releases/latest";

            var candidateRedirectUrls = new List<string> { latestRedirectUrl };
            if (string.IsNullOrEmpty(redirectBaseUrl))
            {
                foreach (var mirror in config.Mirrors)
                {
                    int idx = mirror.ReleaseBase.IndexOf("https://github.com/", StringComparison.OrdinalIgnoreCase);
                    if (idx > 0)
                    {
                        string prefix = mirror.ReleaseBase.Substring(0, idx);
                        candidateRedirectUrls.Add(prefix + "https://github.com/" + config.Repo + "/releases/latest");
                    }
                }
            }

            foreach (string probeUrl in candidateRedirectUrls)
            {
                ct.ThrowIfCancellationRequested();
                try
                {
                    Uri probeUri;
                    bool isLoopback = Uri.TryCreate(probeUrl, UriKind.Absolute, out probeUri) && probeUri.IsLoopback;
                    using (var handler = new HttpClientHandler { AllowAutoRedirect = false, UseProxy = !isLoopback })
                    using (var client = new HttpClient(handler))
                    using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                    {
                        client.DefaultRequestHeaders.UserAgent.ParseAdd("ArkMates-OnlineInstaller/" + InstallerVersion);
                        cts.CancelAfter(TimeSpan.FromSeconds(8));
                        using (var req = new HttpRequestMessage(HttpMethod.Head, probeUrl))
                        using (var res = await client.SendAsync(req, cts.Token).ConfigureAwait(false))
                        {
                            string loc = res.Headers.Location != null ? res.Headers.Location.ToString() : null;
                            if (!string.IsNullOrEmpty(loc))
                            {
                                Match m = TagLocationRe.Match(loc);
                                if (m.Success && IsValidStableVersion(m.Groups[1].Value))
                                {
                                    return m.Groups[1].Value;
                                }
                            }
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    if (ct.IsCancellationRequested) throw;
                }
                catch
                {
                    // Try next redirect candidate.
                }
            }

            if (IsValidStableVersion(config.LatestVersion))
            {
                return config.LatestVersion;
            }

            if (string.IsNullOrEmpty(redirectBaseUrl))
            {
                using (var client = CreateHttpClient(true))
                using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    cts.CancelAfter(TimeSpan.FromSeconds(10));
                    string apiUrl = "https://api.github.com/repos/" + config.Repo + "/releases/latest";
                    using (var req = new HttpRequestMessage(HttpMethod.Get, apiUrl))
                    {
                        req.Headers.Accept.ParseAdd("application/vnd.github+json");
                        using (var res = await client.SendAsync(req, cts.Token).ConfigureAwait(false))
                        {
                            if (res.IsSuccessStatusCode)
                            {
                                string body = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                                var serializer = new JavaScriptSerializer();
                                var obj = serializer.DeserializeObject(body) as Dictionary<string, object>;
                                string tag = obj != null ? ReadString(obj, "tag_name", "") : "";
                                if (tag.StartsWith("v", StringComparison.Ordinal) && IsValidStableVersion(tag.Substring(1)))
                                {
                                    return tag.Substring(1);
                                }
                            }
                        }
                    }
                }
            }

            throw new InvalidOperationException("暂时无法获取最新正式版版本号，请检查网络连接或代理设置后重试。");
        }

        public static ReleaseManifest ParseLatestYml(string ymlText, string expectedVersion)
        {
            if (string.IsNullOrWhiteSpace(ymlText))
            {
                throw new InvalidDataException("latest.yml 内容为空");
            }
            string version = null;
            string url = null;
            string sha512 = null;
            long size = 0;

            bool inFiles = false;
            int fileCount = 0;
            string[] lines = ymlText.Replace("\r\n", "\n").Split('\n');
            foreach (string rawLine in lines)
            {
                string trimmed = rawLine.Trim();
                if (string.IsNullOrEmpty(trimmed) || trimmed.StartsWith("#", StringComparison.Ordinal))
                {
                    continue;
                }
                if (!rawLine.StartsWith(" ", StringComparison.Ordinal) && !rawLine.StartsWith("\t", StringComparison.Ordinal))
                {
                    inFiles = trimmed.Equals("files:", StringComparison.Ordinal);
                    if (trimmed.StartsWith("version:", StringComparison.Ordinal))
                    {
                        version = UnquoteYaml(trimmed.Substring("version:".Length));
                    }
                    else if (trimmed.StartsWith("path:", StringComparison.Ordinal) && string.IsNullOrEmpty(url))
                    {
                        url = UnquoteYaml(trimmed.Substring("path:".Length));
                    }
                    else if (trimmed.StartsWith("sha512:", StringComparison.Ordinal) && string.IsNullOrEmpty(sha512))
                    {
                        sha512 = UnquoteYaml(trimmed.Substring("sha512:".Length));
                    }
                    continue;
                }

                if (inFiles)
                {
                    if (trimmed.StartsWith("- ", StringComparison.Ordinal))
                    {
                        fileCount++;
                        trimmed = trimmed.Substring(2).Trim();
                    }
                    if (fileCount == 1)
                    {
                        if (trimmed.StartsWith("url:", StringComparison.Ordinal))
                        {
                            url = UnquoteYaml(trimmed.Substring("url:".Length));
                        }
                        else if (trimmed.StartsWith("sha512:", StringComparison.Ordinal))
                        {
                            sha512 = UnquoteYaml(trimmed.Substring("sha512:".Length));
                        }
                        else if (trimmed.StartsWith("size:", StringComparison.Ordinal))
                        {
                            long parsed;
                            if (long.TryParse(UnquoteYaml(trimmed.Substring("size:".Length)), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                            {
                                size = parsed;
                            }
                        }
                    }
                }
            }

            if (!IsValidStableVersion(version))
            {
                throw new InvalidDataException("latest.yml 版本号格式无效");
            }
            if (!string.IsNullOrEmpty(expectedVersion) && !string.Equals(version, expectedVersion, StringComparison.Ordinal))
            {
                throw new InvalidDataException("latest.yml 版本号与目标版本不符");
            }
            string expectedName = ExpectedSetupName(version);
            if (!string.Equals(url, expectedName, StringComparison.Ordinal))
            {
                throw new InvalidDataException("latest.yml 安装包文件名与预期不符");
            }
            if (string.IsNullOrEmpty(sha512) || !Base64Sha512Re.IsMatch(sha512))
            {
                throw new InvalidDataException("latest.yml 缺少有效的 SHA-512 摘要");
            }
            if (size <= 0)
            {
                throw new InvalidDataException("latest.yml 安装包大小无效");
            }

            return new ReleaseManifest
            {
                Version = version,
                FileName = expectedName,
                Sha512Base64 = sha512,
                Size = size
            };
        }

        private static string UnquoteYaml(string raw)
        {
            string s = raw.Trim();
            if (s.Length >= 2 &&
                ((s[0] == '\'' && s[s.Length - 1] == '\'') ||
                 (s[0] == '"' && s[s.Length - 1] == '"')))
            {
                return s.Substring(1, s.Length - 2);
            }
            return s;
        }

        private static async Task<ReleaseManifest> TryFetchSingleManifestAsync(
            HttpClient client,
            string manifestUrl,
            string version,
            CancellationToken ct)
        {
            try
            {
                using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    cts.CancelAfter(TimeSpan.FromSeconds(8));
                    using (var req = new HttpRequestMessage(HttpMethod.Get, manifestUrl))
                    {
                        req.Headers.CacheControl = new CacheControlHeaderValue { NoCache = true };
                        using (var res = await client.SendAsync(req, cts.Token).ConfigureAwait(false))
                        {
                            if (!res.IsSuccessStatusCode) return null;
                            if (IsHtmlResponse(res)) return null;
                            string text = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                            return ParseLatestYml(text, version);
                        }
                    }
                }
            }
            catch (OperationCanceledException)
            {
                if (ct.IsCancellationRequested) throw;
                return null;
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// Fetch latest.yml with defense-in-depth integrity anchoring:
        /// 1. Prefer authoritative direct GitHub Releases latest.yml first (never let a proxy forge SHA-512).
        /// 2. If direct GitHub is blocked, fetch across all mirrors in parallel, verify against any pinned
        ///    website checksum, and reject immediately if any two mirrors disagree on SHA-512 or size.
        /// </summary>
        public static async Task<ReleaseManifest> FetchLatestManifestAsync(
            HttpClient client,
            InstallerConfig config,
            string version,
            CancellationToken ct,
            bool skipOfficialDirectForTests)
        {
            string pinnedSha512 = null;
            if (config.ChecksumsSha512 != null)
            {
                config.ChecksumsSha512.TryGetValue(version, out pinnedSha512);
            }

            // Step 1: Authoritative direct GitHub check first (small ~400-byte file).
            if (!skipOfficialDirectForTests)
            {
                string officialUrl = OfficialReleaseBaseTemplate.Replace("{version}", version) + "latest.yml";
                var official = await TryFetchSingleManifestAsync(client, officialUrl, version, ct).ConfigureAwait(false);
                if (official != null)
                {
                    if (!string.IsNullOrEmpty(pinnedSha512) &&
                        !string.Equals(official.Sha512Base64, pinnedSha512, StringComparison.Ordinal))
                    {
                        throw new InvalidDataException("官方校验清单与官网记录的 SHA-512 不一致，已中止安装");
                    }
                    official.Authoritative = true;
                    return official;
                }
            }

            // Step 2: Direct GitHub unreachable -> cross-verify across all configured mirrors.
            var fetchTasks = new List<Task<ReleaseManifest>>();
            foreach (var mirror in config.Mirrors)
            {
                fetchTasks.Add(TryFetchSingleManifestAsync(client, mirror.BuildUrl(version, "latest.yml"), version, ct));
            }
            ReleaseManifest[] results = await Task.WhenAll(fetchTasks).ConfigureAwait(false);

            ReleaseManifest agreed = null;
            int validCount = 0;
            foreach (var item in results)
            {
                if (item == null) continue;
                if (!string.IsNullOrEmpty(pinnedSha512) &&
                    !string.Equals(item.Sha512Base64, pinnedSha512, StringComparison.Ordinal))
                {
                    throw new InvalidDataException("镜像返回的 latest.yml 与官网校验摘要不一致，已中止安装");
                }
                if (agreed == null)
                {
                    agreed = item;
                }
                else if (!string.Equals(agreed.Sha512Base64, item.Sha512Base64, StringComparison.Ordinal) ||
                         agreed.Size != item.Size)
                {
                    throw new InvalidDataException("不同下载线路返回了不一致的 SHA-512 校验清单，疑似镜像异常，已中止安装");
                }
                validCount++;
            }

            if (agreed == null)
            {
                throw new InvalidOperationException("无法从任何下载线路获取有效的版本校验清单 (latest.yml)");
            }
            agreed.Authoritative = !string.IsNullOrEmpty(pinnedSha512) || validCount >= 2;
            return agreed;
        }

        private static bool IsHtmlResponse(HttpResponseMessage res)
        {
            if (res == null || res.Content == null || res.Content.Headers == null || res.Content.Headers.ContentType == null)
            {
                return false;
            }
            string media = res.Content.Headers.ContentType.MediaType;
            return !string.IsNullOrEmpty(media) && media.IndexOf("html", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        public static async Task<List<MirrorEndpoint>> ProbeMirrorsAsync(
            HttpClient client,
            List<MirrorEndpoint> mirrors,
            ReleaseManifest manifest,
            CancellationToken ct)
        {
            var tasks = new List<Task<MirrorEndpoint>>();
            foreach (var m in mirrors)
            {
                var endpoint = new MirrorEndpoint
                {
                    Id = m.Id,
                    Name = m.Name,
                    ReleaseBase = m.ReleaseBase,
                    LatencyMs = long.MaxValue,
                    BytesPerSecond = 0,
                    Reachable = false
                };
                tasks.Add(ProbeSingleMirrorAsync(client, endpoint, manifest, ct));
            }
            MirrorEndpoint[] results = await Task.WhenAll(tasks).ConfigureAwait(false);
            var ranked = new List<MirrorEndpoint>(results);
            ranked.Sort(delegate(MirrorEndpoint a, MirrorEndpoint b)
            {
                if (a.Reachable != b.Reachable) return a.Reachable ? -1 : 1;
                if (a.Reachable)
                {
                    int speedCmp = b.BytesPerSecond.CompareTo(a.BytesPerSecond);
                    if (speedCmp != 0) return speedCmp;
                    return a.LatencyMs.CompareTo(b.LatencyMs);
                }
                return 0;
            });
            return ranked;
        }

        private static async Task<MirrorEndpoint> ProbeSingleMirrorAsync(
            HttpClient client,
            MirrorEndpoint mirror,
            ReleaseManifest manifest,
            CancellationToken ct)
        {
            string url = mirror.BuildUrl(manifest.Version, manifest.FileName);
            long probeEnd = Math.Min(65535L, Math.Max(0L, manifest.Size - 1));
            var sw = Stopwatch.StartNew();
            try
            {
                using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                {
                    cts.CancelAfter(TimeSpan.FromSeconds(4));
                    using (var req = new HttpRequestMessage(HttpMethod.Get, url))
                    {
                        req.Headers.Range = new RangeHeaderValue(0, probeEnd);
                        using (var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token).ConfigureAwait(false))
                        {
                            if (!res.IsSuccessStatusCode || IsHtmlResponse(res)) return mirror;

                            // Reject mirrors serving wrong-sized responses or HTML error pages.
                            if (res.StatusCode == HttpStatusCode.PartialContent)
                            {
                                if (res.Content.Headers.ContentRange != null &&
                                    res.Content.Headers.ContentRange.Length.HasValue &&
                                    res.Content.Headers.ContentRange.Length.Value != manifest.Size)
                                {
                                    return mirror;
                                }
                            }
                            else if (res.StatusCode == HttpStatusCode.OK)
                            {
                                if (res.Content.Headers.ContentLength.HasValue &&
                                    res.Content.Headers.ContentLength.Value != manifest.Size)
                                {
                                    return mirror;
                                }
                            }
                            else
                            {
                                return mirror;
                            }

                            mirror.LatencyMs = Math.Max(1, sw.ElapsedMilliseconds);
                            long bytesRead = 0;

                            // On .NET Framework 4.8, ConnectStream.ReadAsync ignores CancellationToken;
                            // disposing the response on cancellation forces the underlying socket closed immediately.
                            using (cts.Token.Register(delegate { try { res.Dispose(); } catch { } }))
                            using (var stream = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
                            {
                                byte[] buf = new byte[16384];
                                while (bytesRead < probeEnd + 1)
                                {
                                    int want = (int)Math.Min(buf.Length, (probeEnd + 1) - bytesRead);
                                    int n = await ReadChunkWithTimeoutAsync(stream, buf, want, TimeSpan.FromSeconds(3), res, cts.Token).ConfigureAwait(false);
                                    if (n <= 0) break;
                                    bytesRead += n;
                                }
                            }
                            sw.Stop();
                            double sec = Math.Max(0.01, sw.Elapsed.TotalSeconds);
                            mirror.BytesPerSecond = bytesRead / sec;
                            mirror.Reachable = bytesRead > 0;
                        }
                    }
                }
            }
            catch
            {
                mirror.Reachable = false;
            }
            return mirror;
        }

        public static async Task<string> DownloadWithResumeAsync(
            HttpClient client,
            List<MirrorEndpoint> mirrors,
            ReleaseManifest manifest,
            string tempDir,
            Action<DownloadProgressInfo> onProgress,
            Func<CancellationToken> getSwitchToken,
            CancellationToken ct)
        {
            if (mirrors == null || mirrors.Count == 0)
            {
                throw new InvalidOperationException("没有可用的下载线路");
            }

            Directory.CreateDirectory(tempDir);
            string partPath = Path.Combine(tempDir, manifest.FileName + ".part");
            string metaPath = Path.Combine(tempDir, manifest.FileName + ".meta");
            string finalPath = Path.Combine(tempDir, manifest.FileName);

            if (File.Exists(finalPath) && new FileInfo(finalPath).Length == manifest.Size)
            {
                if (VerifySha512(finalPath, manifest.Sha512Base64, manifest.Size))
                {
                    if (onProgress != null)
                    {
                        onProgress(new DownloadProgressInfo
                        {
                            Transferred = manifest.Size,
                            Total = manifest.Size,
                            BytesPerSecond = 0,
                            Percent = 100,
                            EtaSeconds = 0,
                            MirrorName = "本地已校验缓存",
                            MirrorId = "cache"
                        });
                    }
                    return finalPath;
                }
                SafeDeleteFile(finalPath);
            }

            string expectedMeta = manifest.Version + "|" + manifest.Size.ToString(CultureInfo.InvariantCulture) + "|" + manifest.Sha512Base64;
            if (!File.Exists(metaPath) || !string.Equals(ReadAllTextSafe(metaPath).Trim(), expectedMeta, StringComparison.Ordinal))
            {
                SafeDeleteFile(partPath);
                File.WriteAllText(metaPath, expectedMeta, Encoding.UTF8);
            }

            int maxErrorAttempts = Math.Max(2, mirrors.Count * 2);
            int maxUserSwitches = 20;
            int errorAttempts = 0;
            int userSwitches = 0;
            int mirrorIndex = 0;
            Exception lastError = null;

            while (errorAttempts < maxErrorAttempts && userSwitches < maxUserSwitches)
            {
                ct.ThrowIfCancellationRequested();
                MirrorEndpoint mirror = mirrors[mirrorIndex % mirrors.Count];
                mirrorIndex++;

                long existingOffset = 0;
                if (File.Exists(partPath))
                {
                    existingOffset = new FileInfo(partPath).Length;
                    if (existingOffset > manifest.Size)
                    {
                        SafeDeleteFile(partPath);
                        existingOffset = 0;
                    }
                    else if (existingOffset == manifest.Size)
                    {
                        break;
                    }
                }

                CancellationToken switchToken = getSwitchToken != null ? getSwitchToken() : CancellationToken.None;
                using (var attemptCts = CancellationTokenSource.CreateLinkedTokenSource(ct, switchToken))
                {
                    try
                    {
                        string url = mirror.BuildUrl(manifest.Version, manifest.FileName);
                        using (var req = new HttpRequestMessage(HttpMethod.Get, url))
                        {
                            if (existingOffset > 0)
                            {
                                req.Headers.Range = new RangeHeaderValue(existingOffset, null);
                            }
                            using (var headerCts = CancellationTokenSource.CreateLinkedTokenSource(attemptCts.Token))
                            {
                                headerCts.CancelAfter(TimeSpan.FromSeconds(15));
                                using (var res = await client.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, headerCts.Token).ConfigureAwait(false))
                                {
                                    if (res.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable && existingOffset == manifest.Size)
                                    {
                                        break;
                                    }
                                    if (!res.IsSuccessStatusCode || IsHtmlResponse(res))
                                    {
                                        lastError = new HttpRequestException(mirror.Name + " 返回无效响应 (HTTP " + (int)res.StatusCode + ")");
                                        errorAttempts++;
                                        continue;
                                    }

                                    bool appendMode = false;
                                    if (existingOffset > 0)
                                    {
                                        if (res.StatusCode == HttpStatusCode.PartialContent &&
                                            res.Content.Headers.ContentRange != null &&
                                            res.Content.Headers.ContentRange.From.HasValue &&
                                            res.Content.Headers.ContentRange.From.Value == existingOffset &&
                                            (!res.Content.Headers.ContentRange.Length.HasValue || res.Content.Headers.ContentRange.Length.Value == manifest.Size))
                                        {
                                            appendMode = true;
                                        }
                                        else if (res.StatusCode == HttpStatusCode.OK &&
                                            (!res.Content.Headers.ContentLength.HasValue || res.Content.Headers.ContentLength.Value == manifest.Size))
                                        {
                                            // Mirror ignored Range header -> safely restart from byte 0.
                                            existingOffset = 0;
                                            appendMode = false;
                                        }
                                        else
                                        {
                                            lastError = new InvalidDataException(mirror.Name + " 返回的断点或文件大小与校验清单不符");
                                            errorAttempts++;
                                            continue;
                                        }
                                    }
                                    else
                                    {
                                        if (res.StatusCode != HttpStatusCode.OK ||
                                            (res.Content.Headers.ContentLength.HasValue && res.Content.Headers.ContentLength.Value != manifest.Size))
                                        {
                                            lastError = new InvalidDataException(mirror.Name + " 返回的文件大小与校验清单不符");
                                            errorAttempts++;
                                            continue;
                                        }
                                    }

                                    long transferred = existingOffset;
                                    long sessionBytes = 0;
                                    var sessionWatch = Stopwatch.StartNew();
                                    var emitWatch = Stopwatch.StartNew();

                                    EmitProgress(onProgress, transferred, manifest.Size, 0, mirror);

                                    using (attemptCts.Token.Register(delegate { try { res.Dispose(); } catch { } }))
                                    using (var stream = await res.Content.ReadAsStreamAsync().ConfigureAwait(false))
                                    using (var fs = new FileStream(partPath, appendMode ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None, 65536, true))
                                    {
                                        byte[] buffer = new byte[65536];
                                        while (transferred < manifest.Size)
                                        {
                                            attemptCts.Token.ThrowIfCancellationRequested();
                                            int read = await ReadChunkWithTimeoutAsync(stream, buffer, buffer.Length, TimeSpan.FromSeconds(12), res, attemptCts.Token).ConfigureAwait(false);
                                            if (read <= 0)
                                            {
                                                break;
                                            }
                                            if (transferred + read > manifest.Size)
                                            {
                                                throw new InvalidDataException("下载数据大小超过校验清单声明");
                                            }
                                            await fs.WriteAsync(buffer, 0, read, ct).ConfigureAwait(false);
                                            transferred += read;
                                            sessionBytes += read;

                                            if (emitWatch.ElapsedMilliseconds >= 200 || transferred == manifest.Size)
                                            {
                                                emitWatch.Restart();
                                                double speed = sessionBytes / Math.Max(0.1, sessionWatch.Elapsed.TotalSeconds);
                                                EmitProgress(onProgress, transferred, manifest.Size, speed, mirror);
                                            }
                                        }
                                        await fs.FlushAsync(ct).ConfigureAwait(false);
                                    }

                                    if (transferred == manifest.Size)
                                    {
                                        break;
                                    }
                                    lastError = new IOException(mirror.Name + " 传输提前中断，已自动切换下一线路续传");
                                    errorAttempts++;
                                }
                            }
                        }
                    }
                    catch (OperationCanceledException)
                    {
                        if (ct.IsCancellationRequested) throw;
                        if (switchToken.IsCancellationRequested)
                        {
                            userSwitches++;
                            lastError = new InvalidOperationException("已切换下载线路");
                            continue;
                        }
                        lastError = new TimeoutException(mirror.Name + " 响应超时，已自动切换线路");
                        errorAttempts++;
                    }
                    catch (Exception ex)
                    {
                        if (ct.IsCancellationRequested) throw new OperationCanceledException(ct);
                        if (switchToken.IsCancellationRequested)
                        {
                            userSwitches++;
                            lastError = new InvalidOperationException("已切换下载线路");
                            continue;
                        }
                        lastError = ex;
                        errorAttempts++;
                    }
                }
            }

            if (!File.Exists(partPath) || new FileInfo(partPath).Length != manifest.Size)
            {
                throw new InvalidOperationException(
                    "所有下载线路均未完成传输" + (lastError != null ? "（" + lastError.Message + "）" : "") + "，请重试或前往官网下载完整安装包。");
            }

            if (!VerifySha512(partPath, manifest.Sha512Base64, manifest.Size))
            {
                SafeDeleteFile(partPath);
                SafeDeleteFile(metaPath);
                throw new InvalidDataException("安装包 SHA-512 完整性校验未通过，已自动删除损坏文件，请重新下载。");
            }

            SafeDeleteFile(finalPath);
            File.Move(partPath, finalPath);
            SafeDeleteFile(metaPath);
            return finalPath;
        }

        private static async Task<int> ReadChunkWithTimeoutAsync(
            Stream stream,
            byte[] buffer,
            int count,
            TimeSpan timeout,
            HttpResponseMessage responseToAbort,
            CancellationToken ct)
        {
            using (var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                var readTask = stream.ReadAsync(buffer, 0, count, timeoutCts.Token);
                var delayTask = Task.Delay(timeout, timeoutCts.Token);
                Task completed = await Task.WhenAny(readTask, delayTask).ConfigureAwait(false);
                if (completed == delayTask)
                {
                    timeoutCts.Cancel();
                    try { if (responseToAbort != null) responseToAbort.Dispose(); } catch { }
                    ct.ThrowIfCancellationRequested();
                    throw new TimeoutException("下载通道停滞超时");
                }
                timeoutCts.Cancel();
                return await readTask.ConfigureAwait(false);
            }
        }

        private static void EmitProgress(Action<DownloadProgressInfo> onProgress, long transferred, long total, double bytesPerSecond, MirrorEndpoint mirror)
        {
            if (onProgress == null) return;
            int percent = total > 0 ? (int)Math.Min(100, Math.Max(0, (transferred * 100L) / total)) : 0;
            int eta = bytesPerSecond > 1 && total > transferred
                ? (int)Math.Ceiling((total - transferred) / bytesPerSecond)
                : 0;
            onProgress(new DownloadProgressInfo
            {
                Transferred = transferred,
                Total = total,
                BytesPerSecond = bytesPerSecond,
                Percent = percent,
                EtaSeconds = eta,
                MirrorName = mirror.Name,
                MirrorId = mirror.Id
            });
        }

        public static bool VerifySha512(string filePath, string expectedBase64, long expectedSize)
        {
            if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return false;
            if (expectedSize > 0 && new FileInfo(filePath).Length != expectedSize) return false;
            if (string.IsNullOrEmpty(expectedBase64) || !Base64Sha512Re.IsMatch(expectedBase64)) return false;

            byte[] expectedBytes;
            try
            {
                expectedBytes = Convert.FromBase64String(expectedBase64);
            }
            catch
            {
                return false;
            }
            byte[] actualBytes;
            using (var sha = SHA512.Create())
            using (var fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536))
            {
                actualBytes = sha.ComputeHash(fs);
            }
            if (actualBytes.Length != expectedBytes.Length) return false;
            int diff = 0;
            for (int i = 0; i < actualBytes.Length; i++)
            {
                diff |= actualBytes[i] ^ expectedBytes[i];
            }
            return diff == 0;
        }

        public static string DefaultInstallDir()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(localAppData, "Programs", "ArkMates");
        }

        public static ExistingInstall DetectExistingInstall()
        {
            string[] uninstallPaths =
            {
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall",
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
            };
            RegistryKey[] roots = { Registry.CurrentUser, Registry.LocalMachine };

            foreach (var root in roots)
            {
                bool isPerMachine = (root == Registry.LocalMachine);
                foreach (var subPath in uninstallPaths)
                {
                    try
                    {
                        using (var parent = root.OpenSubKey(subPath))
                        {
                            if (parent == null) continue;
                            foreach (string keyName in parent.GetSubKeyNames())
                            {
                                using (var sub = parent.OpenSubKey(keyName))
                                {
                                    if (sub == null) continue;
                                    string displayName = sub.GetValue("DisplayName") as string;
                                    bool nameMatches = !string.IsNullOrEmpty(displayName) &&
                                        (string.Equals(displayName, "ArkMates", StringComparison.OrdinalIgnoreCase) ||
                                         displayName.StartsWith("ArkMates ", StringComparison.OrdinalIgnoreCase));
                                    if (!nameMatches &&
                                        keyName.IndexOf("com.shangguanpeiyin.arkmates", StringComparison.OrdinalIgnoreCase) < 0)
                                    {
                                        continue;
                                    }
                                    string location = sub.GetValue("InstallLocation") as string;
                                    if (string.IsNullOrWhiteSpace(location))
                                    {
                                        string uninstallStr = sub.GetValue("UninstallString") as string;
                                        if (!string.IsNullOrWhiteSpace(uninstallStr))
                                        {
                                            string cleaned = uninstallStr.Trim().Trim('"');
                                            int exeIdx = cleaned.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
                                            if (exeIdx > 0)
                                            {
                                                location = Path.GetDirectoryName(cleaned.Substring(0, exeIdx + 4));
                                            }
                                        }
                                    }
                                    if (!string.IsNullOrWhiteSpace(location))
                                    {
                                        string norm = location.Trim().Trim('"').TrimEnd('\\');
                                        if (Directory.Exists(norm) &&
                                            (File.Exists(Path.Combine(norm, "ArkMates.exe")) ||
                                             File.Exists(Path.Combine(norm, "Uninstall ArkMates.exe"))))
                                        {
                                            string ver = sub.GetValue("DisplayVersion") as string;
                                            if (string.IsNullOrWhiteSpace(ver) && !string.IsNullOrEmpty(displayName) &&
                                                displayName.StartsWith("ArkMates ", StringComparison.OrdinalIgnoreCase))
                                            {
                                                string candidate = displayName.Substring("ArkMates ".Length).Trim();
                                                if (IsValidStableVersion(candidate)) ver = candidate;
                                            }
                                            return new ExistingInstall
                                            {
                                                InstallDir = norm,
                                                Version = ver,
                                                IsPerMachine = isPerMachine
                                            };
                                        }
                                    }
                                }
                            }
                        }
                    }
                    catch
                    {
                        // Ignore inaccessible registry hives.
                    }
                }
            }

            string userDir = DefaultInstallDir();
            if (Directory.Exists(userDir) &&
                (File.Exists(Path.Combine(userDir, "ArkMates.exe")) ||
                 File.Exists(Path.Combine(userDir, "Uninstall ArkMates.exe"))))
            {
                return new ExistingInstall { InstallDir = userDir, Version = null, IsPerMachine = false };
            }

            string machineDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "ArkMates");
            if (Directory.Exists(machineDir) &&
                (File.Exists(Path.Combine(machineDir, "ArkMates.exe")) ||
                 File.Exists(Path.Combine(machineDir, "Uninstall ArkMates.exe"))))
            {
                return new ExistingInstall { InstallDir = machineDir, Version = null, IsPerMachine = true };
            }
            return null;
        }

        public static string NormalizeAndValidateInstallDir(string rawPath)
        {
            if (string.IsNullOrWhiteSpace(rawPath))
            {
                throw new ArgumentException("请选择有效的安装目录");
            }
            string trimmed = rawPath.Trim().Trim('"');
            if (trimmed.IndexOf('"') >= 0 || trimmed.IndexOf('\r') >= 0 || trimmed.IndexOf('\n') >= 0 || trimmed.IndexOf('\0') >= 0)
            {
                throw new ArgumentException("安装路径包含非法字符");
            }
            if (!Path.IsPathRooted(trimmed) || !Regex.IsMatch(trimmed, @"^[A-Za-z]:\\"))
            {
                throw new ArgumentException("安装路径必须是包含盘符的绝对路径（例如 D:\\ArkMates）");
            }
            string full = Path.GetFullPath(trimmed);
            string root = Path.GetPathRoot(full);
            if (string.IsNullOrEmpty(root) || !Directory.Exists(root))
            {
                throw new ArgumentException("所选磁盘驱动器不存在，请重新选择安装目录");
            }
            if (string.Equals(full.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("请不要直接安装到磁盘根目录，请选择子文件夹（例如 D:\\ArkMates）");
            }
            return full.TrimEnd('\\');
        }

        /// <summary>
        /// Build NSIS silent install arguments. Per NSIS specification, /D= MUST be the last
        /// parameter and MUST NOT enclose the path in quotes even when spaces are present.
        /// </summary>
        public static string BuildNsisSilentArguments(string installDir, bool allUsers)
        {
            string normalized = NormalizeAndValidateInstallDir(installDir);
            return (allUsers ? "/S /allusers /D=" : "/S /D=") + normalized;
        }

        public static string BuildNsisSilentArguments(string installDir)
        {
            return BuildNsisSilentArguments(installDir, false);
        }

        public static bool CanWriteDirectory(string targetDir)
        {
            try
            {
                string probeDir = targetDir;
                while (!string.IsNullOrEmpty(probeDir) && !Directory.Exists(probeDir))
                {
                    probeDir = Path.GetDirectoryName(probeDir);
                }
                if (string.IsNullOrEmpty(probeDir) || !Directory.Exists(probeDir))
                {
                    return false;
                }
                string probeFile = Path.Combine(probeDir, ".arkmates-write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probeFile, "ok");
                File.Delete(probeFile);
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static Task RunNsisInstallerAsync(string setupExePath, string installDir, ExistingInstall existing, CancellationToken ct)
        {
            string normalizedDir = NormalizeAndValidateInstallDir(installDir);
            bool upgradingPerMachine = existing != null && existing.IsPerMachine &&
                string.Equals(existing.InstallDir.TrimEnd('\\'), normalizedDir, StringComparison.OrdinalIgnoreCase);
            bool needsElevation = upgradingPerMachine || !CanWriteDirectory(normalizedDir);
            string args = BuildNsisSilentArguments(normalizedDir, needsElevation);

            return Task.Run(delegate
            {
                ct.ThrowIfCancellationRequested();
                var psi = new ProcessStartInfo
                {
                    FileName = setupExePath,
                    Arguments = args,
                    UseShellExecute = needsElevation,
                    CreateNoWindow = !needsElevation,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                if (needsElevation)
                {
                    psi.Verb = "runas";
                }

                using (var proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        throw new InvalidOperationException("无法启动安装程序");
                    }
                    proc.WaitForExit();
                    if (proc.ExitCode != 0)
                    {
                        throw new InvalidOperationException("安装程序退出码异常：" + proc.ExitCode);
                    }
                }

                string appExe = Path.Combine(normalizedDir, "ArkMates.exe");
                if (!File.Exists(appExe))
                {
                    throw new FileNotFoundException("安装完成但未在目标目录找到 ArkMates.exe", appExe);
                }
            }, ct);
        }

        public static void LaunchInstalledApp(string installDir)
        {
            string appExe = Path.Combine(NormalizeAndValidateInstallDir(installDir), "ArkMates.exe");
            if (!File.Exists(appExe)) return;
            Process.Start(new ProcessStartInfo
            {
                FileName = appExe,
                WorkingDirectory = Path.GetDirectoryName(appExe),
                UseShellExecute = true
            });
        }

        public static void CleanupTempDirectory(string tempDir)
        {
            try
            {
                if (!string.IsNullOrEmpty(tempDir) && Directory.Exists(tempDir))
                {
                    Directory.Delete(tempDir, true);
                }
            }
            catch
            {
                // Ignore transient file locks during cleanup.
            }
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 0) return "0 B";
            if (bytes < 1024) return bytes + " B";
            if (bytes < 1024L * 1024L) return (bytes / 1024.0).ToString("0.0", CultureInfo.InvariantCulture) + " KiB";
            return (bytes / (1024.0 * 1024.0)).ToString("0.0", CultureInfo.InvariantCulture) + " MiB";
        }

        public static HttpClient CreateHttpClient(bool useProxy)
        {
            var handler = new HttpClientHandler
            {
                AllowAutoRedirect = true,
                UseProxy = useProxy,
                AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
            };
            var client = new HttpClient(handler);
            client.Timeout = Timeout.InfiniteTimeSpan;
            client.DefaultRequestHeaders.UserAgent.ParseAdd("ArkMates-OnlineInstaller/" + InstallerVersion);
            return client;
        }

        public static HttpClient CreateHttpClient()
        {
            return CreateHttpClient(true);
        }

        private static string ReadAllTextSafe(string path)
        {
            try { return File.ReadAllText(path, Encoding.UTF8); }
            catch { return ""; }
        }

        private static void SafeDeleteFile(string path)
        {
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch
            {
                // Ignore cleanup error.
            }
        }
    }
}
