Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "E:\Software_my\ark-ai-pet"
WshShell.Run """E:\Software_my\ark-ai-pet\node_modules\electron\dist\electron.exe"" .", 0, False
