Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
currentDir = fso.GetParentFolderName(WScript.ScriptFullName)
exePath = currentDir & "\AutoTicketAgent.exe"
WshShell.Run Chr(34) & exePath & Chr(34) & " --silent", 0, False
