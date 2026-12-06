'use strict';

// Benchmark installed/distributable Windows binaries without enabling developer fuses.
// A disposable LOCALAPPDATA root, loopback content, and profiles created by this script are the only inputs.
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const exec = promisify(execFile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const showHelp = () => console.log('Usage: node test/performance-windows.cjs --baseline <installed-1.6.3.exe> --candidate <installed-1.6.4.exe> --output <BENCHMARK_RESULTS.json> [--samples 3] [--idle-seconds 8] [--tab-counts 1,5,10,25,50,100]');
function parseArgs(values) {
  if (values.includes('--help')) return null;
  const options = { samples: 3, 'idle-seconds': 8, 'tab-counts': '1,5,10,25,50,100' };
  for (let i = 0; i < values.length; i += 2) {
    const name = values[i].replace(/^--/, '');
    if (!values[i].startsWith('--') || !['baseline', 'candidate', 'output', ...Object.keys(options)].includes(name) || !values[i + 1]) throw Error('Unknown or incomplete option ' + values[i]);
    options[name] = values[i + 1];
  }
  for (const name of ['baseline', 'candidate', 'output']) if (!options[name]) throw Error('Missing --' + name);
  for (const name of ['samples','idle-seconds']) {
    options[name] = Number(options[name]);
    if (!Number.isSafeInteger(options[name]) || options[name] < 2 || options[name] > 60) throw Error('Invalid --' + name);
  }
  options['tab-counts'] = [...new Set(String(options['tab-counts']).split(',').map(Number))];
  if (!options['tab-counts'].every(n => Number.isSafeInteger(n) && n >= 1 && n <= 100)) throw Error('Invalid --tab-counts');
  return options;
}

function distribution(values) {
  const ys = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!ys.length) return null;
  const rnd = n => Math.round(n * 100) / 100;
  function pct(n) {
    const offset = (ys.length-1)*n;
    const a = Math.floor(offset), b = Math.ceil(offset);
    return rnd(ys[a] + (ys[b]-ys[a]) * (offset-a));
  }
  return { n:ys.length, mean:rnd(ys.reduce((total,n)=>total+n,0)/ys.length), max:rnd(ys.at(-1)), p50:pct(.5), p95:pct(.95), p99:pct(.99) };
}

const psPrelude = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$rootId = [int]$env:ARYEL_BENCH_PID
`;
async function powershell(script, args = {}, timeout = 40000) {
  const compiled = Buffer.from(psPrelude + script, 'utf16le').toString('base64');
  const result = await exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', compiled],
    { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...args } });
  return result.stdout.trim();
}

const waitWindow = `
$deadline = [Diagnostics.Stopwatch]::StartNew()
while ($deadline.ElapsedMilliseconds -lt 30000) {
  $p = Get-Process -Id $rootId -ErrorAction SilentlyContinue
  if (-not $p) { throw 'Aryel exited before opening a window' }
  $p.Refresh()
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
    [Console]::WriteLine([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    exit
  }
  Start-Sleep -Milliseconds 40
}
throw 'Aryel did not open a window within 30 seconds'
`;

// Aggregate the exact process subtree. CPU time is monotonic per stable PID/creation timestamp;
// backing private bytes are not private physical RAM, and summed working sets can double-count shared pages.
const processSampler = `
$results = @()
$count = [int]$env:ARYEL_BENCH_IDLE_SECS + 1
for ($i = 0; $i -lt $count; $i++) {
  $all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate)
  $ids = [Collections.Generic.HashSet[int]]::new()
  [void]$ids.Add($rootId)
  do {
    $changed = $false
    foreach ($entry in $all) {
      if ($ids.Contains([int]$entry.ParentProcessId) -and $ids.Add([int]$entry.ProcessId)) { $changed = $true }
    }
  } while($changed)
  $since = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $procs = @()
  foreach ($id in $ids) {
    try {
      $p = Get-Process -Id $id -ErrorAction Stop
      $procs += [pscustomobject]@{
        key = "$($p.Id):$($p.StartTime.Ticks)"
        cpuMs = $p.TotalProcessorTime.TotalMilliseconds
        privateBytes = $p.PrivateMemorySize64
        workingBytes = $p.WorkingSet64
      }
    } catch { }
  }
  $results += [pscustomobject]@{ t = $since; processes = $procs }
  if ($i + 1 -lt $count) { Start-Sleep -Milliseconds 900 }
}
ConvertTo-Json -Depth 5 -Compress -InputObject @($results)
`;

const closeWindow = `
$p = Get-Process -Id $rootId -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
  [void]$p.CloseMainWindow()
  [void]$p.WaitForExit(5000)
}
`;

const sendTab = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AryelBenchForeground {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
 public static uint Owner() {
  uint id;
  GetWindowThreadProcessId(GetForegroundWindow(), out id);
  return id;
 }
}
"@
$sh = New-Object -ComObject WScript.Shell
if (-not $sh.AppActivate($rootId)) { throw 'Cannot focus the disposable Aryel window' }
Start-Sleep -Milliseconds 100
if ([AryelBenchForeground]::Owner() -ne $rootId) { throw 'Will not send keys to another application' }
$web = New-Object System.Net.WebClient
try { [void]$web.DownloadString($env:ARYEL_BENCH_MARKER) } finally { $web.Dispose() }
if ([AryelBenchForeground]::Owner() -ne $rootId) { throw 'Will not send keys to another application' }
$sh.SendKeys('^' + $env:ARYEL_BENCH_TAB)
`;

