param([Parameter(Mandatory)][string]$Typst,[Parameter(Mandatory)][string]$Python,[Parameter(Mandatory)][string]$Java,[Parameter(Mandatory)][string]$VeraJar)
$ErrorActionPreference='Stop'
function Confirm-Digest($File,$Digest) {
  if ((Get-FileHash -LiteralPath $File).Hash -ne $Digest) { throw "Unexpected binary $File" }
}
Confirm-Digest $Typst '081217A463ADB006F8894B44227FE4B9C9E91FC85F5463D5948E8370DB9BB31E'
Confirm-Digest $VeraJar '61F833F6766CA277784FE70B2048161B2CA65EE0DE2F3BA092B822BA883C63AC'
function Invoke-SpikeStep {
  & $Python @args
  if ($LASTEXITCODE) { throw "Step failed $args" }
}
Invoke-SpikeStep prepare.py
Invoke-SpikeStep cii.py
foreach ($k in 'invoice','credit','margin') {
  Invoke-SpikeStep bench.py $Typst compile --root $k --ignore-system-fonts --ignore-embedded-fonts --font-path fonts --pdf-standard a-3b "$k/main.typ" "typst-$k.pdf"
}
Invoke-SpikeStep bench.py $Python pack.py
Invoke-SpikeStep bench.py $Java '-XX:ActiveProcessorCount=1' -Xmx192m '-XX:+UseSerialGC' --add-exports=java.base/sun.security.pkcs=ALL-UNNAMED -cp $VeraJar org.verapdf.apps.GreenfieldCliWrapper --flavour 3b --format xml typst-invoice-fx.pdf typst-credit-fx.pdf typst-margin.pdf > vera-report.xml
$summary=([xml](Get-Content -Raw vera-report.xml)).report.batchSummary
if ($summary.totalJobs -ne 3 -or $summary.validationReports.compliant -ne 3) { throw 'PDF/A-3b failed' }
Invoke-SpikeStep verify.py
