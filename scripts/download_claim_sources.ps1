# Downloads the public files for the Claim Check test set into
# tests\fixtures\claim_cases\_raw\ (git-ignored). Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\download_claim_sources.ps1
# Some insurer sites refuse requests without a browser User-Agent, so one is sent.

$ErrorActionPreference = "Stop"
$dest = Join-Path $PSScriptRoot "..\tests\fixtures\claim_cases\_raw"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
$ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

$files = [ordered]@{
  "awards_health_apr2021.pdf"             = "https://www.cioins.co.in/AwardsMonthwise/Apr2021/Health_individual%20April%202021.pdf"
  "P1_star_comprehensive_2019-20.pdf"     = "https://web.starhealth.in/sites/default/files/policy-clauses/star-comprehensive-policy-clause-v2.pdf"
  "P2_star_fho_2021-22.pdf"               = "https://square-web.s3.ap-south-1.amazonaws.com/WebsiteSection/Tools/health/StarHealth/StarHealth1664882292Policy-Wording.pdf"
  "P3_oriental_hff_wording.pdf"           = "https://csc.orientalinsurance.org.in/documents/10182/45621/HFF_Policy_wording/6ad2772c-5efc-4cc9-a46a-b2def73f9493"
  "P3_oriental_hff_prospectus_2020-21.pdf"= "https://orientalinsurance.org.in/documents/10182/10124775/HFFP+PROSPECTUS.pdf/ad17b497-2314-d11d-1ddf-2ed31ba89575"
  "P5_bajaj_health_guard_gold.pdf"        = "https://www.bajajgeneralinsurance.com/download-documents/health-insurance/health-guard-individual-policy/HG_Gold_Policy_Wording_&_CIS.pdf"
  "P5_bajaj_health_guard_silver_cis.pdf"  = "https://www.bajajallianz.com/download-documents/health-insurance/health-guard-individual-policy/HG-CIS.pdf"
  "P5_bajaj_health_guard_pw.pdf"          = "https://bajajallianz.com/download-documents/health-insurance/Health-PW/Health-Guard_PW.pdf"
  "P6_sbi_arogya_plus_2021-22.pdf"        = "https://content.sbigeneral.in/uploads/4f0d729aad424a8699f0525e74e01b02.pdf"
  "P6_sbi_arogya_plus_older.pdf"          = "https://content.sbigeneral.in/uploads/d527bbf5d0784f039c9c4d2305ae6b74.pdf"
}

$ok = 0; $failed = @()
foreach ($name in $files.Keys) {
  $out = Join-Path $dest $name
  if ((Test-Path $out) -and ((Get-Item $out).Length -gt 10KB)) { Write-Host "skip  $name (already here)"; $ok++; continue }
  try {
    Invoke-WebRequest -Uri $files[$name] -OutFile $out -UserAgent $ua -TimeoutSec 120 -UseBasicParsing
    $head = [System.IO.File]::ReadAllBytes($out)[0..3]
    if (-not ($head[0] -eq 0x25 -and $head[1] -eq 0x50 -and $head[2] -eq 0x44 -and $head[3] -eq 0x46)) { throw "not a PDF (site returned a web page)" }
    Write-Host ("ok    {0}  ({1:N0} KB)" -f $name, ((Get-Item $out).Length / 1KB)); $ok++
  } catch {
    Write-Host "FAIL  $name : $($_.Exception.Message)" -ForegroundColor Red
    Remove-Item $out -ErrorAction SilentlyContinue
    $failed += "$name  <-  $($files[$name])"
  }
}
Write-Host "`n$ok of $($files.Count) downloaded to $dest"
if ($failed) { Write-Host "Open these in a browser and save them into the folder above:"; $failed | ForEach-Object { Write-Host "  $_" } }
