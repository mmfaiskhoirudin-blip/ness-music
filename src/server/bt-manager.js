'use strict';

const { execFile } = require('child_process');

const NOISE_BT_NAME_RE = /^(?:microsoft\s+bluetooth|bluetooth\s+device|personal\s+area\s+network|avrcp\s+transport|headset\s+audio\s+gateway|hands-?free\s+ag|generic\s+attribute|device\s+information\s+service|battery\s+service|serial\s+port|rfcomm|a2dp\s+snk|avrcp|nap\s+service|wireless\s+bluetooth|intel\(r\)\s+wireless\s+bluetooth|realtek\s+bluetooth)/i;
const SAFE_AEP_ID_RE = /^[a-zA-Z0-9#&_:\\{}\-\.\s\/\\]+$/;

function runPowerShellEncoded(script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      return resolve({ stdout: '[]', stderr: '' });
    }
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err && !stdout) return reject(err);
        resolve({ stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
      }
    );
  });
}

function safeParseJsonArray(raw) {
  if (!raw) return [];
  try {
    const start = raw.indexOf('[');
    const objStart = raw.indexOf('{');
    let sliced = raw;
    if (start >= 0 && (objStart < 0 || start < objStart)) sliced = raw.slice(start);
    else if (objStart >= 0) sliced = raw.slice(objStart);
    const parsed = JSON.parse(sliced);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') return [parsed];
    return [];
  } catch (_) {
    return [];
  }
}

