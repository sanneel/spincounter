"use strict";
// The guest hero: the wordmark fitted to its column, and the coin's edge.
(() => {
  const by = id => document.getElementById(id);
  const word = by("hWord");
  function fit() {
    if (!word || !word.offsetParent) return;
    const box = word.parentElement, cs = getComputedStyle(box);
    const width = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    word.style.fontSize = "100px";
    if (width > 0 && word.scrollWidth > 0) word.style.fontSize = Math.min(120, 100 * width / word.scrollWidth) + "px";
  }
  addEventListener("resize", fit);
  if (document.fonts) document.fonts.ready.then(fit);
  // the intro is shown or hidden once the state arrives
  new MutationObserver(fit).observe(by("intro"), { attributes: true, attributeFilter: ["hidden"] });
  fit();
  const coin = by("coin");
  if (coin) for (let z = -5; z <= 5; z += 1.25) { const e = document.createElement("i"); e.className = "edge"; e.style.transform = "translateZ(" + z + "px)"; coin.prepend(e); }
})();
