// Hands the microphone's raw samples to the page in small chunks; the page cuts them into 20 ms Opus frames.
class MicTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice());
    return true;
  }
}
registerProcessor("mic-tap", MicTap);