function filterAndNormalizeDevices(rawList) {
  const byKey = new Map();
  for (const item of rawList || []) {
    if (!item) continue;
    const name = String(item.name || item.FriendlyName || '').trim();
    if (!name || NOISE_BT_NAME_RE.test(name)) continue;
    if (/\b(?:Avrcp Transport|Hands-Free AG|Audio Gateway|RFCOMM|PAN Service|NAP Service)\b/i.test(name)) continue;

    const id = String(item.id || item.InstanceId || '').trim();
    const macMatch = id.match(/([0-9a-f]{2}(?:[:-]?[0-9a-f]{2}){5})/i);
    const mac = macMatch ? macMatch[1].replace(/[:-]/g, '').toUpperCase() : '';
    // Deduplicate dual-stack Classic + BLE records for the same friendly device name (e.g. phones paired over both Classic & LE)
    const key = name.toLowerCase();
    const existing = byKey.get(key);
    const entry = {
      id: id || mac || key,
      name,
      mac,
      paired: Boolean(item.paired),
      connected: Boolean(item.connected),
      canPair: item.canPair !== false,
      protocol: item.protocol || (id.includes('BTHLE') ? 'ble' : 'classic'),
      isAudio: Boolean(item.isAudio || /(buds|pods|headset|headphone|speaker|soundbar|jbl|bose|sony|marshall|tozo|beats|anker|soundcore|edifier|samsung|tv|earbud|tws|audio|airpods)/i.test(name))
    };

    if (
      !existing ||
      (entry.connected && !existing.connected) ||
      (entry.protocol === 'classic' && existing.protocol !== 'classic' && !existing.connected)
    ) {
      byKey.set(key, entry);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    if (a.paired !== b.paired) return a.paired ? -1 : 1;
    if (a.isAudio !== b.isAudio) return a.isAudio ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Lists already-paired Windows Bluetooth devices (with live Connected status)
 * directly inside NESS in ~1.2s using Windows PnP DEVPKEY_Device_IsConnected.
 */
async function listPairedDevices() {
  if (process.platform !== 'win32') {
    return { ok: true, supported: false, devices: [] };
  }
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @()
$pnp = Get-PnpDevice -Class Bluetooth | Where-Object { $_.InstanceId -match '^BTH(ENUM|LE)\\\\DEV_' }
foreach ($p in $pnp) {
  $isConn = $false
  try {
    $prop = Get-PnpDeviceProperty -InstanceId $p.InstanceId -KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15' -ErrorAction SilentlyContinue
    if ($prop -and $prop.Data -eq $true) { $isConn = $true }
  } catch {}
  if ($p.FriendlyName) {
    $out += [PSCustomObject]@{
      id = $p.InstanceId
      name = $p.FriendlyName
      paired = $true
      connected = $isConn
      canPair = $true
      protocol = if ($p.InstanceId -match '^BTHLE') { 'ble' } else { 'classic' }
    }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
`;
  try {
    const { stdout } = await runPowerShellEncoded(psScript, 10000);
    const parsed = safeParseJsonArray(stdout);
    return { ok: true, supported: true, devices: filterAndNormalizeDevices(parsed) };
  } catch (err) {
    return { ok: false, supported: true, devices: [], error: err.message };
  }
}

/**
 * Actively scans nearby discoverable UNPAIRED Bluetooth Classic & BLE devices
 * directly inside NESS without opening Windows Settings.
 */
async function scanNearbyDevices(durationSec = 5) {
  if (process.platform !== 'win32') {
    return { ok: true, supported: false, devices: [] };
  }
  const waitMs = Math.max(2500, Math.min(8000, Number(durationSec) * 1000 || 5000));
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @()
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
  $null = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
  $aqs = '(System.Devices.Aep.ProtocolId:="{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}" OR System.Devices.Aep.ProtocolId:="{bb7bb05e-5972-42b5-94fc-76eaa7084d49}") AND System.Devices.Aep.IsPaired:=System.StructuredQueryType.Boolean#False'
  $props = [System.Collections.Generic.List[string]]::new()
  $props.Add('System.Devices.Aep.CanPair')
  $props.Add('System.Devices.Aep.IsPresent')
  $props.Add('System.Devices.Aep.DeviceAddress')
  $watcher = [Windows.Devices.Enumeration.DeviceInformation]::CreateWatcher($aqs, $props, [Windows.Devices.Enumeration.DeviceInformationKind]::AssociationEndpoint)
  $found = [System.Collections.Concurrent.ConcurrentDictionary[string, object]]::new()
  $reg = Register-ObjectEvent -InputObject $watcher -EventName Added -Action {
    $dev = $Event.SourceEventArgs
    if ($dev -and $dev.Name -and $dev.Name.Trim().Length -gt 1) {
      $found[$dev.Id] = [PSCustomObject]@{
        id = $dev.Id
        name = $dev.Name.Trim()
        paired = $false
        connected = $false
        canPair = [bool]$dev.Pairing.CanPair
        protocol = if ($dev.Id -match 'BluetoothLE') { 'ble' } else { 'classic' }
      }
    }
  }
  $watcher.Start()
  Start-Sleep -Milliseconds ${waitMs}
  $watcher.Stop()
  Unregister-Event -SubscriptionId $reg.Id -ErrorAction SilentlyContinue
  foreach ($v in $found.Values) { $out += $v }
} catch {}
ConvertTo-Json -InputObject @($out) -Compress
`;
  try {
    const { stdout } = await runPowerShellEncoded(psScript, waitMs + 9000);
    const parsed = safeParseJsonArray(stdout);
    return { ok: true, supported: true, devices: filterAndNormalizeDevices(parsed) };
  } catch (err) {
    return { ok: false, supported: true, devices: [], error: err.message };
  }
}

/**
 * Pairs a discovered nearby Bluetooth device directly inside NESS via WinRT
 * DevicePairing.Custom.PairAsync (ConfirmOnly / Just-Works pairing).
 */
async function pairDevice(deviceId) {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Pairing Bluetooth in-app hanya didukung di Windows.' };
  }
  const cleanId = String(deviceId || '').trim();
  if (!cleanId || !SAFE_AEP_ID_RE.test(cleanId)) {
    return { ok: false, error: 'ID perangkat Bluetooth tidak valid.' };
  }
  const escapedId = cleanId.replace(/'/g, "''");
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function AwaitOp($op, $resType) {
  $t = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
  if (-not $t.Wait(10000)) { return $null }
  return $t.Result
}
$null = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
$dev = AwaitOp ([Windows.Devices.Enumeration.DeviceInformation]::CreateFromIdAsync('${escapedId}')) ([Windows.Devices.Enumeration.DeviceInformation])
if (-not $dev) { Write-Output '{"ok":false,"status":"NotFound"}'; exit 0 }
if ($dev.Pairing.IsPaired) { Write-Output '{"ok":true,"status":"AlreadyPaired"}'; exit 0 }
$custom = $dev.Pairing.Custom
$reg = Register-ObjectEvent -InputObject $custom -EventName PairingRequested -Action {
  $args = $Event.SourceEventArgs
  if ($args.PairingKind -eq [Windows.Devices.Enumeration.DevicePairingKinds]::ConfirmOnly) {
    $args.Accept()
  }
}
$kinds = [Windows.Devices.Enumeration.DevicePairingKinds]::ConfirmOnly
$res = AwaitOp ($custom.PairAsync($kinds)) ([Windows.Devices.Enumeration.DevicePairingResult])
Unregister-Event -SubscriptionId $reg.Id -ErrorAction SilentlyContinue
$st = [string]$res.Status
$ok = ($st -eq 'Paired' -or $st -eq 'AlreadyPaired')
Write-Output (ConvertTo-Json -InputObject @{ ok = $ok; status = $st } -Compress)
`;
  try {
    const { stdout } = await runPowerShellEncoded(psScript, 18000);
    const parsed = safeParseJsonArray(stdout)[0] || {};
    return {
      ok: Boolean(parsed.ok),
      status: parsed.status || 'Unknown',
      message: parsed.ok
        ? 'Perangkat Bluetooth berhasil dipasangkan!'
        : `Status pairing: ${parsed.status || 'Gagal (pastikan perangkat dalam mode pairing)'}`
    };
  } catch (err) {
    return { ok: false, status: 'Error', message: err.message };
  }
}

/**
 * Connects an already-paired Bluetooth audio endpoint directly inside NESS
 * using WinRT AudioPlaybackConnection (A2DP) / BluetoothDevice activation.
 */
async function connectAudioDevice(deviceNameOrId) {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Koneksi Bluetooth in-app hanya didukung di Windows.' };
  }
  const clean = String(deviceNameOrId || '').trim();
  if (!clean || !SAFE_AEP_ID_RE.test(clean)) {
    return { ok: false, error: 'Nama/ID perangkat tidak valid.' };
  }
  const escaped = clean.replace(/'/g, "''");
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function AwaitOp($op, $resType) {
  $t = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
  if (-not $t.Wait(7000)) { return $null }
  return $t.Result
}
$null = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
$null = [Windows.Media.Audio.AudioPlaybackConnection,Windows.Media.Audio,ContentType=WindowsRuntime]
$sel = [Windows.Media.Audio.AudioPlaybackConnection]::GetDeviceSelector()
$all = AwaitOp ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($sel)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
$target = $null
$macOnly = ''
if ('${escaped}' -match 'DEV_([0-9A-Fa-f]{12})') { $macOnly = $Matches[1].ToLower() }
if ($all) {
  foreach ($d in $all) {
    $dIdLow = ([string]$d.Id).ToLower() -replace '[:-]',''
    if ($d.Id -eq '${escaped}' -or ($macOnly -and $dIdLow -like "*$macOnly*") -or ($d.Name -and $d.Name -like '*${escaped}*')) { $target = $d; break }
  }
}
if ($target) {
  $conn = [Windows.Media.Audio.AudioPlaybackConnection]::TryCreateFromId($target.Id)
  if ($conn) {
    $null = $conn.StartAsync()
    $res = AwaitOp ($conn.OpenAsync()) ([Windows.Media.Audio.AudioPlaybackConnectionOpenResult])
    $st = if ($res) { [string]$res.Status } else { 'Opened' }
    Write-Output (ConvertTo-Json -InputObject @{ ok = ($st -eq 'Success' -or $st -eq 'Opened'); status = $st; name = $target.Name } -Compress)
    exit 0
  }
}
Write-Output '{"ok":false,"status":"NotAvailable","message":"Pastikan perangkat Bluetooth menyala & dalam jangkauan"}'
`;
  try {
    const { stdout } = await runPowerShellEncoded(psScript, 14000);
    const parsed = safeParseJsonArray(stdout)[0] || {};
    return {
      ok: Boolean(parsed.ok),
      status: parsed.status || 'Unknown',
      name: parsed.name || clean,
      message: parsed.ok
        ? `Tersambung ke ${parsed.name || clean}`
        : (parsed.message || 'Pastikan perangkat Bluetooth menyala & dalam jangkauan.')
    };
  } catch (err) {
    return { ok: false, status: 'Error', message: err.message };
  }
}

module.exports = {
  listPairedDevices,
  scanNearbyDevices,
  pairDevice,
  connectAudioDevice,
  filterAndNormalizeDevices
};