function fixtureLab() {
  const cases = new Map();
  const light = '<main><h1>Aryel local fixture</h1><p>Repeatable local navigation benchmark.</p></main>';
  const complex = '<main>' + Array.from({length: 2200}, (_,i)=>'<article><strong>Row '+i+'</strong><p>A controlled long page for layout.</p></article>').join('') + '</main>';
  const s = http.createServer((req,res)=>{
    const [,kind,token,label] = new URL(req.url, 'http://127.0.0.1').pathname.split('/');
    const record = cases.get(token);
    res.setHeader('Cache-Control','no-store');
    if (!record) { res.writeHead(404).end(); return; }
    const id = Number(label);
    if (kind === 'marker') { record.marker = { id, t: performance.now(), result: null }; res.end('OK'); return; }
    if (kind === 'signal') {
      const at = performance.now();
      if (!record.shown.has(id)) record.shown.set(id, at);
      if (record.marker?.id === id && record.marker.result === null && at >= record.marker.t) record.marker.result = at - record.marker.t;
      res.writeHead(204).end(); return;
    }
    if (kind !== 'case') { res.writeHead(404).end(); return; }
    if (!record.requested.has(id)) record.requested.set(id, performance.now());
    const script = `let sent=false; function show(force=false) { if(sent&&!force||document.hidden) return;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(document.hidden)return;sent=true;fetch('/signal/${token}/${id}', {cache:'no-store',keepalive:true}).catch(()=>{});})); } document.addEventListener('visibilitychange',()=>show(true));window.addEventListener('focus',()=>show(true));show();`;
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<!doctype html><meta charset="utf-8"><title>Aryel benchmark '+id+'</title><style>body{font:16px system-ui;margin:16px}article{display:grid;grid-template-columns:8rem 1fr;border-bottom:1px solid #ccc}</style>'+(record.heavy?complex:light)+'<script>'+script+'</script>');
  });
  return { cases, server:s };
}

async function until(check, ms) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    const result = check();
    if (result !== undefined && result !== null && result !== false) return result;
    await sleep(30);
  }
  return undefined;
}

