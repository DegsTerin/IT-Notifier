export const patterns = {
  'incident.warning': { label: 'Warning', tones: [660, 660], duration: 0.15, strength: 0.75 },
  'incident.critical': { label: 'Critical', tones: [880, 880, 880], duration: 0.18, strength: 1 },
  'incident.escalated': { label: 'Escalation', tones: [523, 659, 880], duration: 0.17, strength: 0.9 },
  'incident.resolved': { label: 'Resolved', tones: [659, 523], duration: 0.2, strength: 0.5 },
  'source.unavailable': { label: 'Source unavailable', tones: [294, 247], duration: 0.21, strength: 0.8 },
  'source.recovered': { label: 'Source recovered', tones: [784], duration: 0.14, strength: 0.6 },
};
const alerts = { ...patterns, test: { tones: [523, 659, 784], duration: 0.18, strength: 0.75 } };

export function alertAudio(onStateChange?: (running: boolean) => void) {
  let audio: AudioContext | undefined;
  let output: GainNode | undefined;
  let strength = 1;
  const voices = new Map<OscillatorNode, GainNode>();

  function release(oscillator: OscillatorNode) {
    const envelope = voices.get(oscillator);
    if (!envelope) return;
    oscillator.onended = null;
    oscillator.disconnect();
    envelope.disconnect();
    voices.delete(oscillator);
    if (!voices.size) {
      output?.disconnect();
      output = undefined;
    }
  }

  function mute() {
    for (const oscillator of voices.keys()) {
      try { oscillator.stop(); } catch { /* Start may have failed. */ }
      release(oscillator);
    }
    output?.disconnect();
    output = undefined;
  }

  async function unlock() {
    if (typeof AudioContext !== 'function') throw new Error('Audio unsupported');
    if (!audio || audio.state === 'closed') {
      mute();
      audio = new AudioContext();
      audio.onstatechange = () => {
        const running = audio?.state === 'running';
        if (!running) mute();
        onStateChange?.(running);
      };
    }
    const context = audio;
    if (context.state !== 'running') {
      let timer: number | undefined;
      try {
        await Promise.race([context.resume(), new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error('Audio blocked')), 3000);
        })]);
      } finally { window.clearTimeout(timer); }
    }
    if (context !== audio || context.state !== 'running') throw new Error('Audio blocked');
  }

  function gain(volume: number) {
    return Math.max(0, Math.min(volume, 100)) * 0.002 * strength;
  }

  function setVolume(volume: number) {
    if (!volume) mute();
    else if (output && audio) output.gain.setTargetAtTime(gain(volume), audio.currentTime, 0.01);
  }

  function play(type: string, volume: number) {
    if (document.visibilityState !== 'visible' || !Object.hasOwn(alerts, type) || !volume || voices.size) return false;
    if (audio?.state !== 'running') throw new Error('Audio blocked');
    const pattern = alerts[type as keyof typeof alerts];
    const now = audio.currentTime;
    try {
      output = audio.createGain();
      strength = pattern.strength;
      output.gain.value = gain(volume);
      output.connect(audio.destination);
      for (const [i, hz] of pattern.tones.entries()) {
        const start = now + i * (pattern.duration + 0.055);
        const end = start + pattern.duration;
        const oscillator = audio.createOscillator();
        const envelope = audio.createGain();
        voices.set(oscillator, envelope);
        oscillator.onended = () => release(oscillator);
        oscillator.frequency.value = hz;
        envelope.gain.setValueAtTime(0, start);
        envelope.gain.linearRampToValueAtTime(1, start + 0.015);
        envelope.gain.exponentialRampToValueAtTime(0.001, end - 0.005);
        oscillator.connect(envelope);
        envelope.connect(output);
        oscillator.start(start);
        oscillator.stop(end);
      }
      return true;
    } catch (error) {
      mute();
      throw error;
    }
  }

  function close() {
    mute();
    const context = audio;
    audio = undefined;
    if (context) {
      context.onstatechange = null;
      if (context.state !== 'closed') void context.close().catch(() => {});
    }
  }
  return { unlock, play, setVolume, mute, ready: () => audio?.state === 'running', close };
}
