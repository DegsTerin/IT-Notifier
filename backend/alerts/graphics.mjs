import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dedicatedMemoryPercent } from '@it-notifier/application';

const run = promisify(execFile);
const interval = 30000;

// Retain only percentages in process memory. Each metric needs its own
// uninterrupted history. Rebuilding the reader starts a fresh window.
export function graphicsWindow(models) {
  const roles = Object.entries(models);
  if (!roles.length || roles.some(([role,model])=>!['dedicated','integrated'].includes(role) ||
      typeof model !== 'string' || !/^[A-F0-9]{4}:[A-F0-9]{4}$/.test(model)) ||
      new Set(Object.values(models)).size !== roles.length) throw Error('Invalid GPU models');
  const history = new Map();
  let lastSlot = 0;
  let lastObservation = 0;
  return (sample,now,slot=Math.floor(now/interval)*interval)=>{
    const time = sample?.observedAt;
    const current = Number.isSafeInteger(time) && time > lastObservation && time <= now &&
      time >= slot && now-time < interval && slot > lastSlot && Array.isArray(sample.adapters);
    const continuous = current && lastObservation > 0 && slot-lastSlot === interval &&
      time-lastObservation >= 15000 && time-lastObservation <= 45000;
    const rows = [];
    function record(metric,value) {
      const valid = Number.isFinite(value) && value >= 0 && value <= 100;
      const prior = continuous ? history.get(metric) : [];
      const values = valid ? [...prior,value].slice(-11) : [];
      history.set(metric,values);
      rows.push({environment:'windows-notebook',metric,values:[...values]});
    }
    for (const [role,model] of roles) {
      const matches = current ? sample.adapters.filter(a=>a?.model===model) : [];
      const adapter = matches.length===1 ? matches[0] : null;
      const id = role==='dedicated' ? 'gpu' : 'gpu-integrated';
      record(id,adapter?.usage);
      record(id+'-memory',dedicatedMemoryPercent(adapter?.dedicatedUsed,adapter?.dedicatedTotal));
    }
    lastSlot = Math.max(slot,lastSlot);
    if (current) lastObservation = time;
    return {available:rows.some(row=>row.values.length>0),rows};
  };
}

// The script path is supplied by the private installation, never the web API.
// Leave the host's PowerShell policy in force. Suppress raw child errors.
export function windowsGraphics(models,script) {
  if (typeof script !== 'string' || !/^[a-z]:\\(?:[\w .-]+\\)*read-gpu\.ps1$/i.test(script) ||
      script.split('\\').some(part=>/^[. ]+$/.test(part))) throw Error('Expected local GPU reader');
  const append = graphicsWindow(models);
  return async (signal,slot)=>{
    let sample;
    try {
      const {stdout} = await run('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-File',script],
        {signal,timeout:9000,windowsHide:true,maxBuffer:16384});
      sample = JSON.parse(stdout.replace(/^\uFEFF/,''));
    } catch { signal.throwIfAborted(); }
    return append(sample,Date.now(),slot);
  };
}
