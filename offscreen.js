let context;
let oscillator;
let pulse;
function play() {
  if (context) { context.resume().catch(console.error); return; }
  context = new AudioContext();
  oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'triangle';
  // A continuous two-tone siren, synthesized locally, with gentle attack.
  const lfo = context.createOscillator();
  const sweep = context.createGain();
  lfo.frequency.value = 1.8;
  sweep.gain.value = 260;
  oscillator.frequency.value = 780;
  lfo.connect(sweep).connect(oscillator.frequency);
  gain.gain.setValueAtTime(0, context.currentTime);
  gain.gain.linearRampToValueAtTime(0.22, context.currentTime + 0.15);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start();
  lfo.start();
  context.resume().catch(console.error);
  pulse = setInterval(() => {
    chrome.runtime.sendMessage({ target: 'worker', command: 'audioPulse' }).then(result => {
      if (result?.state && result.state.phase !== 'ringing') {
        clearInterval(pulse);
        context.close().catch(console.error);
        context = undefined;
      }
    }).catch(console.error);
  }, 7000);
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id === chrome.runtime.id && message.target === 'audio' && message.command === 'play') {
    play(); respond({ playing: true });
  }
});
