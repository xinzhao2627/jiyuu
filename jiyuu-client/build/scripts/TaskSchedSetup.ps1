
$AppPath = "$env:USERPROFILE\AppData\Local\Programs\jiyuu\jiyuu.exe"
$Action = New-ScheduledTaskAction -Execute $AppPath -Argument "--auto-start"
$Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -Compatibility Win8
Set-ExecutionPolicy RemoteSigned -Scope CurrentUser
$TaskName = "JiyuuClientWatchdog";

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force