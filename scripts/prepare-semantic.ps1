param(
    [string]$Python = $env:MORPH_PYTHON,
    [string]$Directory = (Join-Path $PSScriptRoot '../.tmp/bge')
)
$ErrorActionPreference = 'Stop'
if (!$Python) { $Python = 'D:/Land/LandCodex/landscope/.analysis/Scripts/python.exe' }
New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$files = @(
    @{ Name = 'model_quantized.onnx'; Remote = 'onnx/model_quantized.onnx'; Hash = '15B717C382BCB518BA457B93EA6850EDE7F4F1CD8937454AA06972366CD19BCC' },
    @{ Name = 'tokenizer.json'; Remote = 'tokenizer.json'; Hash = '48CEA5D44424912A6FD1EA647BF4FE50B55AB8B1E5879C3275F80E339E8FAE26' }
)
foreach ($file in $files) {
    $target = Join-Path $Directory $file.Name
    if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $file.Hash) {
        $temp = "$target.download"
        Invoke-WebRequest -Uri "https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main/$($file.Remote)" -OutFile $temp
        if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $file.Hash) {
            Remove-Item -LiteralPath $temp
            throw "SHA256 mismatch for $($file.Name)"
        }
        Move-Item -LiteralPath $temp -Destination $target -Force
    }
}
& $Python -m pip install --upgrade --only-binary=:all: --no-deps --target (Join-Path $Directory 'packages') 'onnxruntime==1.22.1' 'tokenizers==0.22.1' 'flatbuffers==25.9.23'
if ($LASTEXITCODE) { throw 'Semantic dependencies could not be installed' }
Write-Output "Semantic files prepared in $Directory"
