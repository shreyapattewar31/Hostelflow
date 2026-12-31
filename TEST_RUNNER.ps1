# Test Runner Script for RES-5 Settlement Verification
# Runs new RES-5 tests first, then full regression suite
# Captures and reports exact pass/fail counts

param(
    [switch]$SkipRegression
)

$ErrorActionPreference = "Stop"
$testDir = "c:\Users\Shri\Desktop\Hostelflow\backend"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "RES-5 Settlement Fix Verification" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Test 1: New RES-5 Settlement Tests
Write-Host "PHASE 1: Running RES-5 Settlement Tests (Isolated)" -ForegroundColor Yellow
Write-Host "Command: npm test -- tests/res5-settlement.test.ts" -ForegroundColor Gray
Write-Host ""

$res5Start = Get-Date
Push-Location $testDir

try {
    $res5Output = & npm test -- tests/res5-settlement.test.ts 2>&1
    $res5ExitCode = $LASTEXITCODE
    $res5Duration = ((Get-Date) - $res5Start).TotalSeconds
    
    # Parse results
    $res5Passed = [regex]::Matches($res5Output, '✔').Count
    $res5Failed = [regex]::Matches($res5Output, '✖').Count
    
    Write-Host "RES-5 Test Results:" -ForegroundColor Green
    Write-Host "  Passed: $res5Passed" -ForegroundColor Green
    if ($res5Failed -gt 0) {
        Write-Host "  Failed: $res5Failed" -ForegroundColor Red
    }
    Write-Host "  Duration: $res5Duration seconds" -ForegroundColor Gray
    Write-Host "  Exit Code: $res5ExitCode" -ForegroundColor Gray
    Write-Host ""
    
    # Show output summary
    if ($res5Failed -gt 0 -or $res5ExitCode -ne 0) {
        Write-Host "⚠ RES-5 Test Output (Last 100 lines):" -ForegroundColor Red
        $res5Lines = $res5Output -split "`n"
        ($res5Lines | Select-Object -Last 100) | Write-Host
        Write-Host ""
    }
} catch {
    Write-Host "ERROR running RES-5 tests: $_" -ForegroundColor Red
    Pop-Location
    exit 1
}

# Test 2: Full Regression Suite
if (-not $SkipRegression) {
    Write-Host ""
    Write-Host "PHASE 2: Running Full Regression Test Suite" -ForegroundColor Yellow
    Write-Host "Command: npm test" -ForegroundColor Gray
    Write-Host ""
    
    $fullStart = Get-Date
    
    try {
        $fullOutput = & npm test 2>&1
        $fullExitCode = $LASTEXITCODE
        $fullDuration = ((Get-Date) - $fullStart).TotalSeconds
        
        # Parse results - look for summary line
        $fullPassed = [regex]::Matches($fullOutput, '✔').Count
        $fullFailed = [regex]::Matches($fullOutput, '✖').Count
        
        Write-Host "Full Regression Results:" -ForegroundColor Green
        Write-Host "  Total Passed: $fullPassed" -ForegroundColor Green
        if ($fullFailed -gt 0) {
            Write-Host "  Total Failed: $fullFailed" -ForegroundColor Red
        }
        Write-Host "  Duration: $fullDuration seconds" -ForegroundColor Gray
        Write-Host "  Exit Code: $fullExitCode" -ForegroundColor Gray
        Write-Host ""
        
        # Show failures if any
        if ($fullFailed -gt 0 -or $fullExitCode -ne 0) {
            Write-Host "⚠ Regression Test Output (Last 150 lines):" -ForegroundColor Red
            $fullLines = $fullOutput -split "`n"
            ($fullLines | Select-Object -Last 150) | Write-Host
            Write-Host ""
        }
    } catch {
        Write-Host "ERROR running full regression tests: $_" -ForegroundColor Red
        Pop-Location
        exit 1
    }
} else {
    Write-Host "Skipping full regression suite (--SkipRegression flag set)" -ForegroundColor Gray
}

Pop-Location

# Final Summary
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "TEST SUMMARY" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "RES-5 Settlement Tests:" -ForegroundColor White
Write-Host "  Passed: $res5Passed | Failed: $res5Failed | Exit Code: $res5ExitCode" -ForegroundColor $(if ($res5ExitCode -eq 0) { "Green" } else { "Red" })

if (-not $SkipRegression) {
    Write-Host ""
    Write-Host "Full Regression Suite:" -ForegroundColor White
    Write-Host "  Passed: $fullPassed | Failed: $fullFailed | Exit Code: $fullExitCode" -ForegroundColor $(if ($fullExitCode -eq 0) { "Green" } else { "Red" })
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan

# Exit with appropriate code
if ($res5ExitCode -ne 0 -or ($fullExitCode -ne 0 -and -not $SkipRegression)) {
    exit 1
} else {
    Write-Host "✓ All tests passed!" -ForegroundColor Green
    exit 0
}
