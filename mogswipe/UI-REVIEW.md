# MogSwipe UI review (Claude Sonnet 5.5 via OpenRouter, 2026-12-09)

Screenshots reviewed: /workspace/mogswipe-shots/before-card.png, before-midswipe.png, before-results.png

# MogSwipe mobile UI critique (full-bleed redesign)

**1. Make the photo the card (`.card`, `.card-image`, `.card-image-wrapper`).**
- Drop the flex column. Make `.card-image-wrapper` `position:absolute; inset:0`.
- Change `.card-image` to `object-fit: cover`. Set `object-position: center 45%`, since pens sit mid-frame, not at the top.
- Request `width=1000` or more, and add `decoding="async"`. Keep `loading="lazy"` only on cards with `data-index > 0`. Lazy-loading the top card causes a visible blank flash.
- Remove the `--paper` letterbox background. Use a dark neutral (`#2a2622`) so loading states don't flash cream.

**2. Cropping risk on landscape pens (the main danger).**
- Pens are long, thin and diagonal. A 4:5-ish card cropping a wide image with `cover` will chop tips and ends, as in shot 1.
- Make the card as tall as possible: `.card { inset: 0 }`, with the stack padding reduced to about 8px.
- Fall back to `contain` only for very wide images. In JS, on `img.onload`, if `naturalWidth/naturalHeight > 1.5`, set `img.dataset.fit="contain"`.
  - Draw a blurred copy of the same photo behind it (`filter: blur(24px) scale(1.2)`) so there is no empty cream band.
- Alternatively accept the crop and keep the dots as the way to see other angles. Don't mix the two approaches inconsistently.

**3. Bottom gradient and text contrast (`.card-content`).**
- Make `.card-content` `position:absolute; left:0; right:0; bottom:0`.
- Give it `padding: 72px 16px calc(96px + 8px)` and `background: linear-gradient(to top, rgba(0,0,0,.78) 0%, rgba(0,0,0,.55) 45%, transparent 100%)`.
- Add `.card-name { color:#fff; font-size:1.5rem; text-shadow:0 1px 8px rgba(0,0,0,.5) }`.
- Chips need a translucent treatment. Use `background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.3); color:#fff; backdrop-filter: blur(6px)`.
- Bump chip text to 0.8125rem. The pale-grey photo backgrounds will fail contrast without the gradient reaching about 55% opacity behind the chips.

**4. Buttons over the photo (`.action-buttons`).**
- Move the buttons inside the card area, absolutely positioned at the bottom (`bottom: calc(12px + env(safe-area-inset-bottom))`), over the gradient.
- Buttons must not be children of the dragging card, or they will move with it. Make `.main-content` `position:relative` and overlay the buttons with `z-index:5`.
- Style them as translucent dark circles with a colored icon: `background: rgba(20,16,12,.55); backdrop-filter: blur(8px); border: 1.5px solid currentColor`.
  - Nope is red, like is green or accent.
  - The current accent heart on cream will vanish on a photo.
- Make undo smaller (48px) than nope and like (64px) to set a clear hierarchy.
- Disabled undo at `opacity .4` is fine, but keep it visible.

**5. Photo dots (`.image-dots`).**
- Replace the white pill with Tinder/Instagram-style segmented bars along the very top of the photo: full width, `inset: 8px 12px auto`, each segment `flex:1; height:3px; background: rgba(255,255,255,.4)`, active `#fff`.
- Add a short top scrim (`linear-gradient(rgba(0,0,0,.35), transparent)`, 60px tall) so the bars stay visible on light photos.
- Keep dots tappable via the existing `.image-nav` left and right thirds. Hide the chevrons, since they are `opacity:0` on touch anyway.
- With 6+ images, segments are better than 7px dots, which are a poor tap target.

**6. Top bar and chrome (`.top-bar`, `.progress`, `.footer`).**
- Keep the top bar slim: drop the bottom border and reduce padding. Make "Results" a real 44px tap target, and make `.back-link` 44px high too (`padding: 12px 4px`).
- Fold progress into the card as a small pill, top-right under the segments: `rgba(0,0,0,.45)` background, white text. Or put it in the top bar. Remove the separate `.progress` row, which frees about 30px of photo height.
- `0 / 149` is the wrong signal. Use a count of seen pens, or "149 pens" only.
- Footer: remove it from the swipe layout and move the credit to the results panel. Alternatively, shrink it to one 0.65rem line, absolute at the very bottom of the app, since it is currently wrapping to two lines.
  - Keep the "photos © Autmog" credit somewhere reachable. A tiny, low-contrast overlay line on the card is acceptable.

**7. Stamps (`.stamp`).**
- On a full-bleed photo the green and red outlines get lost against the grey. Add `filter: drop-shadow(0 0 6px rgba(0,0,0,.4))` and fill the stamp with a translucent dark background.
- Scale the opacity with drag distance rather than toggling `.visible`, so it feels continuous.
- Also tint the card with a slight green or red overlay at the edge.

**8. Stack and safe areas (`.card[data-index]`, `.card-stack`).**
- Cards behind peek out via scale and translate. With full-bleed photos this looks heavy, and it forces the next photo to load early.
- Keep only `data-index="1"` visible, at `scale(.97)`, with no translateY.
- Use `border-radius: 20px` and a 0–8px gutter. Truly edge-to-edge, with no radius, is also fine on phones, but then the top bar needs to overlay the photo.
- Use `padding-bottom: env(safe-area-inset-bottom)` for the buttons. The page has `viewport-fit=cover`, so account for the notch too.

**9. Results screen (`.results-panel`, `.liked-pen`, `.results-footer`).**
- The "Start over" button is clipped at the bottom of the panel. The panel scrolls, but nothing signals it.
  - Make `.results-footer` `position:sticky; bottom:0` with a paper background and top fade.
  - Make "Keep swiping" and "Share" side by side, and move "Start over" to a small text link.
- `.taste-text` is a run-on sentence. Split the `You like:` phrases into category rows or chips (Mechanism: Click; Material: 6Al-4V; …) using the same chip style as the cards. Make the heading larger (1.25rem) with the phrases at 0.9375rem.
- The liked-pen tiles are inconsistent. `.liked-pen-img` uses `object-fit: contain` with varying heights, and names clip ("K… Finishing"). Switch to `object-fit: cover` at `aspect-ratio: 1`, with a 2-line clamp and a taller `.liked-pen-name` (`min-height: 2.6em`, `font-size: .75rem`). This also matches the new full-bleed look.
- Use `grid-template-columns: repeat(3, 1fr)` so the last row is not ragged.
- Make `.btn-close` a 44×44 tap target.

**10. Gesture and performance polish.**
- Set `touch-action: none` on the card so vertical drags don't fight the page, and keep `overscroll-behavior: none`.
- Preload the next 2 images' first frame (at width 1000), not just 1.
- Show a skeleton, a dark neutral with a gentle shimmer, while `.card-image.loading` instead of dropping to `opacity .5`, which exposes the background.
- Keep reduced-motion handling as it is. It is already correct.
