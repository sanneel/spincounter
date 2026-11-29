"use strict";
// Runs before the page is drawn, so a dark-theme visitor never sees a white flash.
(()=>{
  let theme;
  try{theme=localStorage.getItem("theme");}catch{}
  if(theme!=="light"&&theme!=="dark")theme=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
  document.documentElement.dataset.theme=theme;
})();
