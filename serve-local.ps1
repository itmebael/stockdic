$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,8080)
$listener.Start()
try {
  while ($true) {
    $connection = $listener.AcceptTcpClient()
    try {
      $stream = $connection.GetStream()
      $stream.ReadTimeout = 5000
      $reader = [IO.StreamReader]::new($stream)
      $request = $reader.ReadLine()
      if (-not $request) { continue }
      while ($reader.ReadLine()) {}
      $relative = [Uri]::UnescapeDataString(($request.Split(' ')[1].Split('?')[0])).TrimStart('/')
      if (-not $relative) { $relative = 'index.html' }
      $path = [IO.Path]::GetFullPath((Join-Path $root $relative))
      if ([IO.Directory]::Exists($path)) { $path = Join-Path $path 'index.html' }
      $status = '200 OK'
      $mime = switch ([IO.Path]::GetExtension($path)) { '.html' {'text/html; charset=utf-8'} '.js' {'text/javascript; charset=utf-8'} '.css' {'text/css; charset=utf-8'} '.png' {'image/png'} default {'application/octet-stream'} }
      if ($path.StartsWith($root + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($path)) {
        $body = [IO.File]::ReadAllBytes($path)
      } else {
        $status = '404 Not Found'
        $body = [Text.Encoding]::UTF8.GetBytes('Not found')
      }
      $header = [Text.Encoding]::ASCII.GetBytes("HTTP/1.1 $status`r`nContent-Type: $mime`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n")
      $stream.Write($header,0,$header.Length)
      $stream.Write($body,0,$body.Length)
    } catch { Write-Warning $_ } finally { $connection.Dispose() }
  }
} finally { $listener.Stop() }
