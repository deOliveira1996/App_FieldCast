param(
  [string]$SourceRepo = "C:\Users\deOliveira\.gemini\antigravity\worktrees\App_FieldCast\galactic_corona_surges_10h49",
  [string]$TargetRepo = "F:\Backup-data\local_data\App_FieldCast",
  [switch]$BuildAndroid,
  [switch]$SkipSourceChecks
)

$ErrorActionPreference = "Stop"

$nodeDir = "E:\Microsoft Visual Studio18\Community\MSBuild\Microsoft\VisualStudio\NodeJs"
if (Test-Path $nodeDir) {
  $env:PATH = "$nodeDir;$env:PATH"
}

if (-not $SkipSourceChecks) {
  Write-Host "[1/6] Running security hook self-check in $SourceRepo..."
  $hookPayload = '{"hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"npm test"}}}'
  $hookOut = $hookPayload | node "$SourceRepo\.agents\scripts\safety-gate.mjs"
  Write-Host "Hook probe output: $hookOut"

  Write-Host "[2/6] Validating source worktree ($SourceRepo)..."
  Push-Location $SourceRepo
  try {
    npm run icons:generate
    if ($LASTEXITCODE -ne 0) { throw "icons:generate failed with exit code $LASTEXITCODE" }
    npx tsc -p tsconfig.app.json --noEmit
    if ($LASTEXITCODE -ne 0) { throw "tsc failed with exit code $LASTEXITCODE" }
    npm run test
    if ($LASTEXITCODE -ne 0) { throw "vitest failed with exit code $LASTEXITCODE" }
    npm run build:all
    if ($LASTEXITCODE -ne 0) { throw "build:all failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

if (Test-Path $TargetRepo) {
  Write-Host "[3/6] Syncing code/assets to $TargetRepo..."
  & robocopy $SourceRepo $TargetRepo /E /IS /IT /XD node_modules .git dist dist-minimal android\app\build android\.gradle /XF *.apk *.tsbuildinfo | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "Robocopy failed with exit code $LASTEXITCODE"
  }

  Push-Location $TargetRepo
  try {
    Write-Host "[4/6] Generating icons & building Full + Minimal PWA bundles in $TargetRepo..."
    npm run icons:generate
    if ($LASTEXITCODE -ne 0) { throw "icons:generate failed in $TargetRepo" }
    npx tsc -p tsconfig.app.json --noEmit
    if ($LASTEXITCODE -ne 0) { throw "tsc failed in $TargetRepo" }
    npm run test
    if ($LASTEXITCODE -ne 0) { throw "vitest failed in $TargetRepo" }
    npm run build:all
    if ($LASTEXITCODE -ne 0) { throw "build:all failed in $TargetRepo" }

    Write-Host "[5/6] Syncing Capacitor Android (Full assets default)..."
    $env:CAPACITOR_WEB_DIR = "dist"
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync full failed with exit code $LASTEXITCODE" }

    if ($BuildAndroid) {
      Write-Host "[6/6] Compiling Dual Android Debug APKs (Full + Minimal)..."
      $env:JAVA_HOME = "E:\Microsoft Visual Studio18\Shared\Android\openjdk\jdk-21.0.8"
      $env:ANDROID_HOME = "E:\Android\Sdk"
      $apkOutDir = "$TargetRepo\android\app\build\outputs\apk\debug"
      New-Item -ItemType Directory -Force -Path $apkOutDir | Out-Null

      Push-Location "$TargetRepo\android"
      try {
        .\gradlew.bat assembleFullDebug --no-daemon
        if ($LASTEXITCODE -ne 0) {
          throw "Gradle assembleFullDebug failed with exit code $LASTEXITCODE"
        }
        $fullApkSrc = "$TargetRepo\android\app\build\outputs\apk\full\debug\app-full-debug.apk"
        if (-not (Test-Path $fullApkSrc)) {
          throw "Missing compiled Full APK at $fullApkSrc"
        }
        Copy-Item $fullApkSrc "$apkOutDir\app-full-debug.apk" -Force
        Copy-Item $fullApkSrc "$apkOutDir\app-debug.apk" -Force
      } finally {
        Pop-Location
      }

      Write-Host "[6b/6] Syncing Minimal bundle & compiling Minimal APK..."
      $env:CAPACITOR_WEB_DIR = "dist-minimal"
      npx cap sync android
      if ($LASTEXITCODE -ne 0) { throw "cap sync minimal failed with exit code $LASTEXITCODE" }

      Push-Location "$TargetRepo\android"
      try {
        .\gradlew.bat assembleMinimalDebug --no-daemon
        if ($LASTEXITCODE -ne 0) {
          throw "Gradle assembleMinimalDebug failed with exit code $LASTEXITCODE"
        }
        $minApkSrc = "$TargetRepo\android\app\build\outputs\apk\minimal\debug\app-minimal-debug.apk"
        if (-not (Test-Path $minApkSrc)) {
          throw "Missing compiled Minimal APK at $minApkSrc"
        }
        Copy-Item $minApkSrc "$apkOutDir\app-minimal-debug.apk" -Force
      } finally {
        Pop-Location
      }

      Write-Host "[6c/6] Restoring Full web assets into Capacitor Android project..."
      Remove-Item Env:CAPACITOR_WEB_DIR -ErrorAction SilentlyContinue
      npx cap sync android
      if ($LASTEXITCODE -ne 0) { throw "cap sync restore full failed with exit code $LASTEXITCODE" }
    } else {
      Remove-Item Env:CAPACITOR_WEB_DIR -ErrorAction SilentlyContinue
    }
  } finally {
    Remove-Item Env:CAPACITOR_WEB_DIR -ErrorAction SilentlyContinue
    Pop-Location
  }
}

Write-Host "[DONE] FieldCast verification, dual builds, and sync pipeline completed."
