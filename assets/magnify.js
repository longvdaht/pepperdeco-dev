// Desktop (> 640px): click-to-zoom. The magnifier icon on the main image (the
// same one mobile uses), or a click on the image itself, turns zoom on; while
// it is on, the image follows the cursor (the old hover zoom). Clicking the
// zoomed image, the minus icon or pressing Esc turns it off. Zoom also turns
// off by itself whenever the image on screen changes - a slide change, or an
// option (trim, piping, welt, mount...) that swaps the render - but not for an
// option that leaves the image alone (width, length...).
// Mobile (<= 640px) keeps the PinchZoom flow further down.
const DESKTOP_ZOOM_QUERY = '(min-width: 641px)';
const ZOOM_SLIDER_SELECTOR = '.main-images-slider.enable-zoom';
const ZOOMABLE_IMAGE_SELECTOR = '.image-magnify-hover, .overlay-image';

let desktopZoomRatio = 2;
let activeOverlay = null;
let activeOverlayImage = null;

function isDesktopZoom() {
  return window.matchMedia(DESKTOP_ZOOM_QUERY).matches;
}

// create a container and set the full-size image as its background.
// requireHover: a hover-triggered overlay that finishes loading after the
// cursor has already left the image would otherwise stay stuck on screen.
function createOverlay(image, requireHover = false) {
  const overlayImage = document.createElement('img');
  let src = image.src;
  if (image.classList.contains('overlay-image') && !image.classList.contains('image-magnify-hover')) {
    const zoomSource = document.querySelector('.overlay-image-zoom img');
    if (zoomSource?.src) src = zoomSource.src;
  }

  const overlay = document.createElement('div');
  prepareOverlay(overlay, src);

  image.style.opacity = '50%';

  overlayImage.onload = () => {
    image.style.opacity = '100%';
    if (activeOverlay !== overlay || !image.isConnected) return;
    if (requireHover && !image.matches(':hover')) {
      activeOverlay = null;
      activeOverlayImage = null;
      return;
    }
    image.parentElement.insertBefore(overlay, image);
  };
  overlayImage.onerror = () => {
    image.style.opacity = '100%';
  };
  overlayImage.setAttribute('src', src);

  return overlay;
}

function prepareOverlay(container, src) {
  container.setAttribute('class', 'image-magnify-full-size');
  container.setAttribute('aria-hidden', 'true');
  container.style.backgroundImage = `url('${src}')`;
  container.style.backgroundColor = 'var(--gradient-background)';
}

// Without an event (zoom turned on from the icon) the zoom opens on the centre.
function moveWithHover(image, event, zoomRatio) {
  if (!activeOverlay) return;
  const rect = image.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  let xPercent = 50;
  let yPercent = 50;
  if (event) {
    xPercent = Math.min(Math.max(((event.clientX - rect.left) / rect.width) * 100, 0), 100);
    yPercent = Math.min(Math.max(((event.clientY - rect.top) / rect.height) * 100, 0), 100);
  }

  activeOverlay.style.backgroundPosition = `${xPercent}% ${yPercent}%`;
  activeOverlay.style.backgroundSize = `${rect.width * zoomRatio}px`;
}

function removeDesktopOverlay() {
  if (activeOverlay) activeOverlay.remove();
  if (activeOverlayImage) activeOverlayImage.style.opacity = '100%';
  activeOverlay = null;
  activeOverlayImage = null;
}

function showDesktopZoom(image, event, requireHover) {
  removeDesktopOverlay();
  const overlay = createOverlay(image, requireHover);
  activeOverlay = overlay;
  activeOverlayImage = image;
  overlay.addEventListener('mousemove', (e) => moveWithHover(image, e, desktopZoomRatio));
  overlay.addEventListener('mouseleave', () => {
    if (activeOverlay === overlay) removeDesktopOverlay();
  });
  moveWithHover(image, event, desktopZoomRatio);
}

function updateZoomButtons(slider, zoomed) {
  slider.querySelectorAll('.zoom-wrapper .zoom-in').forEach((button) => button.classList.toggle('hidden', zoomed));
  slider.querySelectorAll('.zoom-wrapper .zoom-out').forEach((button) => button.classList.toggle('hidden', !zoomed));
}

