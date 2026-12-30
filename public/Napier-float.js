/*
 * Napier Float — a Loom-style bubble you can drop into any web page.
 *
 * Install (one line):
 *   <script src="https://napier-software-intelligence.shuzalniraula.workers.dev/Napier-float.js"></script>
 *
 * Bookmarklet:
 *   javascript:(function(){var s=document.createElement('script');s.src='https://napier-software-intelligence.shuzalniraula.workers.dev/Napier-float.js';document.body.appendChild(s)})()
 *
 * No token, no build step, no framework. The bubble drags, remembers its
 * position, and opens the full Napier board in a panel. Everything inside the
 * panel runs on Napier's own origin, so the host page cannot see your data.
 */
(function () {
  "use strict";
  if (window.__napierFloatLoaded) return;
  window.__napierFloatLoaded = true;

  var ORIGIN = "https://napier-software-intelligence.shuzalniraula.workers.dev";
  var PANEL_URL = ORIGIN + "/companion?embed=1";
  var HOST_ID = "napier-float-host";
  var POS_KEY = "napier-float-position";
  var OPEN_KEY = "napier-float-open";

  var host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    (document.body || document.documentElement).appendChild(host);
  }
  var root = host.shadowRoot || host.attachShadow({ mode: "open" });

  var css = document.createElement("style");
  css.textContent = [
    ":host{all:initial}",
    ".wrap{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}",
    ".bubble,.panel{pointer-events:auto}",
    ".bubble{position:fixed;display:flex;align-items:center;gap:8px;padding:9px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:#0b0f14;color:#f5f7fa;box-shadow:0 8px 30px rgba(0,0,0,.45);cursor:grab;user-select:none;touch-action:none;font-size:13px;font-weight:600;letter-spacing:.01em}",
    ".bubble:active{cursor:grabbing}",
    ".dot{width:8px;height:8px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 4px rgba(74,222,128,.15);flex:none}",
    ".panel{position:fixed;width:380px;height:min(600px,76vh);display:flex;flex-direction:column;border-radius:16px;overflow:hidden;border:1px solid rgba(255,255,255,.12);background:#0b0f14;box-shadow:0 20px 70px rgba(0,0,0,.6)}",
    ".bar{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.09);color:#f5f7fa;font-size:12px;font-weight:600}",
    ".bar .sub{font-weight:400;color:#8d97a3;font-size:10px;margin-left:2px}",
    ".bar a,.bar button{margin-left:auto;border:0;background:transparent;color:#9aa4b2;cursor:pointer;font-size:11px;padding:4px 6px;border-radius:6px;text-decoration:none}",
    ".bar a:hover,.bar button:hover{background:rgba(255,255,255,.08);color:#fff}",
    ".bar button.x{font-size:15px;line-height:1}",
    "iframe{flex:1;border:0;width:100%;background:#0b0f14}",
    ".hidden{display:none!important}"
  ].join("");
  root.appendChild(css);

  var wrap = document.createElement("div");
  wrap.className = "wrap";
  root.appendChild(wrap);

  var bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.setAttribute("role", "button");
  bubble.setAttribute("tabindex", "0");
  bubble.setAttribute("aria-label", "Open the floating Napier board");
  bubble.innerHTML = '<span class="dot"></span><span>Napier</span>';
  wrap.appendChild(bubble);

  var panel = document.createElement("div");
  panel.className = "panel hidden";
  panel.innerHTML =
    '<div class="bar"><span class="dot"></span><span>Napier</span>' +
    '<span class="sub">Everything · Evidence · Team</span>' +
    '<a href="' + ORIGIN + '" target="_blank" rel="noopener" title="Open Napier in a new tab">Full board ↗</a>' +
    '<button class="x" title="Close panel" aria-label="Close panel">×</button></div>' +
    '<iframe title="Napier board" loading="lazy" referrerpolicy="no-referrer"></iframe>';
  wrap.appendChild(panel);

  var frame = panel.querySelector("iframe");
  var open = false;

  function read(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) {
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* private mode — position just will not persist */
    }
  }

  var pos = read(POS_KEY, null);
  var x = pos && typeof pos.x === "number" ? pos.x : window.innerWidth - 116;
  var y = pos && typeof pos.y === "number" ? pos.y : window.innerHeight - 58;
  var drag = null;

  function clamp() {
    var w = bubble.offsetWidth || 94;
    var h = bubble.offsetHeight || 38;
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    bubble.style.left = x + "px";
    bubble.style.top = y + "px";
    var pw = Math.min(380, window.innerWidth - 8);
    var ph = Math.min(600, window.innerHeight * 0.76);
    panel.style.width = pw + "px";
    panel.style.height = ph + "px";
    var px = Math.max(4, Math.min(x - pw + w, window.innerWidth - pw - 4));
    var py = Math.max(4, Math.min(y - ph - 10, window.innerHeight - ph - 4));
    panel.style.left = px + "px";
    panel.style.top = py + "px";
  }

  function setOpen(next) {
    open = next;
    panel.classList.toggle("hidden", !open);
    if (open && !frame.src) frame.src = PANEL_URL;
    save(OPEN_KEY, open);
    clamp();
  }

  bubble.addEventListener("pointerdown", function (event) {
    if (event.button !== 0) return;
    drag = { sx: event.clientX, sy: event.clientY, ox: x, oy: y, moved: false };
    try {
      bubble.setPointerCapture(event.pointerId);
    } catch (e) {
      /* synthetic events and some embedded webviews have no pointer capture */
    }
  });
  bubble.addEventListener("pointermove", function (event) {
    if (!drag) return;
    var dx = event.clientX - drag.sx;
    var dy = event.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    x = drag.ox + dx;
    y = drag.oy + dy;
    clamp();
  });
  bubble.addEventListener("pointerup", function (event) {
    if (!drag) return;
    var moved = drag.moved;
    drag = null;
    if (!moved) setOpen(!open);
    else save(POS_KEY, { x: x, y: y });
  });
  bubble.addEventListener("pointercancel", function () {
    drag = null;
  });
  bubble.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(!open);
    }
  });
  panel.querySelector("button.x").addEventListener("click", function () {
    setOpen(false);
  });
  window.addEventListener("resize", clamp);
  window.addEventListener("message", function (event) {
    if (event.origin !== ORIGIN) return;
    if (event.data === "napier:close" || event.data === "nykst:close") setOpen(false);
  });

  clamp();
  if (read(OPEN_KEY, false)) setOpen(true);
})();
