; 允许司南桌面版本机 hub 接收来自 Tailscale / 局域网的连接，避免 Windows 防火墙拦端口。
!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Sinan Hub" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=any'
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Sinan Hub"'
!macroend