// The slide the main slider is showing: the visible one whose left edge sits
// nearest the scroll position. Hidden slides (other trims, other variants)
// have no width and are skipped.
function getActiveSlide(slider) {
  const list = slider.querySelector('ul');
  if (!list) return null;
  let activeSlide = null;
  let bestDistance = Infinity;
  Array.from(list.children).forEach((slide) => {
    if (!slide.offsetWidth) return;
    const distance = Math.abs(slide.offsetLeft - list.scrollLeft);
    if (distance < bestDistance) {
      bestDistance = distance;
      activeSlide = slide;
    }
  });
  return activeSlide;
}

// The image a zoom on this slide shows: a composed trim/piping/welt render
// laid over the base image when there is one, the slide's own image otherwise.
function getZoomTarget(slide) {
  if (!slide) return null;
  const overlays = slide.querySelectorAll('.overlay-image');
  if (overlays.length) return overlays[overlays.length - 1];
  return slide.querySelector('.image-magnify-hover');
}

function getZoomSignature(slider) {
  const slide = getActiveSlide(slider);
  const target = getZoomTarget(slide);
  return { slide, target, src: target ? target.getAttribute('src') : null };
}

function isSameSignature(a, b) {
  return !!a && !!b && a.slide === b.slide && a.target === b.target && a.src === b.src;
}

function zoomInDesktop(slider, image, event) {
  if (!image) return;
  slider.classList.add('is-desktop-zoomed');
  updateZoomButtons(slider, true);
  showDesktopZoom(image, event, false);
  slider.desktopZoomSignature = getZoomSignature(slider);
}

// Called with no slider (or a slider that isn't the zoomable main one, e.g. the
// thumbnail strip) it resets every zoomable slider on the page.
function resetDesktopZoom(scope) {
  const sliders = scope && scope.matches && scope.matches(ZOOM_SLIDER_SELECTOR)
    ? [scope]
    : document.querySelectorAll(ZOOM_SLIDER_SELECTOR);

  sliders.forEach((slider) => {
    if (activeOverlay && slider.contains(activeOverlayImage)) removeDesktopOverlay();
    slider.querySelectorAll('.image-magnify-full-size').forEach((overlay) => overlay.remove());
    if (!slider.classList.contains('is-desktop-zoomed')) return;
    slider.classList.remove('is-desktop-zoomed');
    slider.desktopZoomSignature = null;
    updateZoomButtons(slider, false);
  });
}

// A video can't be zoomed, so the zoom icon is hidden while a video slide is
// showing (`.is-video-active .zoom-wrapper` in section-main-product.css).
function updateVideoSlideState(slider) {
  const slide = getActiveSlide(slider);
  const isVideo = !!slide && (slide.classList.contains('product__media-item-video') || !!slide.querySelector('video'));
  slider.classList.toggle('is-video-active', isVideo);
}

// The slide on screen may have changed: refresh the video state, and when zoom
// is on, compare what the slider shows now with what it showed when zoom was
// turned on.
function checkDesktopZoomTarget(slider) {
  if (slider.desktopZoomCheck) return;
  slider.desktopZoomCheck = requestAnimationFrame(() => {
    slider.desktopZoomCheck = null;
    updateVideoSlideState(slider);
    if (!slider.classList.contains('is-desktop-zoomed')) return;
    if (!isSameSignature(slider.desktopZoomSignature, getZoomSignature(slider))) {
      resetDesktopZoom(slider);
    }
  });
}

// Our own magnifier overlay coming and going isn't an image change.
function isZoomOwnMutation(mutation) {
  if (mutation.type !== 'childList') return false;
  return [...mutation.addedNodes, ...mutation.removedNodes].every(
    (node) => node.nodeType === 1 && node.classList.contains('image-magnify-full-size')
  );
}

// Slide changes arrive as scrolls of the list (arrows, dots, thumbnails,
// variant/trim pickers); option renders arrive as DOM changes inside it
// (composed overlays added/removed, slides shown/hidden, src swaps).
function bindDesktopZoomSlider(slider) {
  if (slider.desktopZoomBound) return;
  const list = slider.querySelector('ul');
  if (!list) return;
  slider.desktopZoomBound = true;

  list.addEventListener('scroll', () => checkDesktopZoomTarget(slider), { passive: true });

  new MutationObserver((mutations) => {
    if (mutations.every(isZoomOwnMutation)) return;
    checkDesktopZoomTarget(slider);
  }).observe(list, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'srcset', 'class'],
  });
}

