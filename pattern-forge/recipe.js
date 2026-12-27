/* Pattern Forge milling recipe: schema, clamp/validate, and the local prompt engine.
   Works in the browser (window.PatternRecipe) and in Node tests (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PatternRecipe = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var FAMILIES = ["voronoi", "wave", "guilloche", "cellular", "topo", "dragon", "circuit", "craters"];
  var FINISHES = ["raw", "bronze", "purple", "cobalt", "gold", "teal", "green"];
  var FINISH_VOLTAGE = { raw: 0, bronze: 18, purple: 28, cobalt: 42, gold: 56, teal: 72, green: 92 };

  var FAMILY_WORDS = {
    voronoi: ["voronoi", "cell", "cells", "organic", "shatter", "cracked", "crystal", "hybrid crystal", "pebble", "foam", "doily"],
    wave: ["wave", "waves", "japanese", "seigaiha", "ocean", "sea", "tide", "ripple", "water", "sine", "sine twist", "nami"],
    guilloche: ["guilloche", "flute", "flutes", "spiral", "helix", "art deco", "deco", "hyper torque", "torque", "lathe", "barley"],
    cellular: ["honeycomb", "hex", "hexagon", "knurl", "knurling", "stealth", "mesh", "grid", "waffle", "hedgehog", "weave", "cheese", "grater"],
    topo: ["topo", "topographic", "contour", "canyon", "map", "terrain", "ridge", "elevation", "mountain"],
    dragon: ["dragon", "scale", "scales", "wyrm", "reptile", "serpent", "skin", "armor", "cat walked", "cad file"],
    circuit: ["circuit", "pcb", "trace", "maze", "chip", "hypercar", "intake", "blade", "blades", "cyber", "pickle"],
    craters: ["crater", "craters", "meteor", "meteorite", "moon", "lunar", "impact", "cosmic"]
  };

  var FINISH_WORDS = {
    raw: ["raw", "bare", "natural", "silver", "stonewash", "blasted", "machine finish", "grade 5"],
    bronze: ["bronze", "brown", "copper", "amber"],
    purple: ["purple", "violet", "magenta", "lilac"],
    cobalt: ["cobalt", "blue", "navy", "azure", "sapphire", "dark blue"],
    gold: ["gold", "golden", "brass", "yellow"],
    teal: ["teal", "cyan", "turquoise", "aqua"],
    green: ["green", "emerald", "olive", "forest", "pickle"]
  };

  var MOOD = {
    aggressive: ["aggressive", "tactical", "stealth", "deep", "heavy", "bold", "chunky", "extreme", "cheese"],
    delicate: ["delicate", "fine", "subtle", "light", "quiet", "minimal", "soft", "doily"],
    wild: ["wild", "chaos", "chaotic", "twisted", "helix", "stupid", "cat", "hype"]
  };

  var NOTES = [
    "Machine time is the real flex. The prompt took nine seconds. The mill took a personality.",
    "Looks like a boutique drop. Feels like someone whispered 'make it expensive' at a CAM file.",
    "Two-tone only works if the pockets stay darker than your group chat after a restock.",
    "Grip is honest. The price tag is doing community theater.",
    "If a collector asks whether AI designed this, smile and talk about step-over.",
    "Deep pockets, shallow lore. Carry it anyway.",
    "This would sell out in 0.4s if the listing photo had more mystery and less honesty."
  ];

  var ROASTS = [
    "Collector bait with a machining degree. Still a pen. Still going in a cup of other pens.",
    "The listing will say 'one of one.' Your desk already has three cousins.",
    "Hype: immaculate. Wallet: filing a complaint. Mill: unbothered.",
    "Somebody is about to type 'grail' with a straight face. Let them.",
    "Tariffs not included. Taste not included. Titanium included, which is the important part."
  ];

  var MODELS = {
    voronoi: ["Hybrid Crystal Adjacent", "Cathedral of Pockets", "Doily Protocol"],
    wave: ["Sine Twist Apology", "Tide With Opinions", "Harbor Flex R2"],
    guilloche: ["Hyper Torque Fanfic", "Deco After Dark", "Helix With Lore"],
    cellular: ["Extreme Hedgehog Intern", "Tactical Cheese Grater", "Weave Me Maybe"],
    topo: ["Canyon Invoice", "Contour With Lore", "Ridge Line Flex"],
    dragon: ["Skelly Dragon Cosplay", "Scale Runner Esq.", "Wyrm Click Bait"],
    circuit: ["Hypercar R3 Homage", "Maze of Poor Decisions", "Intake of Destiny"],
    craters: ["Moon Unit", "Impact Invoice", "Lunar Drop 0.3s"]
  };

  var PRICES = [
    "$377 + tariffs",
    "$377, feelings extra",
    "$412 after 'machine time'",
    "$377 if you don't ask about the prompt",
    "Drop of 1 of 1 — Sold out in 0.3s"
  ];

  var DROPS = [
    "1 of 1 · gone before the story posted",
    "Sold out in 0.4s · waitlist is a vibe",
    "Boutique drop · clip sold separately in spirit",
    "Limited to everyone who refreshed",
    "Grail certified by a guy named Trent"
  ];

  var STAMPS = ["SOLD OUT IN 0.4s", "GRAIL CERTIFIED", "1 OF 1 ENERGY", "TARIFFS NOT INCLUDED"];

  function clamp(n, lo, hi) {
    n = Number(n);
    if (!isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }

  function pick(arr, seed) {
    return arr[Math.abs(seed) % arr.length];
  }

  function hash(str) {
    var h = 2166136261;
    str = String(str || "");
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function finishFromVoltage(v) {
    v = clamp(v, 0, 110);
    if (v < 12) return "raw";
    if (v < 24) return "bronze";
    if (v < 34) return "purple";
    if (v < 50) return "cobalt";
    if (v < 64) return "gold";
    if (v < 80) return "teal";
    return "green";
  }

  function voltageFromFinish(finish) {
    return FINISH_VOLTAGE[finish] != null ? FINISH_VOLTAGE[finish] : 0;
  }

  function sanitizeText(s, max) {
    s = String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
    if (s.length > max) s = s.slice(0, max).trim();
    return s;
  }

  function defaultRecipe(seed) {
    seed = seed >>> 0 || 1;
    return validateRecipe({
      family: "wave",
      depth: 0.72,
      spacing: 0.42,
      twist: 0.28,
      scale: 1,
      finish: "raw",
      voltage: 0,
      twoTone: true,
      accentVoltage: 42,
      model: "Sine Twist Apology",
      note: NOTES[0],
      price: PRICES[0],
      drop: DROPS[0],
      stamp: STAMPS[0],
      seed: seed
    }, seed);
  }

  function validateRecipe(input, fallbackSeed) {
    var src = input && typeof input === "object" ? input : {};
    var seed = (src.seed >>> 0) || (fallbackSeed >>> 0) || 1;
    var family = FAMILIES.indexOf(src.family) >= 0 ? src.family : FAMILIES[seed % FAMILIES.length];
    var voltage = src.voltage != null ? clamp(src.voltage, 0, 110) : voltageFromFinish(src.finish);
    var finish = FINISHES.indexOf(src.finish) >= 0 ? src.finish : finishFromVoltage(voltage);
    if (src.finish && FINISHES.indexOf(src.finish) >= 0 && src.voltage == null) voltage = voltageFromFinish(finish);
    var twoTone = src.twoTone === true || src.twoTone === "true" || src.twoTone === 1;
    var accent = src.accentVoltage != null ? clamp(src.accentVoltage, 0, 110) : (twoTone ? 42 : voltage);
    return {
      family: family,
      depth: clamp(src.depth != null ? src.depth : 0.7, 0.12, 1),
      spacing: clamp(src.spacing != null ? src.spacing : 0.42, 0.18, 1),
      twist: clamp(src.twist != null ? src.twist : 0, -1, 1),
      scale: clamp(src.scale != null ? src.scale : 1, 0.45, 1.7),
      finish: finish,
      voltage: Math.round(voltage),
      twoTone: twoTone,
      accentVoltage: Math.round(accent),
      model: sanitizeText(src.model, 36) || pick(MODELS[family], seed),
      note: sanitizeText(src.note, 160) || pick(NOTES, seed),
      price: sanitizeText(src.price, 42) || pick(PRICES, seed),
      drop: sanitizeText(src.drop, 56) || pick(DROPS, seed >>> 2),
      stamp: sanitizeText(src.stamp, 24) || pick(STAMPS, seed >>> 3),
      seed: seed
    };
  }

  function extractJson(text) {
    if (text && typeof text === "object") return text;
    var s = String(text || "");
    var start = s.indexOf("{");
    var end = s.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
  }

  function scoreWords(text, words) {
    var n = 0;
    for (var i = 0; i < words.length; i++) {
      if (text.indexOf(words[i]) >= 0) n += words[i].length > 5 ? 2 : 1;
    }
    return n;
  }

  function localRecipeFromPrompt(prompt) {
    var raw = sanitizeText(prompt, 280);
    var text = raw.toLowerCase();
    var seed = hash(text || "pattern-forge");
    var best = "wave";
    var bestScore = 0;
    FAMILIES.forEach(function (fam) {
      var sc = scoreWords(text, FAMILY_WORDS[fam]);
      if (sc > bestScore) { bestScore = sc; best = fam; }
    });
    if (!bestScore) best = FAMILIES[seed % FAMILIES.length];

    var finish = null;
    var finishScore = 0;
    FINISHES.forEach(function (f) {
      var sc = scoreWords(text, FINISH_WORDS[f]);
      if (sc > finishScore) { finishScore = sc; finish = f; }
    });
    /* Shop-photo default: natural lands + dark pockets, unless the prompt names a color. */
    if (!finish) finish = "raw";
    if (/natural \+ dark blue|two[- ]tone|dark blue/.test(text)) finish = "raw";

    var depth = 0.62 + ((seed >>> 5) % 28) / 100;
    var spacing = 0.32 + ((seed >>> 8) % 24) / 100;
    var twist = (((seed >>> 11) % 80) - 40) / 100;
    var scale = 0.85 + ((seed >>> 14) % 40) / 100;
    if (scoreWords(text, MOOD.aggressive)) { depth = Math.min(1, depth + 0.18); spacing = Math.max(0.2, spacing - 0.08); }
    if (scoreWords(text, MOOD.delicate)) { depth = Math.max(0.22, depth - 0.18); spacing = Math.min(0.9, spacing + 0.12); }
    if (scoreWords(text, MOOD.wild)) twist = twist >= 0 ? Math.min(1, twist + 0.4) : Math.max(-1, twist - 0.4);
    if (/sine|helix|torque|twist/.test(text)) twist = Math.max(twist, 0.45);

    var twoTone = true;
    if (/raw only|no two/.test(text)) twoTone = false;
    var voltage = voltageFromFinish(finish);
    var accentVoltage = twoTone ? (/gold groove/.test(text) ? 56 : (finish === "raw" ? 42 : 18)) : voltage;

    var silly = /cheese|cat |doily|pickle|377|hype|waffle|grandma/.test(text);
    return validateRecipe({
      family: best,
      depth: depth,
      spacing: spacing,
      twist: twist,
      scale: scale,
      finish: finish,
      voltage: voltage,
      twoTone: twoTone,
      accentVoltage: accentVoltage,
      model: silly ? pick(MODELS[best], seed) : pick(MODELS[best], seed),
      note: silly ? pick(ROASTS, seed) : pick(NOTES, seed >>> 4),
      price: /377|hype/.test(text) ? "$377 + tariffs" : pick(PRICES, seed),
      drop: pick(DROPS, seed >>> 2),
      stamp: pick(STAMPS, seed >>> 5),
      seed: seed
    }, seed);
  }

  var COMMISSIONS = [
    { id: "reef", collector: "Mara, who refreshes drops at red lights", vibe: "ocean calm", family: "wave", finish: "raw", grip: "medium", brief: "Sine-twist tide energy, natural lands, cobalt pockets. If it looks like a $377 listing photo, she will forgive the joke price." },
    { id: "night", collector: "Owen, night-shift EMT with a grail problem", vibe: "quiet stealth", family: "cellular", finish: "raw", grip: "high", brief: "Hedgehog knurl, high grip, raw titanium. He wants it to disappear on a duty belt and reappear in a sold-out screenshot." },
    { id: "show", collector: "Priya, pen-show regular and tariff scholar", vibe: "dress piece", family: "guilloche", finish: "raw", grip: "low", brief: "Hyper-torque helix, natural + dark blue. Low grip is fine. She will still ask if the pattern was 'generated generated.'" },
    { id: "trail", collector: "Luis, weekend cartographer", vibe: "trail map", family: "topo", finish: "bronze", grip: "medium", brief: "Topographic canyon lines in bronze. Medium grip. Bonus points if the drop text is more dramatic than the hike." },
    { id: "arcade", collector: "Nia, arcade tech", vibe: "circuit glow", family: "circuit", finish: "raw", grip: "medium", brief: "Maze / hypercar vents, cobalt pockets. She wants intake slots, not a QR code." },
    { id: "myth", collector: "Cass, fantasy reader with a clip fetish", vibe: "dragon myth", family: "dragon", finish: "raw", grip: "high", brief: "Dragon-scale pockets, high grip. Make it look milled, not stickered. Purple is optional; drama is not." },
    { id: "sky", collector: "Ben, amateur astronomer", vibe: "night sky", family: "craters", finish: "gold", grip: "medium", brief: "Moon craters on a warm brass-gold barrel. Medium grip so it still writes grocery lists." },
    { id: "cell", collector: "Hana, materials nerd", vibe: "organic cell", family: "voronoi", finish: "raw", grip: "medium", brief: "Hybrid-crystal lattice, natural lands, dark pockets. Think cathedral windows, not shattered phone glass." },
    { id: "chaos", collector: "Trent, professional refresher", vibe: "stupid hype", family: "cellular", finish: "raw", grip: "high", brief: "Make the stupidest high-grip barrel that still looks expensive. Cheese grater energy welcome. He will comment 'grail' either way." }
  ];

  function gripScore(recipe) {
    var g = recipe.depth * 0.62 + (1 - recipe.spacing) * 0.28;
    if (recipe.family === "cellular" || recipe.family === "dragon" || recipe.family === "craters") g += 0.12;
    if (recipe.family === "guilloche") g -= 0.08;
    return clamp(g, 0, 1);
  }

  function craftScore(recipe) {
    var midDepth = 1 - Math.abs(recipe.depth - 0.7) * 1.2;
    var midSpace = 1 - Math.abs(recipe.spacing - 0.4) * 1.2;
    var twistPen = Math.abs(recipe.twist) > 0.9 ? 0.12 : 0;
    return clamp(0.35 + midDepth * 0.35 + midSpace * 0.3 - twistPen, 0, 1);
  }

  function briefMatch(recipe, brief) {
    if (!brief) return 0.7;
    var s = 0.25;
    if (recipe.family === brief.family) s += 0.4;
    if (recipe.finish === brief.finish) s += 0.22;
    var g = gripScore(recipe);
    if (brief.grip === "high" && g >= 0.62) s += 0.13;
    else if (brief.grip === "low" && g <= 0.48) s += 0.13;
    else if (brief.grip === "medium" && g > 0.4 && g < 0.72) s += 0.13;
    return clamp(s, 0, 1);
  }

  function scoreCommission(recipe, brief) {
    recipe = validateRecipe(recipe);
    var craft = craftScore(recipe);
    var grip = gripScore(recipe);
    var match = briefMatch(recipe, brief);
    var total = Math.round((craft * 0.34 + grip * 0.28 + match * 0.38) * 100);
    var feedback;
    if (total >= 86) feedback = "Ship it. " + (brief ? brief.collector : "The collector") + " already typed 'take my money' and then remembered tariffs.";
    else if (total >= 70) feedback = "Close. The mill is honest. The brief still wants one more dramatic pocket.";
    else if (match < 0.5) feedback = "Pretty barrel, wrong commission. Trent would still comment. The collector would not.";
    else if (grip < 0.4) feedback = "Looks slick. Feels like a hotel pen that went to finishing school. Add depth.";
    else feedback = "The shop can save this. Twist it, pocket it, or at least make the drop text funnier.";
    return {
      craft: Math.round(craft * 100),
      grip: Math.round(grip * 100),
      match: Math.round(match * 100),
      total: total,
      feedback: feedback
    };
  }

  function nextCommission(prevId, seed) {
    var list = COMMISSIONS.filter(function (c) { return c.id !== prevId; });
    return list[(seed >>> 0) % list.length];
  }

  function chatterLevel(recipe, chaos) {
    recipe = validateRecipe(recipe);
    if (chaos || recipe.depth >= 0.9 || Math.abs(recipe.twist) >= 0.82) return "scream";
    if (recipe.depth >= 0.78 || Math.abs(recipe.twist) >= 0.6) return "chatter";
    return "";
  }

  return {
    FAMILIES: FAMILIES,
    FINISHES: FINISHES,
    FINISH_VOLTAGE: FINISH_VOLTAGE,
    COMMISSIONS: COMMISSIONS,
    clamp: clamp,
    hash: hash,
    finishFromVoltage: finishFromVoltage,
    voltageFromFinish: voltageFromFinish,
    defaultRecipe: defaultRecipe,
    validateRecipe: validateRecipe,
    extractJson: extractJson,
    localRecipeFromPrompt: localRecipeFromPrompt,
    scoreCommission: scoreCommission,
    nextCommission: nextCommission,
    sanitizeText: sanitizeText,
    chatterLevel: chatterLevel
  };
});
