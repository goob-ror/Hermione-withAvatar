<#
  .docx → .pdf with Microsoft Word, after filling in the table of contents and
  the page-number fields. Prints one JSON line: { pages, outline: [{level,text,page}] }.
  Used by make-document.mjs.
#>
param([Parameter(Mandatory)][string]$Docx, [Parameter(Mandatory)][string]$Pdf)
$ErrorActionPreference = 'Stop'
$Docx = (Resolve-Path -LiteralPath $Docx).Path
$Pdf = [IO.Path]::GetFullPath($Pdf)

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0   # wdAlertsNone: never block on a dialog
try {
  $doc = $word.Documents.Open($Docx, $false, $false, $false)
  try {
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
    [void]$doc.Fields.Update()
    foreach ($section in $doc.Sections) {
      foreach ($h in $section.Headers) { [void]$h.Range.Fields.Update() }
      foreach ($f in $section.Footers) { [void]$f.Range.Fields.Update() }
    }
    $doc.Repaginate()
    # The table of contents again, now that page numbers are final.
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }

    $pages = $doc.ComputeStatistics(2)   # wdStatisticPages
    $outline = New-Object System.Collections.ArrayList
    foreach ($p in $doc.Paragraphs) {
      $level = [int]$p.OutlineLevel
      if ($level -ge 1 -and $level -le 4) {
        $text = $p.Range.Text.Trim()
        if ($text) { [void]$outline.Add([ordered]@{ level = $level; text = $text; page = [int]$p.Range.Information(3) }) }
      }
    }
    $doc.Save()                               # keep the filled-in contents in the .docx
    $doc.ExportAsFixedFormat($Pdf, 17)        # wdExportFormatPDF
  } finally {
    $doc.Close([ref]0)
  }
} finally {
  $word.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
[ordered]@{ pages = $pages; outline = @($outline) } | ConvertTo-Json -Compress -Depth 4
