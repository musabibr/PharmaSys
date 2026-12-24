; PharmaSys custom NSIS script: clears caches, nothing else.
;
; This runs on every installation AND every update. The database, its backups,
; the licence and the device settings live in $APPDATA\PharmaSys\data and must
; survive both.

!macro customInstall
  RMDir /r "$APPDATA\PharmaSys\data\tmp"
  ; Remove Electron caches and session storage
  RMDir /r "$APPDATA\PharmaSys\Cache"
  RMDir /r "$APPDATA\PharmaSys\Code Cache"
  RMDir /r "$APPDATA\PharmaSys\DawnCache"
  RMDir /r "$APPDATA\PharmaSys\GPUCache"
  RMDir /r "$APPDATA\PharmaSys\Local Storage"
  RMDir /r "$APPDATA\PharmaSys\Network"
  RMDir /r "$APPDATA\PharmaSys\Session Storage"
  RMDir /r "$APPDATA\PharmaSys\Shared Dictionary"
  RMDir /r "$APPDATA\PharmaSys\SharedStorage"
  RMDir /r "$APPDATA\PharmaSys\blob_storage"
  Delete "$APPDATA\PharmaSys\Preferences"
  Delete "$APPDATA\PharmaSys\Local State"
  Delete "$APPDATA\PharmaSys\debug.txt"
  Delete "$APPDATA\PharmaSys\debug_sql.txt"

  ; Older versions take this file as an order to clear the data folder.
  Delete "$INSTDIR\fresh_install"
!macroend
