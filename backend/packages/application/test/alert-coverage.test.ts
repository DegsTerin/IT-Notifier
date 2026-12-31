import { createHash } from 'node:crypto';
import { expect,it } from 'vitest';
import { alertInventory,alertInventoryVersion,busiestEnginePercent,dedicatedMemoryPercent,
  n03Inventory,n03Policy,previewThresholds,trafficStatus } from '../src/index.js';

it('pins both traffic directions per exporter separately and keeps three checks indirect',()=>{
  expect(n03Inventory.catalogue).toHaveLength(23);
  expect(alertInventory.catalogue).toHaveLength(29);
  expect(new Set(alertInventory.catalogue.map(d=>d.key)).size).toBe(29);
  expect(alertInventory.catalogue.filter(d=>d.coverage==='INDIRECT')).toHaveLength(3);
  expect(createHash('sha256').update(JSON.stringify(alertInventory)).digest('hex')).toBe(alertInventoryVersion);
  for (const entry of alertInventory.catalogue.slice(23)) {
    expect(trafficStatus(entry.key,100)).toBe('CLEAR');
    expect(trafficStatus(entry.key,101)).toBe('WARNING');
    expect(trafficStatus(entry.key,101,'200')).toBe('CLEAR');
    expect(trafficStatus(entry.key,null)).toBe('UNKNOWN');
    expect(trafficStatus(entry.key,NaN)).toBe('UNKNOWN');
  }
  expect(()=>trafficStatus('foreign',100)).toThrow();
});
it('aggregates process rates per engine and selects the busiest engine of each physical adapter',()=>{
  const rows = [
    {adapter:'dedicated',engine:1,process:1,secondsPerSecond:0.5},
    {adapter:'dedicated',engine:1,process:2,secondsPerSecond:0.3},
    {adapter:'dedicated',engine:2,process:1,secondsPerSecond:0.75},
    {adapter:'integrated',engine:1,process:1,secondsPerSecond:0.95},
  ];
  expect(busiestEnginePercent('dedicated',rows)).toBe(80);
  expect(busiestEnginePercent('integrated',rows)).toBe(95);
  expect(busiestEnginePercent('absent',rows)).toBeNull();
  expect(busiestEnginePercent('dedicated',[...rows,rows[0]!])).toBeNull();
  for (const rate of [-1,NaN,0.5]) {
    expect(busiestEnginePercent('dedicated',[...rows,{...rows[0]!,process:3,secondsPerSecond:rate}])).toBeNull();
  }
});
it('requires a verified dedicated capacity and never substitutes shared memory',()=>{
  expect(dedicatedMemoryPercent(90,100)).toBe(90);
  expect(dedicatedMemoryPercent(0,100)).toBe(0);
  for (const capacity of [0,-1,NaN,89]) expect(dedicatedMemoryPercent(90,capacity)).toBeNull();
});

it('previews configurable limits without activating critical or GPU rules on the pinned scope',()=>{
  const {settings,policy} = previewThresholds({cpuCritical:94,gpuWarning:86,dedicatedCritical:96});
  expect(settings).toMatchObject({gpuWarning:86,gpuCritical:98,dedicatedWarning:90,dedicatedCritical:96});
  expect(policy.profile).toBe('synthetic');
  expect(Object.keys(policy.rules)).toEqual(Object.keys(n03Policy.rules));
  for (const [key,rule] of Object.entries(policy.rules)) {
    if (!('warning' in rule)) continue;
    expect(n03Policy.rules[key]).not.toHaveProperty('critical');
    const above = {cpu:94,memory:95,disk:90}[rule.kind];
    expect(rule.critical).toMatchObject({above,recovery:{atOrBelow:above-5,window:{durationMs:120000}}});
    expect(rule.confirmation.durationMs).toBe(300000);
  }
  for (const invalid of [{cpuCritical:85},{memoryCritical:101},{diskCritical:NaN},{gpuWarning:98},
    {dedicatedCritical:90},{gpuCritical:Infinity},{gpuWarning:0},{gpuWarning:91,other:1}]) {
    expect(()=>previewThresholds(invalid)).toThrow();
  }
});
