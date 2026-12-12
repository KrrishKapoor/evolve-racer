// Injected with page.addInitScript before the site loads. It is a capture hook that lives
// only in the recording browser: the game's code is not changed.
//
// The hero advances its simulation once per requestAnimationFrame (1x and 4x modes).
// Taking 4K screenshots is far slower than 60 fps, so we take over the frame clock:
// rAF callbacks queue up and only run when the capture script calls __cap.step(),
// and performance.now() returns virtual time. Each step waits for the sim worker
// to answer its frame request, so every captured frame is one exact sim step.
(() => {
  const realNow = performance.now.bind(performance);
  let virt = realNow();
  let queue = [];
  let pending = 0;
  const waiters = [];
  const settle = () => { if (pending === 0) while (waiters.length) waiters.shift()(); };

  window.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
  window.cancelAnimationFrame = () => {};
  performance.now = () => virt;

  const RealWorker = window.Worker;
  window.Worker = class extends RealWorker {
    constructor(...a) {
      super(...a);
      this.addEventListener('message', (e) => {
        // Settle on a macrotask: this listener runs before the game's own onmessage handler,
        // and resuming the capture loop in between would skip the game's next tick().
        if (e.data && e.data.type === 'frame') setTimeout(() => { pending = Math.max(0, pending - 1); settle(); }, 0);
      });
    }
    postMessage(m, t) {
      if (m && m.type === 'frame') pending++;
      if (m && m.type === 'reset') pending = 0; // replies from an old epoch still arrive, but never block
      return super.postMessage(m, t);
    }
  };

  window.__cap = {
    // Run `n` animation frames of `dt` ms each, waiting for the worker after every one.
    async step(n = 1, dt = 1000 / 60) {
      for (let i = 0; i < n; i++) {
        virt += dt;
        const q = queue; queue = [];
        for (const cb of q) cb(virt);
        if (pending > 0) await Promise.race([new Promise((r) => waiters.push(r)), new Promise((r) => setTimeout(r, 2000))]);
      }
    },
    stats() { return Object.assign({}, window.__evolve); },
  };
})();