function handleMobileZoomButton(slider, isZoomIn) {
  const zoomInBtn = slider.querySelector('.zoom-in');
  const zoomOutBtn = slider.querySelector('.zoom-out');
  const activeSlide = getCurrentSlide(slider);
  if (!activeSlide) return;
  const activeImage = activeSlide.querySelector('.base-image') || activeSlide.querySelector('.image-magnify-hover');
  if (!activeImage) return;
  const activeEl = activeImage.parentElement;

  const pz = activeEl.pzInstance;
  if (!pz) return;

  if (isZoomIn) {
    const rect = pz.el.getBoundingClientRect();
    const center = {
      x: rect.width / 2,
      y: rect.height / 2
    };
    pz.scaleTo(2, center);
    pz.update();

    zoomOutBtn?.classList.remove('hidden');
    zoomInBtn?.classList.add('hidden');
    activeEl.parentElement.style.pointerEvents = 'auto';
  } else {
    pz.scaleTo(1, { x: 0, y: 0 });
    pz.offset = { x: 0, y: 0 };
    pz.update();

    zoomOutBtn?.classList.add('hidden');
    zoomInBtn?.classList.remove('hidden');
    activeEl.parentElement.style.pointerEvents = 'none';
  }
  slider.initPages();
}

// Bound once on the document, so handlers survive every enableZoomOnHover()
// re-run and every slide/overlay the option pickers rebuild.
function bindZoomControls() {
  if (window.__zoomControlsBound) return;
  window.__zoomControlsBound = true;

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.zoom-wrapper .zoom-btn');
    if (button) {
      const slider = button.closest(ZOOM_SLIDER_SELECTOR);
      if (!slider) return;
      event.preventDefault();
      const isZoomIn = button.classList.contains('zoom-in');
      if (!isDesktopZoom()) {
        handleMobileZoomButton(slider, isZoomIn);
      } else if (isZoomIn) {
        zoomInDesktop(slider, getZoomTarget(getActiveSlide(slider)), null);
      } else {
        resetDesktopZoom(slider);
      }
      return;
    }

    if (!isDesktopZoom()) return;

    const zoomedView = event.target.closest('.image-magnify-full-size');
    if (zoomedView) {
      const slider = zoomedView.closest(ZOOM_SLIDER_SELECTOR);
      if (slider) resetDesktopZoom(slider);
      return;
    }

    const image = event.target.closest(ZOOMABLE_IMAGE_SELECTOR);
    if (!image) return;
    const slider = image.closest(ZOOM_SLIDER_SELECTOR);
    if (!slider) return;
    if (slider.classList.contains('is-desktop-zoomed')) {
      resetDesktopZoom(slider);
    } else {
      zoomInDesktop(slider, image, event);
    }
  });

  // Hover zoom, only while zoom is on.
  document.addEventListener('mouseover', (event) => {
    if (!isDesktopZoom()) return;
    const image = event.target.closest?.(ZOOMABLE_IMAGE_SELECTOR);
    if (!image) return;
    const slider = image.closest(ZOOM_SLIDER_SELECTOR);
    if (!slider || !slider.classList.contains('is-desktop-zoomed')) return;
    if (activeOverlay && activeOverlayImage === image) return;
    showDesktopZoom(image, event, true);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.querySelector(`${ZOOM_SLIDER_SELECTOR}.is-desktop-zoomed`)) {
      resetDesktopZoom();
    }
  });
}

// PinchZoom binds update() to window resize and to every image inside the
// element it wraps, and gives us no way to unbind them. Those listeners outlive
// the DOM we take apart below, and update() then reads
// container.parentElement.offsetHeight off nothing - the console flood on every
// variant/trim change - or, if it got that far, would write a stale transform
// onto an image that is still on the page. Holding on to the instances lets us
// switch the retired ones off.
const pinchZoomInstances = new Set();

// updatePlaned is PinchZoom's own re-entrancy guard: leaving it set makes every
// one of those listeners return before it touches anything.
function retirePinchZoom(instance) {
  if (!instance) return;
  instance.updatePlaned = true;
  instance.disable();
  pinchZoomInstances.delete(instance);
}

// An instance whose container has left the document was orphaned by something
// else rebuilding the media it was attached to - a variant or trim change - so
// destroyZoom() never got the chance to retire it.
function retireDetachedPinchZooms() {
  pinchZoomInstances.forEach((instance) => {
    if (!instance.container?.isConnected) retirePinchZoom(instance);
  });
}

