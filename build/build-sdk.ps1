$env:PYTHON = 'py'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))
npm run setup:sdk:win
