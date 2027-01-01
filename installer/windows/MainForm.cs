using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ArkMates.OnlineInstaller
{
    internal sealed class RhodesProgressBar : Control
    {
        private int _value;
        private bool _indeterminate;

        public RhodesProgressBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
            Height = 8;
        }

        public int Value
        {
            get { return _value; }
            set
            {
                int clamped = Math.Max(0, Math.Min(100, value));
                if (_value != clamped || _indeterminate)
                {
                    _value = clamped;
                    _indeterminate = false;
                    Invalidate();
                }
            }
        }

        public bool Indeterminate
        {
            get { return _indeterminate; }
            set
            {
                if (_indeterminate != value)
                {
                    _indeterminate = value;
                    Invalidate();
                }
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var trackBrush = new SolidBrush(Color.FromArgb(220, 227, 236)))
            {
                g.FillRectangle(trackBrush, ClientRectangle);
            }
            if (_indeterminate)
            {
                int w = Math.Max(40, Width / 3);
                int x = (int)((Environment.TickCount / 8) % (Width + w)) - w;
                using (var fillBrush = new SolidBrush(Color.FromArgb(0, 152, 220)))
                {
                    g.FillRectangle(fillBrush, x, 0, w, Height);
                }
            }
            else if (_value > 0)
            {
                int fillW = (int)Math.Round(Width * (_value / 100.0));
                using (var fillBrush = new SolidBrush(Color.FromArgb(0, 152, 220)))
                {
                    g.FillRectangle(fillBrush, 0, 0, fillW, Height);
                }
            }
        }
    }

    public sealed class MainForm : Form
    {
        private static readonly Color BgWindow = Color.FromArgb(237, 240, 244);
        private static readonly Color BgHeader = Color.FromArgb(228, 233, 240);
        private static readonly Color BgSurface = Color.White;
        private static readonly Color BorderLine = Color.FromArgb(207, 215, 225);
        private static readonly Color RhodesCyan = Color.FromArgb(0, 152, 220);
        private static readonly Color RhodesCyanDark = Color.FromArgb(0, 105, 152);
        private static readonly Color InkPrimary = Color.FromArgb(26, 34, 44);
        private static readonly Color InkMuted = Color.FromArgb(92, 107, 122);
        private static readonly Color DangerColor = Color.FromArgb(196, 52, 40);

        private readonly HttpClient _http;
        private readonly string _tempDir;
        private InstallerConfig _config;
        private ReleaseManifest _manifest;
        private List<MirrorEndpoint> _rankedMirrors;
        private ExistingInstall _existing;
        private CancellationTokenSource _cts;
        private CancellationTokenSource _switchCts;
        private readonly object _switchLock = new object();
        private bool _busy;
        private bool _installing;
        private bool _completed;

        private Label _statusLabel;
        private Label _versionPill;
        private Label _metaLabel;
        private TextBox _dirBox;
        private Button _browseBtn;
        private Label _dirHintLabel;
        private Panel _progressPanel;
        private Label _bytesLabel;
        private Label _percentLabel;
        private RhodesProgressBar _progressBar;
        private Label _speedLabel;
        private LinkLabel _switchMirrorLink;
        private Label _errorLabel;
        private LinkLabel _websiteLink;
        private Button _cancelBtn;
        private Button _primaryBtn;
        private System.Windows.Forms.Timer _pulseTimer;

        public MainForm()
        {
            _http = InstallerCore.CreateHttpClient();
            _tempDir = Path.Combine(Path.GetTempPath(), "ArkMates-Online");
            _existing = InstallerCore.DetectExistingInstall();
            _config = InstallerCore.DefaultConfig();

            InitializeUi();
            Shown += delegate { BeginInitialProbe(); };
            FormClosing += OnFormClosingHandler;
            FormClosed += OnFormClosedHandler;
        }

        private void InitializeUi()
        {
            SuspendLayout();
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96F, 96F);
            Text = "ArkMates 在线安装器";
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            ClientSize = new Size(540, 436);
            BackColor = BgWindow;
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            var topStripe = new Panel { Dock = DockStyle.Top, Height = 3, BackColor = RhodesCyan };
            Controls.Add(topStripe);

            var header = new Panel { Location = new Point(0, 3), Size = new Size(540, 42), BackColor = BgHeader };
            header.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(BorderLine))
                {
                    e.Graphics.DrawLine(pen, 0, header.Height - 1, header.Width, header.Height - 1);
                }
            };
            var codeLabel = new Label
            {
                Text = "// ONLINE INSTALLER",
                ForeColor = RhodesCyanDark,
                Font = new Font("Consolas", 9f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(20, 13)
            };
            var brandLabel = new Label
            {
                Text = "ArkMates 明日方舟桌宠",
                ForeColor = InkPrimary,
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(168, 12)
            };
            header.Controls.Add(codeLabel);
            header.Controls.Add(brandLabel);
            Controls.Add(header);

            _statusLabel = new Label
            {
                Text = "正在获取最新正式版信息…",
                ForeColor = InkPrimary,
                Font = new Font("Microsoft YaHei UI", 13.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(22, 58)
            };
            Controls.Add(_statusLabel);

            _versionPill = new Label
            {
                Text = "",
                ForeColor = RhodesCyanDark,
                BackColor = Color.FromArgb(221, 240, 249),
                Font = new Font("Consolas", 9.5f, FontStyle.Bold),
                AutoSize = true,
                Padding = new Padding(7, 3, 7, 3),
                Location = new Point(445, 62),
                Visible = false
            };
            Controls.Add(_versionPill);

            _metaLabel = new Label
            {
                Text = "自动选择最快线路下载最新正式版，安装完成后自动启动",
                ForeColor = InkMuted,
                Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Regular),
                Size = new Size(496, 20),
                Location = new Point(22, 88)
            };
            Controls.Add(_metaLabel);

            var card = new Panel
            {
                Location = new Point(22, 114),
                Size = new Size(496, 248),
                BackColor = BgSurface
            };
            card.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(BorderLine))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, card.Width - 1, card.Height - 1);
                }
            };
            Controls.Add(card);

            var dirTitle = new Label
            {
                Text = "安装目录",
                ForeColor = InkPrimary,
                Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(16, 16)
            };
            card.Controls.Add(dirTitle);

            _dirBox = new TextBox
            {
                Text = _existing != null ? _existing.InstallDir : InstallerCore.DefaultInstallDir(),
                Font = new Font("Microsoft YaHei UI", 9f),
                Location = new Point(16, 40),
                Size = new Size(376, 26),
                BorderStyle = BorderStyle.FixedSingle
            };
            card.Controls.Add(_dirBox);

            _browseBtn = new Button
            {
                Text = "浏览…",
                Location = new Point(400, 39),
                Size = new Size(80, 27),
                FlatStyle = FlatStyle.Flat,
                BackColor = BgWindow,
                ForeColor = InkPrimary,
                Cursor = Cursors.Hand
            };
            _browseBtn.FlatAppearance.BorderColor = BorderLine;
            _browseBtn.Click += OnBrowseClick;
            card.Controls.Add(_browseBtn);

            _dirHintLabel = new Label
            {
                Text = _existing != null
                    ? "检测到已有安装" + (!string.IsNullOrEmpty(_existing.Version) ? " (v" + _existing.Version + ")" : "") + "，升级将自动保留配置、干员素材与家具校准。"
                    : "默认安装到用户目录（无需管理员权限），后续升级自动走轻量增量更新。",
                ForeColor = InkMuted,
                Font = new Font("Microsoft YaHei UI", 8.5f),
                Location = new Point(16, 72),
                Size = new Size(464, 34)
            };
            card.Controls.Add(_dirHintLabel);

            _progressPanel = new Panel
            {
                Location = new Point(16, 114),
                Size = new Size(464, 62),
                Visible = false
            };
            _bytesLabel = new Label
            {
                Text = "准备连接下载线路…",
                ForeColor = InkPrimary,
                Font = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(0, 0)
            };
            _percentLabel = new Label
            {
                Text = "0%",
                ForeColor = RhodesCyanDark,
                Font = new Font("Consolas", 9.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(422, 0)
            };
            _progressBar = new RhodesProgressBar
            {
                Location = new Point(0, 22),
                Size = new Size(464, 8)
            };
            _speedLabel = new Label
            {
                Text = "",
                ForeColor = InkMuted,
                Font = new Font("Microsoft YaHei UI", 8.5f),
                Size = new Size(375, 20),
                Location = new Point(0, 38)
            };
            _switchMirrorLink = new LinkLabel
            {
                Text = "切换线路",
                LinkColor = RhodesCyanDark,
                ActiveLinkColor = RhodesCyan,
                Font = new Font("Microsoft YaHei UI", 8.5f),
                AutoSize = true,
                Location = new Point(406, 38),
                Visible = false
            };
            _switchMirrorLink.LinkClicked += delegate { TriggerMirrorSwitch(); };

            _progressPanel.Controls.Add(_bytesLabel);
            _progressPanel.Controls.Add(_percentLabel);
            _progressPanel.Controls.Add(_progressBar);
            _progressPanel.Controls.Add(_speedLabel);
            _progressPanel.Controls.Add(_switchMirrorLink);
            card.Controls.Add(_progressPanel);

            _errorLabel = new Label
            {
                Text = "",
                ForeColor = DangerColor,
                Font = new Font("Microsoft YaHei UI", 8.5f),
                Location = new Point(16, 176),
                Size = new Size(464, 34),
                Visible = false
            };
            card.Controls.Add(_errorLabel);

            var slowTipLabel = new Label
            {
                Text = "如果在线安装过慢，推荐点击左下角「官网离线包 ↗」前往官网使用网盘下载离线安装包 EXE。",
                ForeColor = InkMuted,
                Font = new Font("Microsoft YaHei UI", 8.25f),
                Location = new Point(16, 214),
                Size = new Size(464, 24)
            };
            card.Controls.Add(slowTipLabel);

            var footer = new Panel
            {
                Location = new Point(0, 376),
                Size = new Size(540, 60),
                BackColor = BgSurface
            };
            footer.Paint += delegate(object s, PaintEventArgs e)
            {
                using (var pen = new Pen(BorderLine))
                {
                    e.Graphics.DrawLine(pen, 0, 0, footer.Width, 0);
                }
            };
            Controls.Add(footer);

            _websiteLink = new LinkLabel
            {
                Text = "官网离线包 ↗",
                LinkColor = InkMuted,
                ActiveLinkColor = RhodesCyanDark,
                Font = new Font("Microsoft YaHei UI", 9f),
                AutoSize = true,
                Location = new Point(22, 21)
            };
            _websiteLink.LinkClicked += delegate
            {
                try { Process.Start(new ProcessStartInfo(_config != null ? _config.Website : InstallerCore.DefaultWebsite) { UseShellExecute = true }); }
                catch { }
            };
            footer.Controls.Add(_websiteLink);

            _cancelBtn = new Button
            {
                Text = "取消",
                Location = new Point(316, 14),
                Size = new Size(88, 32),
                FlatStyle = FlatStyle.Flat,
                BackColor = BgWindow,
                ForeColor = InkPrimary,
                Cursor = Cursors.Hand
            };
            _cancelBtn.FlatAppearance.BorderColor = BorderLine;
            _cancelBtn.Click += OnCancelClick;
            footer.Controls.Add(_cancelBtn);

            _primaryBtn = new Button
            {
                Text = "正在检查…",
                Location = new Point(414, 14),
                Size = new Size(104, 32),
                FlatStyle = FlatStyle.Flat,
                BackColor = RhodesCyan,
                ForeColor = Color.White,
                Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold),
                Enabled = false,
                Cursor = Cursors.Hand
            };
            _primaryBtn.FlatAppearance.BorderSize = 0;
            _primaryBtn.Click += OnPrimaryClick;
            footer.Controls.Add(_primaryBtn);

            _pulseTimer = new System.Windows.Forms.Timer { Interval = 40 };
            _pulseTimer.Tick += delegate
            {
                if (!IsDisposed && _progressBar.Indeterminate) _progressBar.Invalidate();
            };
            _pulseTimer.Start();
            ResumeLayout(true);
        }

        private CancellationToken AcquireNextSwitchToken()
        {
            lock (_switchLock)
            {
                if (_switchCts != null) _switchCts.Dispose();
                _switchCts = new CancellationTokenSource();
                return _switchCts.Token;
            }
        }

        private void TriggerMirrorSwitch()
        {
            lock (_switchLock)
            {
                if (_switchCts != null && !_switchCts.IsCancellationRequested)
                {
                    _switchCts.Cancel();
                }
            }
        }

        private CancellationToken ResetOperationCts()
        {
            if (_cts != null) _cts.Dispose();
            _cts = new CancellationTokenSource();
            return _cts.Token;
        }

        private bool IsUiGone()
        {
            return IsDisposed || Disposing;
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            using (var dlg = new FolderBrowserDialog())
            {
                dlg.Description = "选择 ArkMates 安装目录";
                dlg.ShowNewFolderButton = true;
                if (Directory.Exists(_dirBox.Text)) dlg.SelectedPath = _dirBox.Text;
                if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
                {
                    string selected = dlg.SelectedPath.TrimEnd('\\');
                    if (!selected.EndsWith("\\ArkMates", StringComparison.OrdinalIgnoreCase) &&
                        Directory.Exists(selected) &&
                        Directory.GetFileSystemEntries(selected).Length > 0 &&
                        !File.Exists(Path.Combine(selected, "ArkMates.exe")))
                    {
                        selected = Path.Combine(selected, "ArkMates");
                    }
                    _dirBox.Text = selected;
                }
            }
        }

        private async void BeginInitialProbe()
        {
            if (IsUiGone()) return;
            SetBusyState(true, "正在获取最新正式版信息…");
            _errorLabel.Visible = false;
            _progressPanel.Visible = true;
            _progressBar.Indeterminate = true;
            _bytesLabel.Text = "正在连接官方版本清单并测速…";
            _percentLabel.Text = "";
            _speedLabel.Text = "";
            _switchMirrorLink.Visible = false;

            CancellationToken ct = ResetOperationCts();
            try
            {
                _config = await InstallerCore.LoadConfigAsync(_http, InstallerCore.DefaultConfigUrl, ct, false);
                if (InstallerCore.CompareStableVersions(InstallerCore.InstallerVersion, _config.MinInstallerVersion) < 0)
                {
                    throw new InvalidOperationException("当前在线安装器版本过旧，请前往官网下载最新版在线安装器。");
                }
                string latestVer = await InstallerCore.ResolveLatestVersionAsync(_config, ct, null);
                _manifest = await InstallerCore.FetchLatestManifestAsync(_http, _config, latestVer, ct, false);
                _rankedMirrors = await InstallerCore.ProbeMirrorsAsync(_http, _config.Mirrors, _manifest, ct);

                if (IsUiGone()) return;
                _versionPill.Text = "v" + _manifest.Version;
                _versionPill.Location = new Point(ClientSize.Width - _versionPill.PreferredWidth - 22, _statusLabel.Top + 4);
                _versionPill.Visible = true;

                string fastest = (_rankedMirrors.Count > 0 && _rankedMirrors[0].Reachable)
                    ? _rankedMirrors[0].Name
                    : _config.Mirrors[0].Name;
                _statusLabel.Text = _existing != null ? "准备升级 ArkMates" : "准备安装 ArkMates";
                _metaLabel.Text = "最新正式版 v" + _manifest.Version + " · 完整包 " +
                    InstallerCore.FormatBytes(_manifest.Size) + " · 推荐线路：" + fastest;
                _progressPanel.Visible = false;
                _primaryBtn.Text = _existing != null ? "立即升级" : "立即安装";
                SetBusyState(false, null);
            }
            catch (OperationCanceledException)
            {
                if (!IsUiGone()) Close();
            }
            catch (Exception ex)
            {
                if (IsUiGone()) return;
                _progressPanel.Visible = false;
                ShowError("无法获取最新版本：" + ex.Message);
                _statusLabel.Text = "检查最新版本失败";
                _primaryBtn.Text = "重新检查";
                SetBusyState(false, null);
            }
        }

        private async void OnPrimaryClick(object sender, EventArgs e)
        {
            if (_completed) { Close(); return; }
            if (_busy || IsUiGone()) return;
            if (_manifest == null)
            {
                BeginInitialProbe();
                return;
            }

            string targetDir;
            try
            {
                targetDir = InstallerCore.NormalizeAndValidateInstallDir(_dirBox.Text);
                _dirBox.Text = targetDir;
            }
            catch (Exception ex)
            {
                ShowError(ex.Message);
                return;
            }

            _errorLabel.Visible = false;
            _progressPanel.Visible = true;
            _progressBar.Value = 0;
            _percentLabel.Text = "0%";
            _bytesLabel.Text = "准备下载…";
            _speedLabel.Text = "";
            _switchMirrorLink.Visible = _rankedMirrors != null && _rankedMirrors.Count > 1;
            SetBusyState(true, "正在下载 ArkMates v" + _manifest.Version);
            _primaryBtn.Text = "下载中…";
            _cancelBtn.Text = "取消下载";

            CancellationToken ct = ResetOperationCts();
            string setupExePath = null;
            try
            {
                List<MirrorEndpoint> mirrors = (_rankedMirrors != null && _rankedMirrors.Count > 0)
                    ? _rankedMirrors
                    : _config.Mirrors;

                setupExePath = await InstallerCore.DownloadWithResumeAsync(
                    _http,
                    mirrors,
                    _manifest,
                    _tempDir,
                    UpdateDownloadProgress,
                    AcquireNextSwitchToken,
                    ct);

                if (IsUiGone()) return;
                _installing = true;
                _switchMirrorLink.Visible = false;
                _statusLabel.Text = "校验通过，正在安装…";
                _primaryBtn.Text = "安装中…";
                _cancelBtn.Enabled = false;
                _bytesLabel.Text = "SHA-512 完整性校验已通过，正在部署程序文件…";
                _percentLabel.Text = "100%";
                _speedLabel.Text = "安装期间将自动保留配置与干员素材，请勿关闭窗口…";
                _progressBar.Indeterminate = true;

                await InstallerCore.RunNsisInstallerAsync(setupExePath, targetDir, _existing, ct);
                _installing = false;
                InstallerCore.CleanupTempDirectory(_tempDir);

                if (IsUiGone()) return;
                _progressBar.Indeterminate = false;
                _progressBar.Value = 100;
                _statusLabel.Text = "安装完成，正在启动 ArkMates…";
                _bytesLabel.Text = "已清理临时安装包，后续更新将自动采用增量更新。";
                _speedLabel.Text = "";

                try
                {
                    InstallerCore.LaunchInstalledApp(targetDir);
                }
                catch
                {
                    _completed = true;
                    _statusLabel.Text = "ArkMates 已安装完成";
                    _bytesLabel.Text = "请通过桌面快捷方式或开始菜单启动 ArkMates。";
                    _primaryBtn.Text = "完成";
                    _primaryBtn.Enabled = true;
                    _cancelBtn.Text = "关闭";
                    _cancelBtn.Enabled = true;
                    _busy = false;
                    return;
                }

                await Task.Delay(700);
                _busy = false;
                if (!IsUiGone()) Close();
            }
            catch (OperationCanceledException)
            {
                _installing = false;
                if (IsUiGone()) return;
                _progressBar.Indeterminate = false;
                _progressPanel.Visible = false;
                _statusLabel.Text = "已取消下载";
                _primaryBtn.Text = "继续下载";
                _cancelBtn.Text = "退出";
                _cancelBtn.Enabled = true;
                SetBusyState(false, null);
            }
            catch (Exception ex)
            {
                _installing = false;
                if (IsUiGone()) return;
                _progressBar.Indeterminate = false;
                _switchMirrorLink.Visible = false;
                ShowError(ex.Message);
                _statusLabel.Text = "安装未完成";
                _primaryBtn.Text = "重试";
                _cancelBtn.Text = "退出";
                _cancelBtn.Enabled = true;
                SetBusyState(false, null);
            }
        }

        private void UpdateDownloadProgress(DownloadProgressInfo info)
        {
            if (IsUiGone() || !IsHandleCreated) return;
            try
            {
                BeginInvoke((Action)delegate
                {
                    if (IsUiGone()) return;
                    _bytesLabel.Text = InstallerCore.FormatBytes(info.Transferred) + " / " + InstallerCore.FormatBytes(info.Total);
                    _percentLabel.Text = info.Percent + "%";
                    _percentLabel.Location = new Point(_progressPanel.Width - _percentLabel.PreferredWidth, 0);
                    _progressBar.Value = info.Percent;

                    string speed = info.BytesPerSecond > 1 ? InstallerCore.FormatBytes((long)info.BytesPerSecond) + "/s" : "测速中…";
                    string eta = "";
                    if (info.EtaSeconds > 0)
                    {
                        eta = " · 剩余 " + (info.EtaSeconds < 60
                            ? info.EtaSeconds + " 秒"
                            : ((int)Math.Ceiling(info.EtaSeconds / 60.0)) + " 分钟");
                    }
                    _speedLabel.Text = info.MirrorName + " · " + speed + eta;
                });
            }
            catch (ObjectDisposedException) { }
            catch (InvalidOperationException) { }
        }

        private void SetBusyState(bool busy, string statusText)
        {
            _busy = busy;
            if (!string.IsNullOrEmpty(statusText)) _statusLabel.Text = statusText;
            _dirBox.Enabled = !busy;
            _browseBtn.Enabled = !busy;
            _primaryBtn.Enabled = !busy;
            _primaryBtn.BackColor = busy ? Color.FromArgb(148, 189, 210) : RhodesCyan;
        }

        private void ShowError(string message)
        {
            _errorLabel.Text = message;
            _errorLabel.Visible = true;
        }

        private void OnCancelClick(object sender, EventArgs e)
        {
            if (_installing) return;
            if (_busy && _cts != null && !_cts.IsCancellationRequested)
            {
                _cts.Cancel();
            }
            else
            {
                Close();
            }
        }

        private void OnFormClosingHandler(object sender, FormClosingEventArgs e)
        {
            if (_installing)
            {
                e.Cancel = true;
                return;
            }
            if (_cts != null && !_cts.IsCancellationRequested)
            {
                _cts.Cancel();
            }
        }

        private void OnFormClosedHandler(object sender, FormClosedEventArgs e)
        {
            if (_pulseTimer != null)
            {
                _pulseTimer.Stop();
                _pulseTimer.Dispose();
                _pulseTimer = null;
            }
            lock (_switchLock)
            {
                if (_switchCts != null) { _switchCts.Dispose(); _switchCts = null; }
            }
            if (_cts != null) { _cts.Dispose(); _cts = null; }
            _http.Dispose();
        }
    }
}
