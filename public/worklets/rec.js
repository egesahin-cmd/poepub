/* SAMPLER recorder. Copies what comes in and posts it to the page: { ch: [Float32Array, ...] },
   every channel the same length. It ends on a 'stop' message. No parameters.

   Two things are deliberate:
   - It posts every 512 frames (about 11 ms), not every 128: a third of the messages and of the
     small arrays made on the audio thread. The page builds the take from what has arrived, so at
     most this much of the tail is not in it.
   - A block with no channels (nothing upstream is sounding) is written as silence. Skipping it
     would make the take shorter than the time it covers. */
class SmpRec extends AudioWorkletProcessor {
  constructor(o) {
    super();
    var n = (o && o.processorOptions && o.processorOptions.channels) || 2, self = this;
    this.n = n; this.size = 512; this.at = 0; this.on = true;
    this.buf = []; for (var c = 0; c < n; c++) this.buf.push(new Float32Array(this.size));
    this.port.onmessage = function (e) { if (e.data === 'stop') { self.on = false; self.flush(); } };
  }
  flush() {
    if (!this.at) return;
    var out = [], move = [];
    for (var c = 0; c < this.n; c++) { var a = this.buf[c].slice(0, this.at); out.push(a); move.push(a.buffer); }
    this.at = 0;
    this.port.postMessage({ ch: out }, move);
  }
  process(inputs) {
    if (!this.on) return false;
    var inp = inputs[0], len = inp && inp.length ? inp[0].length : 128, done = 0;
    while (done < len) {
      var take = Math.min(len - done, this.size - this.at);
      for (var c = 0; c < this.n; c++) {
        var src = inp && inp.length ? inp[Math.min(c, inp.length - 1)] : null;
        if (src) this.buf[c].set(src.subarray(done, done + take), this.at);
        else this.buf[c].fill(0, this.at, this.at + take);
      }
      this.at += take; done += take;
      if (this.at === this.size) this.flush();
    }
    return true;
  }
}
registerProcessor('smp-rec', SmpRec);
