$env:VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173'
$env:ELECTRON_ENABLE_LOGGING = '1'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
& '.\node_modules\.bin\electron.cmd' . --remote-debugging-port=9225
