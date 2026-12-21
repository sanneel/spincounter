"use strict";
// Browsers slow page timers down in hidden tabs, but not a worker's.
setInterval(()=>postMessage(0),500);
