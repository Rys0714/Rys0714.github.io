(() => {
  "use strict";
  const panel = document.getElementById("calibration");
  const progress = document.getElementById("progress");
  const withPreview = new URLSearchParams(location.search).get("preview") === "1";
  const clicksPerPoint = withPreview ? 3 : 5;
  const language = parent.CharacterSpyEye?.cameraLanguage(window);
  if (!language) {
    // Direct links enter through Godot so the player's saved language is available.
    location.replace(new URL("../index.html?eye-test=1", location.href));
    return;
  }
  const t = (key, values = {}) => language.messages[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
  document.documentElement.lang = language.locale;
  document.title = t("title");
  for (const element of document.querySelectorAll("[data-text]")) {
    element.textContent = t(element.dataset.text, {count: clicksPerPoint});
  }
  const preview = document.getElementById("camera-preview");
  preview.setAttribute("aria-label", t("preview_label"));
  const previewWindow = document.getElementById("preview-window");
  const positionControls = document.getElementById("position-controls");
  const startCalibration = document.getElementById("start-calibration");
  const faceHint = document.getElementById("face-hint");
  const freshnessMs = 900;
  let stopped = false;
  let tracking = false;
  let completed = 0;
  let lastPositions = null;
  let faceSeenAt = -Infinity;
  let frameTime = -1;
  let calibrationFace = null;
  let faceTimer = 0;
  let video = null;
  let stream = null;
  const send = (type, payload) => { if (!stopped) parent.CharacterSpyEye?.cameraEvent(window, type, payload); };
  const model = window.webgazer;
  const dots = [];
  const modelVideo = () => document.getElementById(model?.params.videoElementId);

  function showPreview() {
    panel.dataset.stage = "positioning";
    preview.srcObject = stream;
    previewWindow.hidden = false;
    positionControls.hidden = false;
    startCalibration.disabled = true;
    panel.hidden = false;
    send("calibration");
  }

  function hidePreview() {
    clearTimeout(faceTimer);
    previewWindow.hidden = true;
    preview.pause();
    preview.srcObject = null;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    hidePreview();
    // The media tracks belong to this page, including during WebGazer initialization.
    for (const track of stream?.getTracks() || []) track.stop();
    model?.pause().clearGazeListener().removeMouseEventListeners();
    if (modelVideo()) model.end();
  }
  window.stopEyeCamera = stop;
  window.addEventListener("pagehide", stop);
  // WebGazer processes an injected stream asynchronously after begin() returns.
  window.addEventListener("unhandledrejection", () => {
    send("error", t("interrupted"));
  });

  function onPrediction(data) {
    if (stopped) return;
    video ||= modelVideo();
    const track = stream?.getVideoTracks()[0];
    const fresh = track?.readyState === "live" && !track.muted && video &&
      !video.paused && video.readyState >= 2 && video.currentTime !== frameTime;
    const positions = model.getTracker().getPositions();
    const face = fresh && positions && positions !== lastPositions;
    frameTime = video?.currentTime ?? -1;
    lastPositions = positions;
    if (!tracking) {
      if (face) {
        faceSeenAt = performance.now();
        setCalibrationFace(true);
        clearTimeout(faceTimer);
        faceTimer = setTimeout(() => setCalibrationFace(false), freshnessMs);
      } else if (fresh || !positions) {
        setCalibrationFace(false);
      }
      return;
    }
    if (document.hidden) return;
    if (face && data?.eyeFeatures?.left && data?.eyeFeatures?.right &&
        Number.isFinite(data.x) && Number.isFinite(data.y)) {
      send("point", {x: data.x, y: data.y});
    } else if (fresh || !positions) {
      send("invalid");
    } // Duplicate video frames do not extend the parent's freshness deadline.
  }

  function setCalibrationFace(present) {
    if (!present) {
      faceSeenAt = -Infinity;
      clearTimeout(faceTimer);
    }
    if (calibrationFace === present) return;
    calibrationFace = present;
    faceHint.hidden = present;
    if (dots.length) {
      showProgress(present ? t("click_center") : (withPreview ? "" : t("no_face")));
    }
  }

  function showProgress(message) {
    progress.textContent = [message, t("progress", {count: completed})].filter(Boolean).join("　");
  }

  function sample(button) {
    if (button.hidden || button.disabled || tracking || stopped) return;
    if (performance.now() - faceSeenAt >= freshnessMs) {
      setCalibrationFace(false);
      if (!withPreview) showProgress(t("face_before_click"));
      return;
    }
    const box = button.getBoundingClientRect();
    const samples = model.getRegression()[0].getData();
    const previous = samples.length;
    model.recordScreenPosition(box.left + box.width / 2, box.top + box.height / 2, "click");
    if (model.getRegression()[0].getData().length === previous) {
      showProgress(t("no_sample"));
      return;
    }
    const count = Number(button.dataset.count) + 1;
    button.dataset.count = String(count);
    const done = count === clicksPerPoint;
    if (withPreview) {
      const label = t("point", {number: dots.indexOf(button) + 1});
      const fraction = count + "/" + clicksPerPoint;
      button.textContent = done ? "✓" : fraction;
      button.setAttribute("aria-label", label + " · " + (done ? t("done") : fraction));
      button.toggleAttribute("data-complete", done);
    } else {
      button.textContent = String(count);
    }
    if (done) {
      button.disabled = true;
      completed++;
    }
    showProgress(completed === 8 ? t("middle") : t("keep_clicking"));
    if (completed === 8) dots[4].hidden = false;
    if (completed === 9) {
      tracking = true;
      if (withPreview) {
        document.documentElement.classList.add("match-tracking");
        model.showPredictionPoints(false);
      }
      panel.hidden = true;
      hidePreview();
      send("tracking");
    }
  }

  function calibrate() {
    panel.dataset.stage = "calibrating";
    positionControls.hidden = true;
    document.getElementById("guide").hidden = false;
    for (const y of [12, 50, 88]) {
      for (const x of [10, 50, 90]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "point";
        button.dataset.count = "0";
        button.textContent = withPreview ? "0/" + clicksPerPoint : "0";
        button.setAttribute("aria-label", t("point", {number: dots.length + 1}));
        button.style.left = x + "%";
        button.style.top = y + "%";
        button.hidden = x === 50 && y === 50;
        button.onclick = () => sample(button);
        panel.appendChild(button);
        dots.push(button);
      }
    }
    showProgress(t("steady"));
    panel.hidden = false;
    send("calibration");
  }

  startCalibration.onclick = calibrate;
  document.getElementById("leave").onclick = () => send("exit");

  async function begin() {
    if (!model) { send("error", t("load_error")); return; }
    if (!navigator.mediaDevices?.getUserMedia) { send("error", t("browser_error")); return; }
    model.params.faceMeshSolutionPath = new URL("vendor/mediapipe/face_mesh", location.href).href;
    model.saveDataAcrossSessions(false).showVideoPreview(false).showPredictionPoints(false).setGazeListener(onPrediction);
    try {
      stream = await navigator.mediaDevices.getUserMedia(model.params.camConstraints);
      if (stopped) {
        // Permission may arrive after a scene change discarded this iframe.
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const track = stream.getVideoTracks()[0];
      track.addEventListener("mute", () => {
        if (tracking) send("invalid");
        else setCalibrationFace(false);
      });
      track.addEventListener("ended", () => send("error", t("disconnected")));
      if (withPreview) showPreview();
      // The existing model accepts a MediaStream without issuing a second request.
      await model.setStaticVideo(stream).begin();
      if (stopped) return;
      model.removeMouseEventListeners();
      video = modelVideo();
      if (withPreview) startCalibration.disabled = false;
      else calibrate();
    } catch (err) {
      if (stopped) return;
      const messages = {
        NotAllowedError: "denied",
        NotFoundError: "missing",
        NotReadableError: "busy"
      };
      send("error", t(messages[err?.name] || "start_error"));
    }
  }
  begin();
})();
