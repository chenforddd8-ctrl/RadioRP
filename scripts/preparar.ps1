# Prepara este PC (Node.js e bibliotecas) e roda a tarefa pedida: "local" ou "instalador".
# O Node fica dentro da pasta .local do projeto; nada é instalado no Windows.
param([ValidateSet('local', 'instalador')][string]$Tarefa = 'local')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$raiz = Split-Path $PSScriptRoot -Parent

try {
  if ($raiz.Length -gt 100) {
    throw "O caminho desta pasta é longo demais para o Windows. Mova a pasta para um lugar curto, como C:\RadioRP, e tente de novo."
  }
  Set-Location $raiz
  $versao = (Get-Content '.node-version' -Raw).Trim()
  $node = Join-Path $raiz ".local\node-v$versao-win-x64"
  if (-not (Test-Path "$node\node.exe")) {
    Write-Host "Baixando o Node.js $versao (só na primeira vez)..."
    New-Item -ItemType Directory -Force '.local' | Out-Null
    $nome = "node-v$versao-win-x64.zip"
    $base = "https://nodejs.org/dist/v$versao"
    Invoke-WebRequest -UseBasicParsing "$base/$nome" -OutFile ".local\$nome"
    $soma = ((Invoke-WebRequest -UseBasicParsing "$base/SHASUMS256.txt").Content -split "`n" | Where-Object { $_ -match "  $([regex]::Escape($nome))$" }) -replace '\s.*', ''
    if ((Get-FileHash ".local\$nome" -Algorithm SHA256).Hash -ne $soma) {
      Remove-Item ".local\$nome"
      throw 'O download do Node.js veio corrompido. Tente de novo.'
    }
    tar -xf ".local\$nome" -C '.local'
    if ($LASTEXITCODE) { throw 'Não consegui abrir o arquivo do Node.js.' }
    Remove-Item ".local\$nome"
  }
  $env:Path = "$node;$env:Path"

  # Reinstala as bibliotecas só quando a lista delas muda.
  $marca = '.local\bibliotecas.txt'
  $atual = (Get-FileHash 'package-lock.json').Hash
  if (-not (Test-Path 'node_modules') -or -not (Test-Path $marca) -or (Get-Content $marca) -ne $atual) {
    Write-Host 'Instalando as bibliotecas (alguns minutos na primeira vez)...'
    npm.cmd ci --no-audit --no-fund --loglevel=error
    if ($LASTEXITCODE) { throw 'A instalação das bibliotecas falhou. Confira a internet e tente de novo.' }
    $atual | Out-File $marca
  }

  if ($Tarefa -eq 'local') {
    npm.cmd run local --silent -- --compilar
    if ($LASTEXITCODE) { throw 'Não foi possível abrir o rádio local. Leia a mensagem acima.' }
  }
  else {
    if (-not $env:RADIO_SERVER_URL) {
      $env:RADIO_SERVER_URL = Read-Host 'Endereço do seu servidor (ex.: https://radiorp.seu-nome.workers.dev)'
    }
    npm.cmd run instalador --silent
    if ($LASTEXITCODE) { throw 'Não foi possível gerar o instalador. Leia a mensagem acima.' }
    Write-Host "`nPronto! O instalador está em apps\desktop\instalador" -ForegroundColor Green
    Start-Process explorer.exe (Join-Path $raiz 'apps\desktop\instalador')
  }
}
catch {
  Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
