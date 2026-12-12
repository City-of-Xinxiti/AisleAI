$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$revision = '2b6d039ed471f2ba5fd2acb718bf33b0a7e5598e'
$sourcePath = Join-Path $workspace 'data/manifests/amazon_reviews_2023.source.json'
$source = Get-Content -LiteralPath $sourcePath -Raw | ConvertFrom-Json
$selected = @($source.siblings | Where-Object {
    $_.rfilename -match '^raw/(review_categories/(All_Beauty|Appliances|Musical_Instruments)|meta_categories/meta_(All_Beauty|Appliances|Musical_Instruments))\.jsonl$'
})
if ($selected.Count -ne 6) { throw 'Expected exactly six source files.' }
$records = foreach ($entry in $selected) {
    $folder = if ($entry.rfilename.StartsWith('raw/review_categories/')) { 'reviews' } else { 'metadata' }
    $name = Split-Path $entry.rfilename -Leaf
    $relativePath = "data/raw/amazon_reviews_2023/$folder/$name"
    $finalPath = Join-Path $workspace $relativePath
    $partialPath = "$finalPath.part"
    $gzipPath = "$finalPath.gz.part"
    if (!(Test-Path -LiteralPath $finalPath) -and (Test-Path -LiteralPath $gzipPath)) {
        $inputStream = [System.IO.File]::OpenRead($gzipPath)
        $gzipStream = [System.IO.Compression.GZipStream]::new($inputStream, [System.IO.Compression.CompressionMode]::Decompress)
        $outputStream = [System.IO.File]::Create($partialPath)
        try { $gzipStream.CopyTo($outputStream) }
        finally { $outputStream.Dispose(); $gzipStream.Dispose(); $inputStream.Dispose() }
    }
    $candidate = if (Test-Path -LiteralPath $finalPath) { $finalPath } else { $partialPath }
    $file = Get-Item -LiteralPath $candidate
    if ($file.Length -ne $entry.size) { throw "Size mismatch: $name ($($file.Length) / $($entry.size))" }
    $hash = (Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $entry.lfs.sha256) { throw "SHA256 mismatch: $name" }
    # Parse a sample without loading the large JSONL file into memory.
    $sample = Get-Content -LiteralPath $candidate -Encoding UTF8 -TotalCount 1 | ConvertFrom-Json
    $required = if ($folder -eq 'reviews') { @('parent_asin', 'user_id', 'text', 'timestamp') } else { @('parent_asin', 'title') }
    foreach ($field in $required) {
        if ($sample.PSObject.Properties.Name -notcontains $field) { throw "Missing sample field ${field}: $name" }
    }
    if ($candidate -eq $partialPath) { Move-Item -LiteralPath $partialPath -Destination $finalPath }
    Write-Host "Verified: $name"
    [pscustomobject][ordered]@{
        path = $relativePath
        source_url = "https://huggingface.co/datasets/McAuley-Lab/Amazon-Reviews-2023/resolve/$revision/$($entry.rfilename)"
        compressed_source_url = "https://mcauleylab.ucsd.edu/public_datasets/data/amazon_2023/$($entry.rfilename).gz"
        size_bytes = $file.Length
        sha256 = $hash
        verification = 'size + SHA256 + first-record JSON/schema sample'
    }
    if (Test-Path -LiteralPath $gzipPath) { Move-Item -LiteralPath $gzipPath -Destination "$finalPath.gz" }
}
$manifest = [ordered]@{
    dataset = 'McAuley-Lab/Amazon-Reviews-2023'
    revision = $revision
    verified_at_utc = [DateTime]::UtcNow.ToString('o')
    categories = @('All_Beauty', 'Appliances', 'Musical_Instruments')
    total_size_bytes = ($records | Measure-Object -Property size_bytes -Sum).Sum
    files = @($records)
}
$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $workspace 'data/manifests/amazon_reviews_2023.json') -Encoding UTF8
