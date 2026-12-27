(function () {
  "use strict";

  var R = window.PatternRecipe;
  var WORKER = (window.PATTERN_FORGE_WORKER_URL || "").replace(/\/$/, "");
  var CHIPS = [
    "hybrid crystal lattice",
    "sine twist helix",
    "extreme hedgehog knurl",
    "maze channels",
    "dragon scales",
    "Japanese waves",
    "tactical cheese grater",
    "my cat walked across the CAD file",
    "titanium waffle iron",
    "cosmic pickle",
    "overpriced $377 AI hype pattern",
    "grandma's doily in Grade 5 Ti"
  ];
  var SURPRISE = [
    "storm-lit dragon scales with cobalt pockets",
    "quiet Japanese sine twist, natural + dark blue",
    "sun-baked topographic canyon in bronze",
    "hypercar intake vents, raw titanium",
    "honeycomb stealth, raw titanium",
    "lunar meteorite craters on brass-gold",
    "art deco hyper torque helix",
    "tactical cheese grater but make it boutique",
    "my cat walked across the CAD file, cobalt pockets",
    "overpriced $377 AI hype pattern"
  ];

  var els = {};
  var view;
  var mode = "sandbox";
  var commission = R.COMMISSIONS[0];
  var lastPrompt = "";
  var busy = false;
  var chaos = false;

  function $(id) { return document.getElementById(id); }

  function setStatus(kind, text) {
    els.status.dataset.kind = kind;
    els.status.textContent = text;
  }

  function fillChips() {
    els.chips.innerHTML = "";
    CHIPS.forEach(function (label) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "pf-chip" + (/cheese|cat |waffle|pickle|377|doily/.test(label) ? " pf-chip-silly" : "");
      b.textContent = label;
      b.addEventListener("click", function () {
        els.prompt.value = label;
        forge(label);
      });
      els.chips.appendChild(b);
    });
  }

  function readControls(recipe) {
    recipe = R.validateRecipe(recipe);
    recipe.scale = Number(els.scale.value);
    recipe.depth = Number(els.depth.value);
    recipe.twist = Number(els.twist.value);
    recipe.voltage = Number(els.voltage.value);
    recipe.finish = R.finishFromVoltage(recipe.voltage);
    recipe.twoTone = els.twoTone.checked;
    recipe.accentVoltage = Number(els.accent.value);
    return R.validateRecipe(recipe);
  }

  function writeControls(recipe) {
    els.scale.value = recipe.scale;
    els.depth.value = recipe.depth;
    els.twist.value = recipe.twist;
    els.voltage.value = recipe.voltage;
    els.twoTone.checked = !!recipe.twoTone;
    els.accent.value = recipe.accentVoltage;
    els.scaleOut.textContent = recipe.scale.toFixed(2);
    els.depthOut.textContent = recipe.depth.toFixed(2);
    els.twistOut.textContent = recipe.twist.toFixed(2);
    els.voltOut.textContent = recipe.voltage + " V · " + recipe.finish;
    els.accentOut.textContent = recipe.accentVoltage + " V";
    els.model.textContent = recipe.model;
    els.note.textContent = recipe.note;
    els.family.textContent = recipe.family;
    els.price.textContent = recipe.price;
    els.drop.textContent = recipe.drop;
    updateChatter(recipe);
  }

  function updateChatter(recipe) {
    var level = R.chatterLevel(recipe, chaos);
    if (!level) { els.chatter.hidden = true; return; }
    els.chatter.hidden = false;
    els.chatter.textContent = level === "scream" ? "END MILL SCREAMING" : "TOOL CHATTER!";
    els.chatter.dataset.level = level;
  }

  function applyRecipe(recipe, source, prompt, animate) {
    recipe = R.validateRecipe(recipe);
    lastPrompt = prompt || lastPrompt;
    view.chaos = chaos;
    if (view.setPrompt) view.setPrompt(lastPrompt);
    view.setRecipe(recipe);
    writeControls(recipe);
    setStatus(source === "workers" ? "workers" : "local", source === "workers" ? "Workers AI" : "Local Engine");
    if (animate) view.startMill();
    else if (view.setMill) view.setMill(1);
    else view.mill = 1;
    if (mode === "commission") showScore(recipe);
    else els.score.hidden = true;
  }

  function showScore(recipe) {
    var s = R.scoreCommission(recipe, commission);
    els.score.hidden = false;
    els.scoreTotal.textContent = s.total;
    els.scoreCraft.textContent = s.craft;
    els.scoreGrip.textContent = s.grip;
    els.scoreMatch.textContent = s.match;
    els.scoreFeed.textContent = s.feedback;
  }

  function fetchWorker(prompt) {
    if (!WORKER) return Promise.reject(new Error("no-worker"));
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    return fetch(WORKER + "/recipe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prompt }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (res.status === 429) throw new Error("quota");
      if (!res.ok) throw new Error("bad");
      return res.json();
    }).then(function (data) {
      return R.validateRecipe(data.recipe || data, R.hash(prompt));
    }).catch(function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function forge(prompt) {
    prompt = R.sanitizeText(prompt || els.prompt.value, 280);
    if (!prompt) prompt = "sine twist helix";
    els.prompt.value = prompt;
    if (busy) return;
    busy = true;
    els.forge.disabled = true;
    setStatus("wait", WORKER ? "Asking the mill…" : "Local Engine");

    var local = R.localRecipeFromPrompt(prompt);
    fetchWorker(prompt).then(function (rec) {
      rec.seed = rec.seed || local.seed;
      if (!rec.price) rec.price = local.price;
      if (!rec.drop) rec.drop = local.drop;
      if (!rec.stamp) rec.stamp = local.stamp;
      applyRecipe(rec, "workers", prompt, true);
    }).catch(function () {
      applyRecipe(local, "local", prompt, true);
    }).then(function () {
      busy = false;
      els.forge.disabled = false;
    });
  }

  function setMode(next) {
    mode = next;
    els.tabSandbox.setAttribute("aria-selected", mode === "sandbox" ? "true" : "false");
    els.tabCommission.setAttribute("aria-selected", mode === "commission" ? "true" : "false");
    els.brief.hidden = mode !== "commission";
    if (mode === "commission") {
      renderBrief();
      showScore(view.recipe);
    } else els.score.hidden = true;
  }

  function renderBrief() {
    els.briefWho.textContent = commission.collector;
    els.briefText.textContent = commission.brief;
    els.briefMeta.textContent = commission.vibe + " · " + commission.family + " · " + commission.finish + " · " + commission.grip + " grip";
  }

  function downloadCard() {
    view.stampUntil = 0;
    view.draw();
    var card = view.exportCard({ model: view.recipe.model, prompt: lastPrompt });
    card.toBlob(function (blob) {
      if (!blob) return;
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = (view.recipe.model || "pattern-forge").replace(/\s+/g, "-").toLowerCase() + "-pen-card.png";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }, "image/png");
  }

  function bindCameras() {
    var buttons = document.querySelectorAll(".pf-cam");
    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var preset = btn.getAttribute("data-preset");
        if (view.setPreset) view.setPreset(preset);
        buttons.forEach(function (other) {
          other.setAttribute("aria-pressed", other === btn ? "true" : "false");
        });
      });
    });
  }

  function bindControls() {
    ["scale", "depth", "twist", "voltage", "accent"].forEach(function (id) {
      els[id].addEventListener("input", function () {
        var rec = readControls(view.recipe);
        rec.model = view.recipe.model;
        rec.note = view.recipe.note;
        rec.price = view.recipe.price;
        rec.drop = view.recipe.drop;
        rec.stamp = view.recipe.stamp;
        rec = R.validateRecipe(rec);
        view.setRecipe(rec);
        writeControls(rec);
        if (view.setMill) view.setMill(1);
        else view.mill = 1;
        if (mode === "commission") showScore(rec);
      });
    });
    els.twoTone.addEventListener("change", function () {
      var rec = readControls(view.recipe);
      rec.model = view.recipe.model;
      rec.note = view.recipe.note;
      rec.price = view.recipe.price;
      rec.drop = view.recipe.drop;
      rec.stamp = view.recipe.stamp;
      rec = R.validateRecipe(rec);
      view.setRecipe(rec);
      writeControls(rec);
      if (mode === "commission") showScore(rec);
    });
  }

  function init() {
    els.prompt = $("pf-prompt");
    els.chips = $("pf-chips");
    els.forge = $("pf-forge");
    els.surprise = $("pf-surprise");
    els.status = $("pf-status");
    els.scale = $("pf-scale");
    els.depth = $("pf-depth");
    els.twist = $("pf-twist");
    els.voltage = $("pf-voltage");
    els.accent = $("pf-accent");
    els.twoTone = $("pf-twotone");
    els.scaleOut = $("pf-scale-out");
    els.depthOut = $("pf-depth-out");
    els.twistOut = $("pf-twist-out");
    els.voltOut = $("pf-volt-out");
    els.accentOut = $("pf-accent-out");
    els.model = $("pf-model");
    els.note = $("pf-note");
    els.family = $("pf-family");
    els.price = $("pf-price");
    els.drop = $("pf-drop");
    els.chatter = $("pf-chatter");
    els.replay = $("pf-replay");
    els.sound = $("pf-sound");
    els.chaos = $("pf-chaos");
    els.download = $("pf-download");
    els.tabSandbox = $("pf-tab-sandbox");
    els.tabCommission = $("pf-tab-commission");
    els.brief = $("pf-brief");
    els.briefWho = $("pf-brief-who");
    els.briefText = $("pf-brief-text");
    els.briefMeta = $("pf-brief-meta");
    els.nextBrief = $("pf-next-brief");
    els.score = $("pf-score");
    els.scoreTotal = $("pf-score-total");
    els.scoreCraft = $("pf-score-craft");
    els.scoreGrip = $("pf-score-grip");
    els.scoreMatch = $("pf-score-match");
    els.scoreFeed = $("pf-score-feed");

    view = new window.PatternRender.PenView($("pf-canvas"));
    view.ensureLoop();
    fillChips();
    bindControls();
    bindCameras();

    els.forge.addEventListener("click", function () { forge(); });
    els.prompt.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); forge(); }
    });
    els.surprise.addEventListener("click", function () {
      var p = SURPRISE[Math.floor(Math.random() * SURPRISE.length)];
      els.prompt.value = p;
      forge(p);
    });
    els.replay.addEventListener("click", function () { view.chaos = chaos; view.startMill(); });
    els.sound.addEventListener("click", function () {
      view.audioOn = !view.audioOn;
      els.sound.setAttribute("aria-pressed", view.audioOn ? "true" : "false");
      els.sound.textContent = view.audioOn ? "Sound on" : "Sound off";
      if (!view.audioOn) view.stopAudio();
    });
    els.chaos.addEventListener("click", function () {
      chaos = !chaos;
      view.chaos = chaos;
      els.chaos.setAttribute("aria-pressed", chaos ? "true" : "false");
      els.chaos.textContent = chaos ? "Chaos / Stupid Mode on" : "Chaos / Stupid Mode";
      updateChatter(view.recipe);
    });
    els.download.addEventListener("click", downloadCard);
    els.tabSandbox.addEventListener("click", function () { setMode("sandbox"); });
    els.tabCommission.addEventListener("click", function () { setMode("commission"); });
    els.nextBrief.addEventListener("click", function () {
      commission = R.nextCommission(commission.id, Date.now());
      renderBrief();
      if (mode === "commission") showScore(view.recipe);
    });

    setStatus("local", "Local Engine");
    applyRecipe(R.localRecipeFromPrompt("sine twist helix"), "local", "sine twist helix", false);
    els.prompt.value = "";
    setMode("sandbox");
  }

  function boot() {
    if (!window.PatternRender || !window.PatternMaps) {
      window.addEventListener("pattern-render-ready", boot, { once: true });
      return;
    }
    init();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
