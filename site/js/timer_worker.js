// Page timers slow down in a hidden tab. Worker timers keep their pace.
let timer;

self.addEventListener("message", ({ data: interval }) => {
  clearInterval(timer);
  if (interval) timer = setInterval(() => self.postMessage(null), interval);
});
