"use strict";
// Brand pieces of the page: the giant words fitted to the width, the coin's edge,
// the two moving tapes and the sight that follows the pointer over the hero.
(() => {
  const by = id => document.getElementById(id);

  // a word as wide as its box
  const fit = (el, width) => {
    if (!el || !el.offsetParent) return;
    el.style.fontSize = "100px";
    const w = width();
    if (w > 0 && el.scrollWidth > 0) el.style.fontSize = (100 * w / el.scrollWidth) + "px";
  };
  const inner = el => { const p = el.parentElement, cs = getComputedStyle(p); return p.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
  function fitAll() {
    const spin = by("hSpin"), counter = by("hCounter"), fw = by("fw"), coin = document.querySelector(".coinbox");
    if (spin && spin.offsetParent) {
      const wide = innerWidth > 760;
      fit(spin, () => wide ? inner(spin) - coin.getBoundingClientRect().width - 24 : inner(spin) * .62);
      fit(counter, () => inner(counter) * 1.02);
    }
    fit(fw, () => fw.parentElement.clientWidth * 1.01);
  }
  addEventListener("resize", fitAll);
  if (document.fonts) document.fonts.ready.then(fitAll);
  // the intro is shown or hidden once the state arrives
  new MutationObserver(fitAll).observe(by("intro"), { attributes: true, attributeFilter: ["hidden"] });
  fitAll();

  // coin thickness: stacked copies of the mark between the two faces
  const coin = by("coin");
  if (coin) for (let z = -8; z <= 8; z += 1.5) { const e = document.createElement("i"); e.className = "edge"; e.style.transform = "translateZ(" + z + "px)"; coin.prepend(e); }

  // tapes
  const words = ["SpinCounter", "1v1", "5v5", "CS2", "aim_map", "Dust II", "Mirage", "Inferno", "Nuke", "Ancient", "Anubis"];
  for (const [id, list] of [["tape1", words], ["tape2", [...words].reverse()]]) {
    const box = by(id); if (!box) continue;
    for (let i = 0; i < 4; i++) for (const w of list) { const s = document.createElement("span"); s.className = "x"; s.textContent = w; box.append(s); }
  }

  // the sight over the hero, for mouse users
  const hero = by("hero"), ret = by("reticle");
  if (hero && ret && matchMedia("(pointer:fine)").matches) {
    hero.addEventListener("pointermove", e => { ret.style.opacity = "1"; ret.style.transform = "translate(" + e.clientX + "px," + e.clientY + "px)"; });
    hero.addEventListener("pointerleave", () => { ret.style.opacity = "0"; });
  }
})();
