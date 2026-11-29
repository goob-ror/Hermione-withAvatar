<#
  Hermione's local voice: VoxCPM2 (speech) + Whisper small (push-to-talk).

    pnpm setup:voice                     # everything (~10 GB download)
    pnpm setup:voice -- -NoWhisper       # skip push-to-talk recognition (~1 GB less)
    pnpm setup:voice -- -DryRun          # show the steps, download nothing

  Needs: Windows, an NVIDIA GPU with 8 GB+ VRAM, Python 3.12 (python.org or `py`).
  Creates tools/voxcpm/.venv and downloads models into tools/voxcpm/hf. Safe to
  run again: finished steps are skipped. Pinned to the versions Hermione is
  tested with (RTX 4060 Laptop, CUDA 12.8).
#>
param(
  [switch]$NoWhisper,
  [switch]$DryRun,
  [switch]$Force,
  [string]$Python = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$voice = Join-Path $root 'tools\voxcpm'
$venv = Join-Path $voice '.venv'
$py = Join-Path $venv 'Scripts\python.exe'
$hf = Join-Path $voice 'hf'

$TORCH = @('torch==2.11.0', 'torchaudio==2.11.0')
$TORCH_INDEX = 'https://download.pytorch.org/whl/cu128'
$PACKAGES = @('voxcpm==2.0.3', 'transformers==5.23.0', 'triton-windows==3.7.1.post27', 'soundfile==0.14.0', 'huggingface_hub==2.4.0')

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Yellow }
function Run($exe, [string[]]$arguments) {
  Write-Host "    $exe $($arguments -join ' ')" -ForegroundColor DarkGray
  if ($DryRun) { return }
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "failed (exit $LASTEXITCODE): $exe $($arguments -join ' ')" }
}

# 1. GPU ---------------------------------------------------------------------
Step 'Checking for an NVIDIA GPU'
$gpu = $null
try { $gpu = (& nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>$null | Select-Object -First 1) } catch { }
if (-not $gpu) {
  Write-Host '    No NVIDIA GPU found. VoxCPM2 needs one (8 GB+ VRAM).' -ForegroundColor Red
  Write-Host '    Use the ElevenLabs setup instead (see README: "Setup B"), or pass -Force to install anyway.'
  if (-not $Force -and -not $DryRun) { exit 1 }
} else {
  Write-Host "    $gpu"
}

# 2. Python 3.12 venv ----------------------------------------------------------
Step "Python environment in $venv"
if (Test-Path $py) {
  Write-Host '    already there'
} else {
  if (-not $Python) {
    if (Get-Command py -ErrorAction SilentlyContinue) { $Python = 'py'; $pyArgs = @('-3.12') }
    elseif (Get-Command python -ErrorAction SilentlyContinue) { $Python = 'python'; $pyArgs = @() }
    else { throw 'Python 3.12 not found. Install it from python.org (tick "Add to PATH"), then run this again.' }
  } else { $pyArgs = @() }
  if (-not $DryRun) {
    $version = & $Python @pyArgs -c "import sys; print('%d.%d' % sys.version_info[:2])"
    if ($version -ne '3.12') { throw "Need Python 3.12 (found $version). Install 3.12, or pass -Python <path to python 3.12>." }
  }
  Run $Python ($pyArgs + @('-m', 'venv', $venv))
}

# 3. Packages ------------------------------------------------------------------
Step 'PyTorch with CUDA 12.8 (~3 GB)'
Run $py @('-m', 'pip', 'install', '--upgrade', 'pip')
Run $py (@('-m', 'pip', 'install') + $TORCH + @('--index-url', $TORCH_INDEX))
Step 'VoxCPM2 and friends'
Run $py (@('-m', 'pip', 'install') + $PACKAGES)

# 4. Models --------------------------------------------------------------------
# Plain HTTP downloads: the newer "xet" transfer has stalled at 0 bytes here.
$env:HF_HOME = $hf
$env:HF_HUB_DISABLE_XET = '1'
Remove-Item Env:HF_HUB_OFFLINE -ErrorAction SilentlyContinue
Step 'VoxCPM2 model (~4.7 GB)'
Run $py @('-I', '-c', "from huggingface_hub import snapshot_download; print(snapshot_download('openbmb/VoxCPM2'))")
if (-not $NoWhisper) {
  Step 'Whisper small for push-to-talk (~1 GB)'
  Run $py @('-I', '-c', "from huggingface_hub import snapshot_download; print(snapshot_download('openai/whisper-small', allow_patterns=['*.json','*.txt','model.safetensors','*.model']))")
}

# 5. Check ---------------------------------------------------------------------
Step 'Checking the GPU from Python'
Run $py @('-c', "import torch; assert torch.cuda.is_available(), 'CUDA is not available to PyTorch'; print('CUDA OK:', torch.cuda.get_device_name(0))")

Write-Host "`nDone." -ForegroundColor Green
Write-Host 'Start Hermione (pnpm dev or the desktop app). Her voice loads in the background:'
Write-Host '  - first start: about 1-3 minutes (it designs her voice once and compiles for your GPU)'
Write-Host '  - later starts: about 45-60 seconds'
if ($DryRun) { Write-Host '(dry run: nothing was installed or downloaded)' -ForegroundColor DarkGray }
