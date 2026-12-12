using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyTitle("ArkMates")]
[assembly: AssemblyDescription("ArkMates — Arknights Desktop Companion & AI Coding Notifier")]
[assembly: AssemblyProduct("ArkMates")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Program
{
    [STAThread]
    static void Main()
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
        string electronExe = Path.Combine(baseDir, "node_modules", "electron", "dist", "electron.exe");
        if (!File.Exists(electronExe))
        {
            return;
        }
        var psi = new ProcessStartInfo
        {
            FileName = electronExe,
            Arguments = ".",
            WorkingDirectory = baseDir,
            UseShellExecute = false
        };
        Process.Start(psi);
    }
}
