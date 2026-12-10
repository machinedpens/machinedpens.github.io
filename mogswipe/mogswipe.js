(function() {
  'use strict';

  // ============ Constants & Config ============
  const STORAGE_KEY = 'mogswipe-v1';
  const SWIPE_THRESHOLD = 80; // px
  const FLICK_MIN_DX = 24; // px
  const FLICK_WINDOW = 100; // ms
  const FLICK_VELOCITY = 0.5; // px/ms
  const MAX_ROTATION = 15; // degrees
  const AUTO_RESULTS_AFTER = 20;
  const CARD_STACK_SIZE = 3;
  const SHARE_CANVAS_WIDTH = 1080;
  const SHARE_CANVAS_HEIGHT = 1920;

  // ============ State ============
  let products = [];
  let order = []; // shuffled product IDs
  let swipes = []; // { id, dir: 'like'|'nope' }
  let resultsShown = false;
  let currentIndex = 0;
  let dragState = null;
  let preloadedImages = new Map();
  const byId = new Map();
  function productById(id) { return byId.get(String(id)); }
  let animating = false;

  // ============ DOM Elements ============
  const cardStack = document.getElementById('cardStack');
  const progressCurrent = document.getElementById('progressCurrent');
  const progressTotal = document.getElementById('progressTotal');
  const btnNope = document.getElementById('btnNope');
  const btnUndo = document.getElementById('btnUndo');
  const btnLike = document.getElementById('btnLike');
  const resultsOverlay = document.getElementById('resultsOverlay');
  const closeResults = document.getElementById('closeResults');
  const tasteText = document.getElementById('tasteText');
  const likedPens = document.getElementById('likedPens');
  const btnKeepSwiping = document.getElementById('btnKeepSwiping');
  const btnShare = document.getElementById('btnShare');
  const btnStartOver = document.getElementById('btnStartOver');
  const resultsBtn = document.getElementById('resultsBtn');

  // ============ Utility Functions ============
  function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function saveState() {
    const state = { order, swipes, resultsShown };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function loadState() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.order && parsed.swipes !== undefined) {
          order = parsed.order;
          swipes = parsed.swipes;
          resultsShown = parsed.resultsShown || false;
          currentIndex = swipes.length;
          return true;
        }
      }
    } catch (e) {
      console.warn('Failed to load state:', e);
    }
    return false;
  }

  function clearState() {
    localStorage.removeItem(STORAGE_KEY);
    order = [];
    swipes = [];
    resultsShown = false;
    currentIndex = 0;
  }


  // ============ Image URLs ============
  // data.json stores base Shopify CDN URLs; widths are chosen here.
  const SRCSET_WIDTHS = [480, 720, 960];
  const IMG_SIZES = '(max-width: 520px) 60vw, 420px';
  function imgUrl(url, w) {
    return url + (url.includes('?') ? '&' : '?') + 'width=' + w;
  }
  function srcsetFor(url) {
    return SRCSET_WIDTHS.map(w => imgUrl(url, w) + ' ' + w + 'w').join(', ');
  }
  function setImg(img, url) {
    img.sizes = IMG_SIZES;
    img.srcset = srcsetFor(url);
    img.src = imgUrl(url, 720);
  }
  const decodedImages = new Map();
  function preloadImage(url) {
    if (decodedImages.has(url)) return;
    const im = new Image();
    im.sizes = IMG_SIZES;
    im.srcset = srcsetFor(url);
    im.src = imgUrl(url, 720);
    decodedImages.set(url, im);
    if (im.decode) im.decode().catch(() => {});
  }

  // ============ Data Loading ============
  async function loadData() {
    try {
      const res = await fetch('data.json');
      if (!res.ok) throw new Error('Failed to load data.json');
      const data = await res.json();
      products = data.products || [];
      byId.clear();
      products.forEach(p => byId.set(String(p.id), p));
      return true;
    } catch (e) {
      console.error('Error loading data:', e);
      cardStack.innerHTML = '<p style="text-align:center;padding:2rem;color:var(--muted)">Failed to load pen data.</p>';
      return false;
    }
  }

  // ============ Card Rendering ============
  function pickChips(traits) {
    const out = [];
    const cats = new Set();
    const rank = { mechanism: 0, material: 1, nose: 2, refill: 3, body: 4, size: 5, style: 6 };
    const sorted = traits.filter(t => t.category !== 'other')
      .map((t, i) => [t, i])
      .sort((a, b) => ((rank[a[0].category] ?? 7) - (rank[b[0].category] ?? 7)) || (a[1] - b[1]))
      .map(x => x[0]);
    for (const t of sorted) {
      if (cats.has(t.category)) continue;
      cats.add(t.category);
      out.push(t);
    }
    for (const t of sorted) {
      if (out.length >= 4) break;
      if (!out.includes(t)) out.push(t);
    }
    return out.slice(0, 4);
  }

  function createCardElement(product, index) {
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.id = product.id;
    card.dataset.index = index;

    // Image wrapper with navigation
    const imgWrapper = document.createElement('div');
    imgWrapper.className = 'card-image-wrapper';

    const img = document.createElement('img');
    img.className = 'card-image';
    img.draggable = false;
    setImg(img, product.images[0]);
    img.alt = product.name;
    img.setAttribute('fetchpriority', index === 0 ? 'high' : 'low');
    img.decoding = 'async';
    img.dataset.imageIndex = 0;
    img.dataset.productId = product.id;

    // Image navigation
    if (product.images.length > 1) {
      const dots = document.createElement('div');
      dots.className = 'image-dots';
      dots.setAttribute('aria-label', `Image 1 of ${product.images.length}`);
      for (let i = 0; i < product.images.length; i++) {
        const dot = document.createElement('span');
        dot.className = 'image-dot' + (i === 0 ? ' active' : '');
        dot.dataset.index = i;
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          setImageIndex(product.id, i);
        });
        dots.appendChild(dot);
      }

      imgWrapper.appendChild(dots);
    }

    const bg = document.createElement('div');
    bg.className = 'card-bg';
    bg.style.backgroundImage = 'url("' + imgUrl(product.images[0], 60) + '")';
    imgWrapper.append(bg, img);

    // Stamps
    const likeStamp = document.createElement('div');
    likeStamp.className = 'stamp like';
    likeStamp.innerHTML = `
      <svg viewBox="0 0 100 100" fill="none">
        <rect x="10" y="10" width="80" height="80" rx="8" stroke="#16a34a" stroke-width="6"/>
        <text x="50" y="62" text-anchor="middle" font-family="system-ui, sans-serif" font-size="28" font-weight="800" fill="#16a34a">LIKE</text>
      </svg>
    `;

    const nopeStamp = document.createElement('div');
    nopeStamp.className = 'stamp nope';
    nopeStamp.innerHTML = `
      <svg viewBox="0 0 100 100" fill="none">
        <rect x="10" y="10" width="80" height="80" rx="8" stroke="#dc2626" stroke-width="6"/>
        <text x="50" y="62" text-anchor="middle" font-family="system-ui, sans-serif" font-size="28" font-weight="800" fill="#dc2626">NOPE</text>
      </svg>
    `;

    // Content
    const content = document.createElement('div');
    content.className = 'card-content';

    const name = document.createElement('h3');
    name.className = 'card-name';
    name.textContent = product.name;

    const traits = document.createElement('div');
    traits.className = 'card-traits';
    pickChips(product.traits).forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'trait-chip';
      chip.textContent = t.label;
      traits.appendChild(chip);
    });

    content.append(name, traits);
    card.append(imgWrapper, likeStamp, nopeStamp, content);

    // Drag events
    card.addEventListener('pointerdown', onDragStart);
    card.addEventListener('click', (e) => {
      if (dragState && dragState.moved) return;
      // Click on image handled by nav buttons
    });

    return card;
  }

  function renderCards() {
    cardStack.innerHTML = '';
    const visibleCount = Math.min(CARD_STACK_SIZE, order.length - currentIndex);
    
    for (let i = visibleCount - 1; i >= 0; i--) {
      const productId = order[currentIndex + i];
      const product = productById(productId);
      if (product) {
        const card = createCardElement(product, i);
        if (i > 0) card.style.pointerEvents = 'none';
        cardStack.appendChild(card);
      }
    }
    if (visibleCount === 0) {
      const done = document.createElement('p');
      done.className = 'deck-done';
      done.textContent = "You've seen every Autmog. Tap Results to see your taste.";
      cardStack.appendChild(done);
    }

    updateProgress();
    updateButtons();
    preloadNextImage();
  }

  function updateProgress() {
    progressCurrent.textContent = currentIndex;
    progressTotal.textContent = order.length;
  }

  function updateButtons() {
    const hasCards = currentIndex < order.length;
    const canUndo = swipes.length > 0;
    
    btnNope.disabled = !hasCards;
    btnLike.disabled = !hasCards;
    btnUndo.disabled = !canUndo;
  }

  let aheadTimer = null;
  function scheduleAhead() {
    if (aheadTimer) clearTimeout(aheadTimer);
    const run = () => {
      aheadTimer = null;
      // First photo of the next 3 cards
      for (let k = 1; k <= 3; k++) {
        const i = currentIndex + k;
        if (i >= order.length) break;
        const product = productById(order[i]);
        if (product && product.images[0]) preloadImage(product.images[0]);
      }
      // Other photos of the current (top) card
      const top = productById(order[currentIndex]);
      if (top) top.images.slice(1).forEach(u => preloadImage(u));
    };
    // Don't compete with the top card's photo: wait until it is loaded
    const topImg = cardStack.querySelector('.card[data-index="0"] .card-image');
    if (topImg && !(topImg.complete && topImg.naturalWidth > 0)) {
      topImg.addEventListener('load', () => { aheadTimer = setTimeout(run, 150); }, { once: true });
      topImg.addEventListener('error', () => { aheadTimer = setTimeout(run, 150); }, { once: true });
      aheadTimer = setTimeout(run, 4000); // safety net
    } else {
      aheadTimer = setTimeout(run, 0);
    }
  }
  function preloadNextImage() {
    scheduleAhead();
  }

  function changeImage(productId, delta) {
    const card = cardStack.querySelector(`.card[data-id="${productId}"]`);
    if (!card) return;
    
    const img = card.querySelector('.card-image');
    const dots = card.querySelectorAll('.image-dot');
    const product = productById(productId);
    if (!product || !img) return;

    let currentIndex = parseInt(img.dataset.imageIndex, 10);
    let newIndex = (currentIndex + delta + product.images.length) % product.images.length;
    setImageIndex(productId, newIndex);
  }

  function setImageIndex(productId, index) {
    const card = cardStack.querySelector(`.card[data-id="${productId}"]`);
    if (!card) return;
    
    const img = card.querySelector('.card-image');
    const dots = card.querySelectorAll('.image-dot');
    const product = productById(productId);
    if (!product || !img || index >= product.images.length) return;

    img.classList.add('loading');
    setImg(img, product.images[index]);
    img.dataset.imageIndex = index;
    const bg = card.querySelector('.card-bg');
    if (bg) bg.style.backgroundImage = 'url("' + imgUrl(product.images[index], 60) + '")';

    dots.forEach((dot, i) => {
      dot.classList.toggle('active', i === index);
    });

    const dotsContainer = card.querySelector('.image-dots');
    if (dotsContainer) {
      dotsContainer.setAttribute('aria-label', `Image ${index + 1} of ${product.images.length}`);
    }

    img.onload = () => img.classList.remove('loading');
    img.onerror = () => img.classList.remove('loading');
  }

  // ============ Drag/Swipe Logic ============
  function onDragStart(e) {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    if (currentIndex >= order.length) return;

    const card = e.currentTarget;
    if (card.dataset.index !== '0') return; // Only top card

    e.preventDefault();
    try { card.setPointerCapture(e.pointerId); } catch (err) {}

    const rect = card.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startTime = Date.now();
    const downTarget = e.target;

    dragState = {
      card,
      startX,
      startY,
      startTime,
      currentX: startX,
      currentY: startY,
      moved: false,
      axis: null,
      samples: [{ x: startX, t: e.timeStamp || performance.now() }],
      downTarget
    };

    card.classList.add('dragging');
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', onDragEnd);
  }

  function onDragMove(e) {
    if (!dragState) return;

    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    const distance = Math.hypot(dx, dy);

    if (!dragState.moved && distance > 10) {
      dragState.moved = true;
      // Lock axis: mostly-vertical drags never swipe
      dragState.axis = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h';
    }
    if (!dragState.moved || dragState.axis === 'v') return;

    e.preventDefault();
    dragState.currentX = e.clientX;
    dragState.currentY = e.clientY;
    dragState.samples.push({ x: e.clientX, t: e.timeStamp || performance.now() });

    const rotation = Math.max(-MAX_ROTATION, Math.min(MAX_ROTATION, dx / 20));
    const opacity = Math.min(1, Math.max(0, Math.abs(dx) - 10) / (SWIPE_THRESHOLD - 10));

    dragState.card.style.transform = 'translateX(' + dx + 'px) rotate(' + rotation + 'deg)';

    const likeStamp = dragState.card.querySelector('.stamp.like');
    const nopeStamp = dragState.card.querySelector('.stamp.nope');

    if (dx > 0) {
      likeStamp.style.opacity = opacity;
      likeStamp.classList.add('visible');
      nopeStamp.style.opacity = 0;
      nopeStamp.classList.remove('visible');
    } else {
      nopeStamp.style.opacity = opacity;
      nopeStamp.classList.add('visible');
      likeStamp.style.opacity = 0;
      likeStamp.classList.remove('visible');
    }
  }

  function releaseVelocity(samples, now) {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    // If the finger paused before lifting, it's not a flick
    if (now - last.t > 80) return 0;
    let first = last;
    for (let i = samples.length - 1; i >= 0; i--) {
      if (last.t - samples[i].t <= FLICK_WINDOW) first = samples[i];
      else break;
    }
    const dt = last.t - first.t;
    return dt > 0 ? (last.x - first.x) / dt : 0;
  }

  function onDragEnd(e) {
    if (!dragState) return;

    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragEnd);
    document.removeEventListener('pointercancel', onDragEnd);

    const card = dragState.card;
    try { card.releasePointerCapture(e.pointerId); } catch (err) {}
    card.classList.remove('dragging');

    const likeStamp = card.querySelector('.stamp.like');
    const nopeStamp = card.querySelector('.stamp.nope');

    const resetStamps = () => {
      likeStamp.style.opacity = 0;
      nopeStamp.style.opacity = 0;
      likeStamp.classList.remove('visible');
      nopeStamp.classList.remove('visible');
    };

    if (!dragState.moved) {
      resetStamps();
      card.style.transform = '';
      const t = dragState.downTarget;
      const wrapper = t && t.closest && t.closest('.card-image-wrapper');
      if (wrapper && e.type === 'pointerup') {
        const r = wrapper.getBoundingClientRect();
        const rel = (e.clientX - r.left) / r.width;
        const pid = card.dataset.id;
        if (rel < 1 / 3) changeImage(pid, -1);
        else if (rel > 2 / 3) changeImage(pid, 1);
      }
      dragState = null;
      return;
    }

    const dx = dragState.currentX - dragState.startX;
    const velocity = releaseVelocity(dragState.samples, e.timeStamp || performance.now());
    const flick = Math.abs(velocity) > FLICK_VELOCITY && Math.abs(dx) > FLICK_MIN_DX && Math.sign(velocity) === Math.sign(dx);
    const shouldSwipe = e.type !== 'pointercancel' && dragState.axis === 'h' && (Math.abs(dx) >= SWIPE_THRESHOLD || flick);

    if (shouldSwipe) {
      const dir = dx > 0 ? 'like' : 'nope';
      swipeCard(card, dir); // keep the stamp visible during the exit
    } else {
      resetStamps();
      card.style.transform = '';
      card.style.transition = 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)';
      setTimeout(() => card.style.transition = '', 200);
    }

    dragState = null;
  }

  let exitTimer = null;
  function finishExit() {
    if (exitTimer) { clearTimeout(exitTimer); exitTimer = null; }
    animating = false;
    renderCards();
    if (currentIndex >= order.length) showResults();
    else checkAutoResults();
  }

  function swipeCard(card, dir) {
    if (!card) return;
    if (animating) {
      finishExit();
      card = cardStack.querySelector('.card[data-index="0"]');
      if (!card) return;
    }
    animating = true;
    const productId = card.dataset.id;
    const exitX = dir === 'like' ? window.innerWidth : -window.innerWidth;
    const exitRotation = dir === 'like' ? 30 : -30;

    card.classList.add('exiting');
    card.style.transform = `translateX(${exitX}px) rotate(${exitRotation}deg)`;
    card.style.opacity = '0';

    swipes.push({ id: productId, dir });
    currentIndex++;
    saveState();

    updateProgress();
    exitTimer = setTimeout(finishExit, 300);
  }

  function undoSwipe() {
    if (swipes.length === 0) return;

    if (animating) finishExit();
    const lastSwipe = swipes.pop();
    currentIndex--;
    saveState();

    // Re-render all cards to restore the undone card at top
    renderCards();

    // Animate the top card entering
    const topCard = cardStack.querySelector('.card[data-index="0"]');
    if (topCard) {
      const fromX = lastSwipe.dir === 'like' ? window.innerWidth : -window.innerWidth;
      const fromR = lastSwipe.dir === 'like' ? 30 : -30;
      topCard.style.transition = 'none';
      topCard.style.transform = 'translateX(' + fromX + 'px) rotate(' + fromR + 'deg)';
      topCard.style.opacity = '0';
      void topCard.offsetWidth;
      topCard.style.transition = 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.3s';
      topCard.style.transform = 'translateX(0) rotate(0)';
      topCard.style.opacity = '1';
      setTimeout(() => { topCard.style.transition = ''; }, 320);
    }
  }

  function checkAutoResults() {
    if (!resultsShown && swipes.length >= AUTO_RESULTS_AFTER) {
      showResults();
    }
  }

  // ============ Results & Scoring ============
  function calculateTaste() {
    const likedTraits = {};
    const nopedTraits = {};
    const traitCounts = {};
    const traitCats = {};

    swipes.forEach(swipe => {
      const product = productById(swipe.id);
      if (!product) return;

      const seen = new Set();
      (product.traits || []).forEach(trait => {
        const label = trait.label;
        if (seen.has(label)) return;
        seen.add(label);
        traitCats[label] = trait.category || 'other';
        traitCounts[label] = (traitCounts[label] || 0) + 1;
        if (swipe.dir === 'like') {
          likedTraits[label] = (likedTraits[label] || 0) + 1;
        } else {
          nopedTraits[label] = (nopedTraits[label] || 0) + 1;
        }
      });
    });

    // Only traits appearing on at least 2 swiped pens
    const validTraits = Object.keys(traitCounts).filter(t => traitCounts[t] >= 2);

    const scores = {};
    validTraits.forEach(trait => {
      scores[trait] = (likedTraits[trait] || 0) - (nopedTraits[trait] || 0);
    });

    // Group by category
    const categoryScores = {};
    validTraits.forEach(trait => {
      const cat = traitCats[trait] || 'other';
      if (cat === 'other') return;
      if (!categoryScores[cat]) categoryScores[cat] = [];
      categoryScores[cat].push({ trait, score: scores[trait] });
    });

    // Sort each category by score desc
    Object.keys(categoryScores).forEach(cat => {
      categoryScores[cat].sort((a, b) => b.score - a.score);
    });

    // Build taste phrases
    const phrases = [];
    const categoryOrder = ['mechanism', 'material', 'nose', 'refill', 'body', 'size'];
    
    for (const cat of categoryOrder) {
      const traits = categoryScores[cat];
      if (!traits || traits.length === 0) continue;
      
      const top = traits[0];
      if (top.score <= 0) continue;

      if (traits.length > 1 && traits[1].score < top.score) {
        phrases.push(`${top.trait} over ${traits[1].trait}`);
      } else {
        phrases.push(top.trait);
      }
    }

    return phrases.length > 0 
      ? `You like: ${phrases.join(', ')}`
      : 'Swipe a few more to find your Mog taste.';
  }

  function getTopLikedPens(limit = 5) {
    const liked = swipes
      .filter(s => s.dir === 'like')
      .slice(-limit)
      .reverse()
      .map(s => productById(s.id))
      .filter(Boolean);
    return liked;
  }

  function showResults() {
    resultsShown = true;
    saveState();

    let taste = calculateTaste();
    if (order.length && currentIndex >= order.length) taste += "\nYou've seen every Autmog.";
    tasteText.textContent = taste;
    renderLikedPens();
    resultsOverlay.hidden = false;
    resultsOverlay.focus();
  }

  function hideResults() {
    resultsOverlay.hidden = true;
  }

  function renderLikedPens() {
    likedPens.innerHTML = '';
    const pens = getTopLikedPens(5);
    
    pens.forEach(pen => {
      const a = document.createElement('a');
      a.className = 'liked-pen';
      a.href = pen.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('role', 'listitem');

      const img = document.createElement('img');
      img.className = 'liked-pen-img';
      img.src = imgUrl(pen.images[0], 480);
      img.alt = pen.name;
      img.loading = 'lazy';

      const name = document.createElement('span');
      name.className = 'liked-pen-name';
      name.textContent = pen.name;

      a.append(img, name);
      likedPens.appendChild(a);
    });

    if (pens.length === 0) {
      likedPens.innerHTML = '<p style="color:var(--muted);text-align:center;grid-column:1/-1">No liked pens yet</p>';
    }
  }

  // ============ Share ============
  function wrapText(ctx, text, maxWidth) {
    const words = text.split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function loadCorsImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function buildShareCanvas(withThumbs) {
    const taste = calculateTaste();
    const pens = withThumbs ? getTopLikedPens(3) : [];
    const canvas = document.createElement('canvas');
    canvas.width = SHARE_CANVAS_WIDTH;
    canvas.height = SHARE_CANVAS_HEIGHT;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f5ecdc';
    ctx.fillRect(0, 0, SHARE_CANVAS_WIDTH, SHARE_CANVAS_HEIGHT);

    ctx.fillStyle = '#c2410c';
    ctx.font = '600 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MogSwipe', SHARE_CANVAS_WIDTH / 2, 230);

    ctx.fillStyle = '#1b1612';
    ctx.font = 'bold 110px system-ui, sans-serif';
    ctx.fillText('My Mog taste', SHARE_CANVAS_WIDTH / 2, 380);

    const body = taste.replace(/^You like: /, '');
    const prefix = taste.startsWith('You like:') ? 'You like:' : '';
    let y = 560;
    if (prefix) {
      ctx.fillStyle = '#5e5246';
      ctx.font = '60px system-ui, sans-serif';
      ctx.fillText(prefix, SHARE_CANVAS_WIDTH / 2, y);
      y += 110;
    }
    ctx.fillStyle = '#1b1612';
    ctx.font = 'bold 64px system-ui, sans-serif';
    const parts = prefix ? body.split(', ') : [body];
    for (const part of parts) {
      for (const line of wrapText(ctx, part, 880)) {
        ctx.fillText(line, SHARE_CANVAS_WIDTH / 2, y);
        y += 90;
      }
    }

    if (pens.length > 0) {
      const images = await Promise.all(pens.map(p => loadCorsImage(imgUrl(p.images[0], 480))));
      const thumbW = 280;
      const thumbH = 360;
      const gap = 40;
      const n = pens.length;
      const totalWidth = n * thumbW + (n - 1) * gap;
      const top = Math.max(y + 60, 1180);
      pens.forEach((pen, i) => {
        const x = (SHARE_CANVAS_WIDTH - totalWidth) / 2 + i * (thumbW + gap);
        ctx.fillStyle = '#fbf5ea';
        ctx.fillRect(x, top, thumbW, thumbH);
        const img = images[i];
        if (img) {
          const scale = Math.min(thumbW / img.naturalWidth, thumbH / img.naturalHeight);
          const w = img.naturalWidth * scale;
          const h = img.naturalHeight * scale;
          ctx.drawImage(img, x + (thumbW - w) / 2, top + (thumbH - h) / 2, w, h);
        }
        ctx.fillStyle = '#5e5246';
        ctx.font = '30px system-ui, sans-serif';
        wrapText(ctx, pen.name, thumbW + 20).slice(0, 2).forEach((line, j) => {
          ctx.fillText(line, x + thumbW / 2, top + thumbH + 50 + j * 38);
        });
      });
    }

    ctx.fillStyle = '#6f6358';
    ctx.font = '40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MogSwipe · machinedpens.github.io/mogswipe', SHARE_CANVAS_WIDTH / 2, SHARE_CANVAS_HEIGHT - 110);

    return new Promise((resolve, reject) => {
      try {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('toBlob failed')), 'image/png');
      } catch (e) {
        reject(e);
      }
    });
  }

  async function shareTaste() {
    let blob;
    try {
      blob = await buildShareCanvas(true);
    } catch (e) {
      console.warn('Thumbnail share card failed, using text-only:', e);
      try {
        blob = await buildShareCanvas(false);
      } catch (e2) {
        alert('Could not create the share image.');
        return;
      }
    }
    const file = new File([blob], 'mogswipe-taste.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'My Mog taste' });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    downloadFile(blob, 'mogswipe-taste.png');
  }

  function downloadFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ============ Event Listeners ============
  btnNope.addEventListener('click', () => {
    const card = cardStack.querySelector('.card[data-index="0"]');
    if (card) swipeCard(card, 'nope');
  });

  btnLike.addEventListener('click', () => {
    const card = cardStack.querySelector('.card[data-index="0"]');
    if (card) swipeCard(card, 'like');
  });

  btnUndo.addEventListener('click', undoSwipe);

  resultsBtn.addEventListener('click', showResults);
  closeResults.addEventListener('click', hideResults);
  btnKeepSwiping.addEventListener('click', hideResults);
  btnShare.addEventListener('click', shareTaste);

  btnStartOver.addEventListener('click', () => {
    if (confirm('Start over? This will clear all your swipes.')) {
      clearState();
      init();
    }
  });

  // Close results on overlay click
  resultsOverlay.addEventListener('click', (e) => {
    if (e.target === resultsOverlay) hideResults();
  });

  // Keyboard support
  document.addEventListener('keydown', (e) => {
    if (resultsOverlay.hidden) {
      if (e.key === 'ArrowLeft') btnNope.click();
      else if (e.key === 'ArrowRight') btnLike.click();
      else if (e.key === 'z' || e.key === 'Z') btnUndo.click();
      else if (e.key === 'r' || e.key === 'R') showResults();
    } else {
      if (e.key === 'Escape') hideResults();
    }
  });

  // ============ Initialization ============
  async function init() {
    const loaded = await loadData();
    if (!loaded) return;

    const hasState = loadState();

    if (!hasState) {
      order = shuffleArray(products.map(p => p.id));
      swipes = [];
      resultsShown = false;
      currentIndex = 0;
      saveState();
    } else {
      // Validate order against current products
      const validIds = new Set(products.map(p => p.id));
      order = order.filter(id => validIds.has(id));
      // Add any new products to the end
      const newIds = products.map(p => p.id).filter(id => !order.includes(id));
      order.push(...shuffleArray(newIds));
      currentIndex = swipes.length;
      saveState();
    }

    renderCards();

    // Show results if deck finished
    if (order.length && currentIndex >= order.length) {
      showResults();
    }
  }

  // Start
  init();
})();