async function runInstallerBinary(exe, local, origin, laboratory, scenario, idle, switches, reuse = null) {
  const token = reuse?.token ?? randomUUID();
  const caseRecord = { requested:new Map(), shown:new Map(), heavy:scenario.heavy, marker:null };
  laboratory.cases.set(token, caseRecord);
  const target = id => origin + '/case/' + token + '/' + id;
  if (!reuse) {
    const profile = path.join(local,'Aryel','profiles','default');
    await fs.mkdir(profile, { recursive:true });
    const entries = scenario.name === 'empty-tab' ? [] : Array.from({length:scenario.tabs},(_,i)=>({url:target(i+1),title:'Bench '+(i+1)}));
    await fs.writeFile(path.join(profile,'browser.json'),JSON.stringify({welcomed:true,settings:{memorySaver:true,theme:'dark',motion:'system'},tabs:entries,selected:0}));
  }
  const start = performance.now(), startEpoch=Date.now();
  const child = spawn(exe, [], { stdio:'ignore', cwd:path.dirname(exe), env:{ ...process.env, LOCALAPPDATA:local } });
  child.on('error', () => {});
  assert.ok(child.pid,'No browser process created');
  const env = { ARYEL_BENCH_PID:String(child.pid) };
  try {
    const threshold = Number(await powershell(waitWindow,env));
    const firstRequest = scenario.name === 'empty-tab' ? undefined : await until(()=>[...caseRecord.requested.values()][0], 25000);
    const firstVisible = scenario.name === 'empty-tab' ? undefined : await until(()=>[...caseRecord.shown.values()][0], 15000);
    if (scenario.name !== 'empty-tab' && !Number.isFinite(firstVisible)) throw Error('No visible loopback marker from the Aryel tab');
    await sleep(1500);
    const samples = JSON.parse(await powershell(processSampler,{...env,ARYEL_BENCH_IDLE_SECS:String(idle)}, idle*2500+20000));
    const byPid = (s,p) => s.processes.find(q=>q.key===p.key)?.cpuMs;
    const corePercent=samples.slice(1).map((sample,i)=>{
      const last=samples[i];
      const delta=sample.processes.reduce((n,p)=>{const previous=byPid(last,p);return n+(Number.isFinite(previous)?Math.max(0,p.cpuMs-previous):0);},0);
      return Math.max(0,delta/Math.max(1,sample.t-last.t)*100);
    });
    const switchResults=[];
    let switchError=null;
    if (switches) {
      try {
        for (const to of [2,1,2,1,2,1]) {
          caseRecord.marker=null;
          await powershell(sendTab,{...env,ARYEL_BENCH_TAB:String(to),ARYEL_BENCH_MARKER:origin+'/marker/'+token+'/'+to},15000);
          const received=await until(()=>caseRecord.marker?.result,4000);
          if (Number.isFinite(received)) switchResults.push(received);
          else throw Error('No focus/visible frame marker; navigation timing is unavailable on this host.');
        }
      } catch (error) { switchError=String(error.message).split('\n')[0].slice(0,160); }
    }
    return { token, metrics:{
      newProfile:!reuse,
      windowHandleMs:Math.max(0,threshold-startEpoch),
      initialHttpRequestMs:Number.isFinite(firstRequest)?firstRequest-start:null,
      firstVisiblePageFrameAckMs:Number.isFinite(firstVisible)?firstVisible-start:null,
      observedTabsRequested:caseRecord.requested.size,
      cpuOneLogicalCorePct:distribution(corePercent),
      cpuMachinePct:distribution(corePercent.map(n=>n/os.availableParallelism())),
      processCount:distribution(samples.map(s=>s.processes.length)),
      summedWorkingSetMiB:distribution(samples.map(s=>s.processes.reduce((n,p)=>n+p.workingBytes,0)/1048576)),
      privateCommitMiB:distribution(samples.map(s=>s.processes.reduce((n,p)=>n+p.privateBytes,0)/1048576)),
      tabSwitchKeyToPageFrameAckMs:distribution(switchResults),
      tabSwitchUnavailableReason:switchError
    }};
  } finally {
    await powershell(closeWindow,env,15000).catch(()=>{});
    if (child.exitCode === null) await exec('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{timeout:8000,windowsHide:true}).catch(()=>{});
    await sleep(300);
    laboratory.cases.delete(token);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options) return showHelp();
  if (process.platform !== 'win32') throw Error('This benchmark requires an isolated Windows desktop runner.');
  const baseline=path.resolve(options.baseline), candidate=path.resolve(options.candidate);
  assert.notEqual(baseline,candidate,'Use two distinct baseline and candidate executable paths');
  for (const file of [baseline,candidate]) {
    assert.match(file, /\.exe$/i);
    assert.ok((await fs.stat(file)).isFile());
  }
  const local=await fs.mkdtemp(path.join(os.tmpdir(),'aryel-perf-'));
  const lab=fixtureLab();
  await new Promise((resolve,reject)=>lab.server.listen(0,'127.0.0.1',resolve).once('error',reject));
  const origin='http://127.0.0.1:'+lab.server.address().port;
  const output=path.resolve(options.output);
  const scenarios=[{name:'empty-tab',tabs:1},{name:'light-local-page',tabs:1},{name:'heavy-local-page',tabs:1,heavy:true},
    ...options['tab-counts'].filter(n=>n>1).map(n=>({name:'restore-'+n+'-light-tabs',tabs:n}))];
  const report={ schema:1, state:'running', generatedAt:new Date().toISOString(),
    machine:{platform:process.platform,release:os.release(),arch:process.arch,logicalCpu:os.availableParallelism(),totalMemoryMiB:Math.round(os.totalmem()/1048576)},
    methodology:{ freshProfile:'Clean Aryel data per sample; system file caches are not flushed.', warmProfile:'Repeated launch with the same disposable profile, not a second process in the same session.', local:'Loopback pages only; no external website/real user data.',
      timing:'First visible page acknowledgment comes after two animation frames plus loopback fetch. GUI window observation includes observer start/scheduling. Tab-switch timing includes key delivery and loopback notification; not renderer-only latency.',
      resources:'CPU for the surviving process tree between samples; short-lived workers can be missed. Working set may double-count shared pages; private commit is not resident memory. System monitoring introduces overhead.', ordering:'Baseline and candidate alternate first position by repetition.' },
    requested:{ samples:options.samples, idleSeconds:options['idle-seconds'], tabCounts:options['tab-counts'] }, comparisons:{}, failures:[],
    notMeasured:['GPU utilization/VRAM/hybrid path','240 Hz / frame intervals / dropped frames','event loop and renderer Long Tasks inside release executables','real-site network and media/4K','WebGL throughput','power draw','disk I/O','multiple monitors / sleep / 24h stability / leak attribution'] };
  async function save() { await fs.mkdir(path.dirname(output),{recursive:true}); await fs.writeFile(output,JSON.stringify(report,null,2)+'\n'); }
  try {
    for (const scenario of scenarios) {
      const results=report.comparisons[scenario.name]={ configuredTabs:scenario.tabs, baseline:[],candidate:[] };
      for(let sample=0;sample<options.samples;sample++){
        for(const label of (sample%2?['candidate','baseline']:['baseline','candidate'])){
          const exe=label==='baseline'?baseline:candidate;
          const profile=path.join(local,scenario.name+'-'+label+'-'+sample);
          try {
            const first=await runInstallerBinary(exe,profile,origin,lab,scenario,options['idle-seconds'],scenario.tabs===5);
            results[label].push({sample, phase:'fresh', ...first.metrics});
            if(scenario.name==='light-local-page'){
              const next=await runInstallerBinary(exe,profile,origin,lab,scenario,options['idle-seconds'],false,first);
              results[label].push({sample,phase:'warm', ...next.metrics});
            }
            console.log('PASS '+scenario.name+' '+label+' sample '+(sample+1));
          } catch (error) {
            report.failures.push({scenario:scenario.name,label,sample,error:String(error.message).slice(0,300)});
            console.warn('UNAVAILABLE '+scenario.name+' '+label+': '+String(error.message).split('\n')[0]);
          }
          await save();
        }
      }
      const metrics=['windowHandleMs','initialHttpRequestMs','firstVisiblePageFrameAckMs'];
      results.summary={};
      for(const phase of ['fresh','warm']) {
        results.summary[phase]={};
        for(const name of metrics){
          const stats=label=>distribution(results[label].filter(item=>item.phase===phase).map(item=>item[name]));
          const before=stats('baseline'),after=stats('candidate');
          if(before||after)results.summary[phase][name]={baseline:before,candidate:after,p50DeltaMs:before&&after?Math.round((after.p50-before.p50)*100)/100:null};
        }
        for (const name of ['cpuOneLogicalCorePct','cpuMachinePct','processCount','summedWorkingSetMiB','privateCommitMiB','tabSwitchKeyToPageFrameAckMs']) {
          const stats=label=>distribution(results[label].filter(item=>item.phase===phase).map(item=>item[name]?.p50));
          const before=stats('baseline'),after=stats('candidate');
          if(before||after)results.summary[phase][name]={baselineRunMedians:before,candidateRunMedians:after,p50Delta:before&&after?Math.round((after.p50-before.p50)*100)/100:null};
        }
      }
    }
    report.state=report.failures.length?'partial':'completed';
    await save();
    if (scenarios.some(s=>!report.comparisons[s.name]?.baseline.length||!report.comparisons[s.name]?.candidate.length)) process.exitCode=1;
  } finally {
    await new Promise(resolve=>lab.server.close(resolve));
    await fs.rm(local,{recursive:true,force:true,maxRetries:4,retryDelay:300}).catch(()=>{});
  }
}

if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={distribution,parseArgs,fixtureLab};
