$env:VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173'
$env:ELECTRON_ENABLE_LOGGING = '1'
Set-Location 'D:\AI\hongguoguo'
& '.\node_modules\.bin\electron.cmd' . --remote-debugging-port=9225
