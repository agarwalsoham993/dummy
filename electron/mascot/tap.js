// A hidden page that holds the microphone for the wake word on macOS (there is no arecord there) and sends the audio
// to the app, which hands it to pii/listen.py. It starts when the window loads and stops when the window closes.
(async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    // sinkId none: an ordinary AudioContext also opens the speaker, which listening does not need
    const ctx = new AudioContext({ sampleRate: 16000, sinkId: { type: "none" } });
    await ctx.audioWorklet.addModule("tap-worklet.js");
    const node = new AudioWorkletNode(ctx, "tap", { numberOfOutputs: 0 });
    node.port.onmessage = (e) => window.tap.pcm(e.data);
    ctx.createMediaStreamSource(stream).connect(node);
    window.tap.ready(ctx.sampleRate);
  } catch (e) {
    window.tap.failed(String(e && e.name || e));
  }
})();
