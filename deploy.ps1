param(
    [ValidateSet('all', 'frontend', 'backend')]
    [string]$Target = 'all'
)

$envFile = if (Test-Path '.env') { '.env' } elseif (Test-Path 'frontend\.env.development') { 'frontend\.env.development' } else { $null }
if (-not $envFile) {
    Write-Error 'No .env or frontend\.env.development file found.'
    exit 1
}

$envMap = @{}
Get-Content $envFile | Where-Object { $_ -match '=' -and $_ -notmatch '^#' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    $envMap[$k.Trim()] = $v.Trim()
}

if (-not $envMap['DEPLOY_URL'] -or -not $envMap['DEPLOY_SECRET']) {
    Write-Error "DEPLOY_URL and DEPLOY_SECRET must be set in $envFile"
    exit 1
}

function Invoke-DeployTarget([string]$Name) {
    $zipPath = "$env:TEMP\deploy_$Name.zip"
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

    if ($Name -eq 'frontend') {
        Push-Location frontend
        npm run build
        $buildExit = $LASTEXITCODE
        Pop-Location
        if ($buildExit -ne 0) { exit $buildExit }
        tar -a -c -f $zipPath -C frontend\dist .
    } else {
        tar -a -c -f $zipPath -C backend .
    }

    Write-Host "Deploying $Name..."
    curl.exe -X POST $envMap['DEPLOY_URL'] `
        -F "key=$($envMap['DEPLOY_SECRET'])" `
        -F "target=$Name" `
        -F "zip=@$zipPath"
    Write-Host ""
}

if ($Target -eq 'all') {
    Invoke-DeployTarget 'frontend'
    Invoke-DeployTarget 'backend'
} else {
    Invoke-DeployTarget $Target
}
