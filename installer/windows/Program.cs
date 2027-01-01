using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("ArkMates Online Installer")]
[assembly: AssemblyDescription("ArkMates 轻量在线安装器 — 自动获取并安装最新正式版")]
[assembly: AssemblyProduct("ArkMates")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace ArkMates.OnlineInstaller
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            InstallerCore.ConfigureNetworkDefaults();

            if (args != null && args.Length > 0 && string.Equals(args[0], "--self-test", StringComparison.OrdinalIgnoreCase))
            {
                string serverBase = args.Length > 1 ? args[1] : null;
                return RunSelfTest(serverBase);
            }

            bool createdNew;
            using (var mutex = new Mutex(true, @"Local\ArkMatesOnlineInstallerSingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show("ArkMates 在线安装器已在运行中。", "ArkMates 在线安装器", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm());
                GC.KeepAlive(mutex);
                return 0;
            }
        }

        private static int RunSelfTest(string serverBase)
        {
            try
            {
                // 1. Version & NSIS argument safety checks.
                Assert(InstallerCore.IsValidStableVersion("2.1.0"), "valid version failed");
                Assert(!InstallerCore.IsValidStableVersion("2.1.0-beta.1"), "prerelease should be rejected");
                Assert(!InstallerCore.IsValidStableVersion("../2.1.0"), "traversal should be rejected");
                Assert(InstallerCore.CompareStableVersions("1.0.0", "1.0.1") < 0, "version compare failed");
                Assert(InstallerCore.CompareStableVersions("1.1.0", "1.0.9") > 0, "version compare failed");

                string systemDrive = Path.GetPathRoot(Environment.SystemDirectory);
                string sampleSpaceDir = Path.Combine(systemDrive, "Program Files", "ArkMates") + "\\";
                string expectedSpaceDir = Path.Combine(systemDrive, "Program Files", "ArkMates");
                Assert(InstallerCore.BuildNsisSilentArguments(sampleSpaceDir, false) == "/S /D=" + expectedSpaceDir, "NSIS per-user /D= mismatch");
                Assert(InstallerCore.BuildNsisSilentArguments(sampleSpaceDir, true) == "/S /allusers /D=" + expectedSpaceDir, "NSIS allusers /D= mismatch");

                AssertThrows(delegate { InstallerCore.BuildNsisSilentArguments(systemDrive); }, "root dir must be rejected");
                AssertThrows(delegate { InstallerCore.BuildNsisSilentArguments("relative\\ArkMates"); }, "relative path must be rejected");
                string missingDrive = null;
                for (char d = 'Z'; d >= 'D'; d--)
                {
                    if (!Directory.Exists(d + ":\\")) { missingDrive = d + ":\\NonExistentDriveCheck\\ArkMates"; break; }
                }
                if (missingDrive != null)
                {
                    AssertThrows(delegate { InstallerCore.BuildNsisSilentArguments(missingDrive); }, "missing drive must be rejected");
                }
                AssertThrows(delegate { InstallerCore.BuildNsisSilentArguments(Path.Combine(systemDrive, "bad\"quote")); }, "quote in path must be rejected");

                // 2. Config JSON validation (repo pinning & HTTPS enforcement).
                var parsedCfg = InstallerCore.ParseConfigJson(
                    "{\"schema\":1,\"repo\":\"ShangGuanPeiYin/ArkMates\",\"mirrors\":[{\"id\":\"m1\",\"name\":\"M1\",\"releaseBase\":\"https://example.com/v{version}/\"},{\"id\":\"bad\",\"name\":\"Bad\",\"releaseBase\":\"http://insecure.example.com/v{version}/\"}]}",
                    false);
                Assert(parsedCfg.Mirrors.Count == 1 && parsedCfg.Mirrors[0].BuildUrl("2.1.0", "latest.yml") == "https://example.com/v2.1.0/latest.yml", "config parse failed");
                AssertThrows(delegate { InstallerCore.ParseConfigJson("{\"schema\":2,\"mirrors\":[]}", false); }, "invalid schema must throw");
                AssertThrows(delegate { InstallerCore.ParseConfigJson("{\"schema\":1,\"repo\":\"evil/repo\",\"mirrors\":[{\"id\":\"m1\",\"name\":\"M1\",\"releaseBase\":\"https://example.com/v{version}/\"}]}", false); }, "untrusted repo must throw");

                // 3. latest.yml parsing & SHA-512 validation.
                byte[] samplePayload = Encoding.UTF8.GetBytes("ArkMates-sample-installer-payload-0123456789");
                string sampleSha512;
                using (var sha = SHA512.Create()) { sampleSha512 = Convert.ToBase64String(sha.ComputeHash(samplePayload)); }
                string sampleYml =
                    "version: 2.1.0\n" +
                    "files:\n" +
                    "  - url: ArkMates-Setup-2.1.0.exe\n" +
                    "    sha512: " + sampleSha512 + "\n" +
                    "    size: " + samplePayload.Length + "\n";
                var manifest = InstallerCore.ParseLatestYml(sampleYml, "2.1.0");
                Assert(manifest.Version == "2.1.0" && manifest.Size == samplePayload.Length && manifest.Sha512Base64 == sampleSha512, "latest.yml parse failed");
                AssertThrows(delegate { InstallerCore.ParseLatestYml(sampleYml, "2.1.1"); }, "version mismatch must throw");

                // 4. Live loopback HTTP e2e tests.
                if (!string.IsNullOrEmpty(serverBase))
                {
                    string baseUrl = serverBase.TrimEnd('/');
                    string tempDir = Path.Combine(Path.GetTempPath(), "arkmates-selftest-" + Guid.NewGuid().ToString("N"));
                    try
                    {
                        using (var client = InstallerCore.CreateHttpClient(false))
                        {
                            // 4a. Config fallback on 404 returns DefaultConfig.
                            var fallbackCfg = InstallerCore.LoadConfigAsync(client, baseUrl + "/missing-config.json", CancellationToken.None, true).GetAwaiter().GetResult();
                            Assert(fallbackCfg.Mirrors.Count == 3, "fallback config must load 3 defaults");

                            // 4b. Load test config, resolve 302 version, fetch consensus latest.yml.
                            var cfg = InstallerCore.LoadConfigAsync(client, baseUrl + "/installer-config.json", CancellationToken.None, true).GetAwaiter().GetResult();
                            Assert(cfg.Mirrors.Count == 5, "expected 5 test mirrors");

                            string ver = InstallerCore.ResolveLatestVersionAsync(cfg, CancellationToken.None, baseUrl + "/releases/latest").GetAwaiter().GetResult();
                            Assert(ver == "2.1.0", "expected 302 resolved version 2.1.0, got " + ver);

                            var liveManifest = InstallerCore.FetchLatestManifestAsync(client, cfg, ver, CancellationToken.None, true).GetAwaiter().GetResult();
                            Assert(liveManifest.Version == "2.1.0" && liveManifest.Authoritative, "consensus manifest failed");

                            // 4c. ProbeMirrorsAsync must NOT hang on stalled mirror & must reject HTML mirror.
                            var probed = InstallerCore.ProbeMirrorsAsync(client, cfg.Mirrors, liveManifest, CancellationToken.None).GetAwaiter().GetResult();
                            Assert(probed.Count == 5, "probed mirror count mismatch");
                            var stallResult = probed.Find(delegate(MirrorEndpoint m) { return m.Id == "stall"; });
                            var htmlResult = probed.Find(delegate(MirrorEndpoint m) { return m.Id == "html"; });
                            Assert(stallResult != null && !stallResult.Reachable, "stalled mirror must time out as unreachable");
                            Assert(htmlResult != null && !htmlResult.Reachable, "HTML error mirror must be rejected as unreachable");

                            // 4d. DownloadWithResumeAsync: HTML mirror rejected cleanly -> Mirror 1 drops at 50% -> Mirror 2 resumes via 206 -> SHA-512 passes.
                            var orderedForResume = new List<MirrorEndpoint>
                            {
                                cfg.Mirrors.Find(delegate(MirrorEndpoint m) { return m.Id == "html"; }),
                                cfg.Mirrors.Find(delegate(MirrorEndpoint m) { return m.Id == "m1"; }),
                                cfg.Mirrors.Find(delegate(MirrorEndpoint m) { return m.Id == "m2"; })
                            };
                            string downloaded = InstallerCore.DownloadWithResumeAsync(
                                client,
                                orderedForResume,
                                liveManifest,
                                Path.Combine(tempDir, "resume"),
                                null,
                                null,
                                CancellationToken.None).GetAwaiter().GetResult();
                            Assert(File.Exists(downloaded), "downloaded file missing");
                            Assert(InstallerCore.VerifySha512(downloaded, liveManifest.Sha512Base64, liveManifest.Size), "SHA-512 verify failed");

                            // 4e. Mirror ignoring Range (returns 200 OK on resume) cleanly restarts from 0 and passes SHA-512.
                            var noRangeMirrors = new List<MirrorEndpoint>
                            {
                                cfg.Mirrors.Find(delegate(MirrorEndpoint m) { return m.Id == "m1"; }),
                                cfg.Mirrors.Find(delegate(MirrorEndpoint m) { return m.Id == "norange"; })
                            };
                            string downloadedNoRange = InstallerCore.DownloadWithResumeAsync(
                                client,
                                noRangeMirrors,
                                liveManifest,
                                Path.Combine(tempDir, "norange"),
                                null,
                                null,
                                CancellationToken.None).GetAwaiter().GetResult();
                            Assert(InstallerCore.VerifySha512(downloadedNoRange, liveManifest.Sha512Base64, liveManifest.Size), "no-range fallback SHA-512 verify failed");

                            // 4f. Tampered SHA-512 fails and deletes corrupt .part.
                            var badManifest = new ReleaseManifest
                            {
                                Version = liveManifest.Version,
                                FileName = liveManifest.FileName,
                                Size = liveManifest.Size,
                                Sha512Base64 = Convert.ToBase64String(new byte[64])
                            };
                            string badDir = Path.Combine(tempDir, "bad");
                            AssertThrows(delegate
                            {
                                InstallerCore.DownloadWithResumeAsync(client, orderedForResume, badManifest, badDir, null, null, CancellationToken.None).GetAwaiter().GetResult();
                            }, "tampered sha512 must fail");
                            Assert(!File.Exists(Path.Combine(badDir, badManifest.FileName + ".part")), "corrupt part must be removed");

                            // 4g. Conflicting latest.yml SHA-512 across mirrors must fail closed.
                            var conflictCfg = InstallerCore.ParseConfigJson(
                                "{\"schema\":1,\"repo\":\"ShangGuanPeiYin/ArkMates\",\"mirrors\":[{\"id\":\"m1\",\"name\":\"M1\",\"releaseBase\":\"" + baseUrl + "/m1/v{version}/\"},{\"id\":\"evil\",\"name\":\"Evil\",\"releaseBase\":\"" + baseUrl + "/evil/v{version}/\"}]}",
                                true);
                            AssertThrows(delegate
                            {
                                InstallerCore.FetchLatestManifestAsync(client, conflictCfg, ver, CancellationToken.None, true).GetAwaiter().GetResult();
                            }, "conflicting mirror manifests must fail closed");
                        }
                    }
                    finally
                    {
                        InstallerCore.CleanupTempDirectory(tempDir);
                    }
                }

                Console.WriteLine("SELF_TEST_OK");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("SELF_TEST_FAIL: " + ex);
                return 1;
            }
        }

        private static void Assert(bool condition, string message)
        {
            if (!condition) throw new InvalidOperationException("Assertion failed: " + message);
        }

        private static void AssertThrows(Action action, string message)
        {
            try
            {
                action();
            }
            catch
            {
                return;
            }
            throw new InvalidOperationException("Expected exception: " + message);
        }
    }
}