function destroyZoom(image) {
  const pzContainer = image.closest('.pinch-zoom-container');
  if (pzContainer) {
    const parent = pzContainer.parentElement;
    while (pzContainer.firstChild) {
      parent.insertBefore(pzContainer.firstChild, pzContainer);
    }
    pzContainer.remove();
  }

  const el = image.parentElement;
  if (el?.pzInstance) {
    retirePinchZoom(el.pzInstance);
    el.pzInstance = null;
  }

  image.onmouseover = null;
}

function enableZoomOnHover(zoomRatio = 2) {
  desktopZoomRatio = zoomRatio;
  bindZoomControls();

  const images = document.querySelectorAll('.enable-zoom .image-magnify-hover');
  retireDetachedPinchZooms();
  images.forEach((image) => {
    destroyZoom(image);

    const parentSliderComponent = image.parentElement.parentElement.parentElement.parentElement;

    if (window.matchMedia('(max-width: 640px)').matches && parentSliderComponent.classList.contains('enable-zoom') && !image.classList.contains('base-image')) {
      const el = image.parentElement;
      const instance = new PinchZoom.default(el, { minZoom: 1 });
      el.pzInstance = instance;
      pinchZoomInstances.add(instance);

      const container = el.parentElement;
      const zoomInBtn = document.querySelector('.zoom-in');
      const zoomOutBtn = document.querySelector('.zoom-out');
      el.addEventListener('pz_doubletap_done', () => {
        const zoomFactor = el.pzInstance?.zoomFactor ?? 1;
        if (zoomFactor <= 1.01) {
          zoomInBtn.classList.remove('hidden');
          zoomOutBtn.classList.add('hidden');
          container.style.pointerEvents = 'none';
        } else {
          zoomInBtn.classList.add('hidden');
          zoomOutBtn.classList.remove('hidden');
          container.style.pointerEvents = 'auto';
        }
      });
    }
  });

  document.querySelectorAll(ZOOM_SLIDER_SELECTOR).forEach((slider) => {
    bindDesktopZoomSlider(slider);
    checkDesktopZoomTarget(slider);
  });

  // Crossed into the mobile layout: drop any desktop zoom left behind.
  if (!isDesktopZoom()) resetDesktopZoom();
}

function zoomIn(pzInstance, step = 0.5) {
  const center = pzInstance.getCurrentZoomCenter();
  const newZoom = Math.min(pzInstance.zoomFactor + step, pzInstance.options.maxZoom);
  pzInstance.scaleTo(newZoom, center);
  pzInstance.update();
}

function zoomOut(pzInstance, step = 0.5) {
  const center = pzInstance.getCurrentZoomCenter();
  const newZoom = Math.max(pzInstance.zoomFactor - step, pzInstance.options.minZoom);
  pzInstance.scaleTo(newZoom, center);
  pzInstance.update();
}

function simulateDoubleTap(target) {
  const touchObj = new Touch({
    identifier: Date.now(),
    target: target,
    clientX: 100,
    clientY: 100,
    radiusX: 2.5,
    radiusY: 2.5,
    rotationAngle: 10,
    force: 0.5,
  });

  const touchstart = new TouchEvent("touchstart", {
    bubbles: true,
    cancelable: true,
    touches: [touchObj],
    targetTouches: [touchObj],
    changedTouches: [touchObj]
  });

  const touchend = new TouchEvent("touchend", {
    bubbles: true,
    cancelable: true,
    touches: [],
    targetTouches: [],
    changedTouches: [touchObj]
  });

  target.dispatchEvent(touchstart);
  target.dispatchEvent(touchend);

  setTimeout(() => {
    target.dispatchEvent(touchstart);
    target.dispatchEvent(touchend);
  }, 100);
}

function getCurrentSlide(sliderComponent) {
  const scrollContainer = sliderComponent.querySelector('ul.slider');
  const slides = sliderComponent.querySelectorAll(
    'li.product__media-item--additional-image.is-active, li:not(.product__media-item--additional-image)'
  );
  const slideWidth = slides[0]?.offsetWidth || 1;
  const scrollLeft = scrollContainer.scrollLeft;
  const currentIndex = Math.round(scrollLeft / slideWidth);

  return slides[currentIndex];
}

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}


document.addEventListener("DOMContentLoaded", function() {
  enableZoomOnHover(2);

  const handleResize = debounce(() => {
    enableZoomOnHover(2);
  }, 300);

  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);
});
