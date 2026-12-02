/* Viewport coordinates are CSS pixels. Godot resolves the current card layout. */
(() => {
  "use strict";
  const cameraURL = new URL("camera.html", document.currentScript.src);
  const probes = new Map();
  let serial = 0;
  let receiver = null;
  let frame = null;
  let language = null;
  let watchdog = 0;
  const params = new URLSearchParams(location.search);
  let testRoute = params.get("eye-test") === "1";
  let matchRoute = params.get("eye-match") === "4";
  const freshnessMs = 900;
  let lastPredictionAt = null;

  const send = (event) => receiver?.(JSON.stringify(event));
  const status = (message) => send({type: "status", message});

  function sendPosition(type, x, y, id) {
    const box = document.getElementById("canvas").getBoundingClientRect();
    send({type, x, y, id, left: box.left, top: box.top, width: box.width, height: box.height});
  }

  function invalidate(stale = false) {
    clearTimeout(watchdog);
    if (lastPredictionAt !== null) {
      const expired = performance.now() - lastPredictionAt >= freshnessMs;
      lastPredictionAt = null;
      send({type: "invalid", stale: stale || expired});
    }
  }

  function closeCamera() {
    const old = frame;
    frame = null; // Discard any late result from a previous permission request.
    clearTimeout(watchdog);
    lastPredictionAt = null;
    if (old) {
      try { old.contentWindow.stopEyeCamera?.(); } finally { old.remove(); }
    }
  }

  function exit() {
    closeCamera();
    const url = new URL(location.href);
    url.searchParams.delete("eye-test");
    history.replaceState(history.state, "", url);
  }

  function start(mode, locale, messagesJSON) {
    if (!receiver || frame) return;
    language = {locale, messages: JSON.parse(messagesJSON)};
    send({type: "reset"});
    status(language.messages.permission);
    frame = document.createElement("iframe");
    frame.title = language.messages.title;
    frame.allow = "camera 'self'";
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:10;background:transparent;pointer-events:none";
    const url = new URL(cameraURL);
    if (mode === "match") url.searchParams.set("preview", "1");
    frame.src = url.href;
    document.body.appendChild(frame);
  }

  window.CharacterSpyEye = {
    takeRoute() { const requested = testRoute; testRoute = false; return requested; },
    takeMatchRoute() { const requested = matchRoute; matchRoute = false; return requested; },
    attach(callback) { receiver = callback; },
    detach() { closeCamera(); receiver = null; },
    start, exit,
    cameraLanguage(source) { return frame && source === frame.contentWindow ? language : null; },
    // Diagnostic probes use the same conversion as predictions and never train or alter the game.
    probe(x, y) {
      if (!receiver || !Number.isFinite(x) || !Number.isFinite(y)) return Promise.reject(new Error("Eye test is not ready"));
      const id = String(++serial);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { probes.delete(id); reject(new Error("Godot probe timed out")); }, 2000);
        probes.set(id, (hit) => { clearTimeout(timer); resolve(hit); });
        sendPosition("probe", x, y, id);
      });
    },
    reportProbe(id, hit) { const done = probes.get(id); probes.delete(id); done?.(hit); },
    cameraEvent(source, type, payload) {
      if (!frame || source !== frame.contentWindow) return;
      switch (type) {
        case "calibration":
          frame.style.pointerEvents = "auto";
          break;
        case "tracking":
          frame.style.pointerEvents = "none";
          document.getElementById("canvas").focus({preventScroll: true});
          send({type: "tracking"});
          break;
        case "point": {
          if (document.hidden || !Number.isFinite(payload?.x) || !Number.isFinite(payload?.y)) { invalidate(); break; }
          const now = performance.now();
          // Timers can be suspended. Close the old visit before accepting a late frame.
          if (lastPredictionAt !== null && now - lastPredictionAt >= freshnessMs) invalidate(true);
          if (!frame || source !== frame.contentWindow) break;
          const bounds = frame.getBoundingClientRect();
          const x = bounds.left + payload.x * bounds.width / source.innerWidth;
          const y = bounds.top + payload.y * bounds.height / source.innerHeight;
          if (!Number.isFinite(x) || !Number.isFinite(y)) { invalidate(); break; }
          lastPredictionAt = now;
          clearTimeout(watchdog);
          watchdog = setTimeout(() => invalidate(true), freshnessMs);
          sendPosition("point", x, y);
          break;
        }
        case "invalid": invalidate(); break;
        case "error":
          invalidate();
          closeCamera();
          send({type: "error", message: payload});
          break;
        case "exit": send({type: "exit"}); break;
      }
    }
  };
  document.addEventListener("visibilitychange", () => { if (document.hidden) invalidate(); });
  window.addEventListener("pagehide", () => {
    if (frame) {
      invalidate();
      closeCamera();
      send({type: "error", message: language.messages.closed});
    }
  });
})();
