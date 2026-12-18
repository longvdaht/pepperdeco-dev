class CartRemoveButton extends HTMLElement {
  constructor() {
    super();
    this.addEventListener('click', async (event) => {
      event.preventDefault();

      if (this.busy) return;

      const attachedKeys = (this.dataset.attached || '')
        .split(';')
        .map((k) => k.trim())
        .filter(Boolean);
      const embroideryKey = (this.dataset.embroideryKey || '').trim();
      const rushKey = (this.dataset.rushKey || '').trim();

      if (attachedKeys.length === 0) {
        this.closest('cart-drawer').updateQuantity(this.dataset.index, 0);
        return;
      }

      this.busy = true;
      const updateProducts = {}

      attachedKeys.forEach((attached_id) => {
        if (attached_id !== embroideryKey && attached_id !== rushKey) updateProducts[attached_id] = 0;
      });

      updateProducts[this.dataset.key] = 0;

      try {

        const qtyAddonKeys = [embroideryKey, rushKey].filter(Boolean);

        if (qtyAddonKeys.length > 0) {
          const cart = await fetch('/cart.js').then((r) => r.json());

          qtyAddonKeys.forEach((key) => {
            const addon = cart.items.find((i) => i.key === key);
            if (!addon) return;
            const count = attachedKeys.filter((k) => k === key).length || 1;
            updateProducts[key] = Math.max(0, addon.quantity - count);
          });
        }

        fetch(routes.cart_update_url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            updates: updateProducts
          })
        }).then(response => {
          this.closest('cart-drawer').fetchCart();
        })
          .catch((error) => {
            console.log(error)
          })
      } catch (error) {
        console.log(error)
      } finally {
        this.busy = false;
      }
    });
  }
}

customElements.define('cart-remove-button', CartRemoveButton);

class CartDrawer extends HTMLElement {
  constructor() {
    super();

    this.debouncedOnChange = debounce((event) => {
      this.onChange(event);
    }, 300);

    this.addEventListener('change', this.debouncedOnChange.bind(this));
  }

  onChange(event) {
    const index = event.target.dataset.index;
    const quantity = event.target.value;
    const name = document.activeElement.getAttribute('name');

    // A second change on a line still in flight would race the first response.
    if (this.pendingLines.has(String(index))) return;
  
    const removeBtn = this.querySelector(`#Remove-${index}`);
    const lineKey = removeBtn?.dataset.key || '';
    const qty = parseInt(quantity);
    const updates = {};

    // The bed platform is one per bed, so it follows the parent quantity.
    const platformKey = removeBtn?.dataset.platformKey || '';
    if (platformKey) updates[platformKey] = qty;

    // Rush, setup fee and embroidery are flat per-line charges: they keep their
    // own quantity and only go away when the parent line does.
    if (qty === 0 && platformKey) {
      (removeBtn?.dataset.attached || '')
        .split(';')
        .map((key) => key.trim())
        .filter(Boolean)
        .forEach((key) => {
          updates[key] = 0;
        });
    }

    if (Object.keys(updates).length) {
      this.enableLoading(index);
      fetch(routes.cart_update_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates })
      }).finally(() => {
        this.updateQuantity(index, quantity, name, lineKey);
      });
    } else {
      this.updateQuantity(index, quantity, name);
    }
  }

  getSectionsToRender() {
    return [
      {
        id: 'main-cart-items',
        section: 'main-cart-items',
        selector: '.js-contents'
      }
    ];
  }

  connectedCallback() {
    this.body = document.querySelector('body');
    this.drawer = document.getElementById('shopify-section-cart-drawer');
    this.overlay = document.getElementById('cart-overlay');
    this.outer = document.getElementById('cart-drawer-outer');
    this.cartContents = document.querySelector('.cart__contents');
    this.revealBtn = document.getElementById('cart-reveal');
    this.subtotal = document.getElementById('cart-subtotal');
    this.cartCount = document.querySelector('.cart__indicator');
    this.cartCountDrawer = this.querySelector('.cart-count')
    this.totalPriceCheckout = document.querySelector('#cart-drawer-outer .total-price');
    
    this.totalCartPage = document.getElementById('cart-total-price');
    this.originalTotalCartPage = document.getElementById('cart-original-total-price');

    this.fetchAndOpenCart = this.fetchAndOpenCart.bind(this);
    this.closeDrawer = this.closeDrawer.bind(this);


    this.revealBtn.addEventListener('click', (e) => {
      e.preventDefault();
      this.fetchAndOpenCart();
    })

    this.querySelectorAll('button[type="button"]').forEach((closeButton) =>
      closeButton.addEventListener('click', this.closeDrawer.bind(this))
    );

    this.overlay.addEventListener('click', (e) => {
      this.closeDrawer();
    })

    document.addEventListener('keydown', this.onKeyDown.bind(this));

    this.requestSequence = 0;
    this.pendingLines = new Set();
  }

  // Runs a cart request that the drawer makes on its own (setup fee / rush sync).
  // A request that already failed is never retried on this page, and only one runs
  // at a time: retrying after each fetchCart is what looped /cart/add into a 429.
  autoSyncCart(url, payload) {
    this.autoSyncFailed = this.autoSyncFailed || new Set();
    const signature = url + JSON.stringify(payload);
    if (this.autoSyncBusy || this.autoSyncFailed.has(signature)) return;
    this.autoSyncBusy = true;

    fetch(url, { ...fetchConfig(), body: JSON.stringify(payload) })
      .then((response) => {
        if (!response.ok) {
          this.autoSyncFailed.add(signature);
          console.warn(`Cart sync skipped: ${url} returned ${response.status}`);
          return;
        }
        this.autoSyncBusy = false;
        this.fetchCart();
      })
      .catch((error) => {
        this.autoSyncFailed.add(signature);
        console.error(error);
      })
      .finally(() => {
        this.autoSyncBusy = false;
      });
  }

  fetchCart(callback) {
    fetch('/cart.js', {
      credentials: 'same-origin',
      method: 'GET',
    })
      .then((resp) => {
        if (!resp.ok) throw new Error(`/cart.js returned ${resp.status}`);
        return resp.json();
      })
      .then((cart) => {
        if (cart.items.length !== 0) {
          this.outer.classList.remove('is-empty');
          this.renderPromise = this.renderCart(cart);
        } else if (cart.items.length === 0) {
          this.outer.classList.add('is-empty');
          this.renderPromise = this.renderCart(cart);
        }
        this.checkSetupFeeInCart(cart);
        this.checkRushQtyInCart(cart);
        if ((typeof callback) === 'function') {
          callback(cart);
        }
      })
      .catch((error) => {
        console.error(error);
      });
  }

  updateQuantity(line, quantity, name, key) {
    this.enableLoading(line);

    const sequence = ++this.requestSequence;

    // Addressing the line by key survives the re-indexing that happens when an
    // attached add-on line is removed before this call.
    const body = JSON.stringify({
      ...(key ? { id: key } : { line }),
      quantity,
      sections: this.getSectionsToRender().map((section) => section.section),
      sections_url: window.location.pathname
    });

    fetch(`${routes.cart_change_url}`, { ...fetchConfig(), ...{ body } })
      .then((response) => {
        if (!response.ok) {
          throw new Error(response.statusText || String(response.status));
        } else {
          return response.text();
        }
      })
      .then((state) => {
        // A newer request already started, so this response is stale.
        if (sequence !== this.requestSequence) return;

        const parsedState = JSON.parse(state);
        this.outer.classList.toggle('is-empty', parsedState.item_count === 0);
        this.updateAfterpay(parsedState.total_price);

        // this.subtotal.innerHTML = `$${(parsedState.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        this.totalPriceCheckout.innerHTML = `$${(parsedState.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

        if (this.originalTotalCartPage) {
          this.originalTotalCartPage.innerHTML = `$${(parsedState.original_total_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        }
        if (this.totalCartPage) {
          this.totalCartPage.innerHTML = `$${(parsedState.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        }

        this.getSectionsToRender().forEach((section => {
          const elementToReplace =
            document.getElementById(section.id).querySelector(section.selector) || document.getElementById(section.id);

          elementToReplace.innerHTML =
            this.getSectionInnerHTML(parsedState.sections[section.section], section.selector);
          // Rendered outside renderCart, so its "unchanged" shortcut must not trust the old copy.
          this.renderedContentsHTML = null;
        }));

        const lineItem = document.getElementById(`cart-product-${line}`);
        if (lineItem && lineItem.querySelector(`[name="${name}"]`)) lineItem.querySelector(`[name="${name}"]`).focus();
        this.updateCartCount();
        this.checkSetupFeeInCart(parsedState);
        this.checkRushQtyInCart(parsedState);
      })
      .catch((err) => {
        if (name == 'plus') {
          const lineItem = this.querySelector(`#cart-product-${line}`);
          lineItem.querySelector('.quantity-input').value = quantity - 1
          lineItem.querySelector('.error__message').classList.remove('hidden');
        }
        console.error(window.cartStrings.error);
      })
      .finally(() => {
        this.disableLoading(line);
        if (sequence === this.requestSequence) {
          this.pendingLines.clear();
          this.classList.remove('cart-drawer--loading');
        }
      });
  }

  enableLoading(line) {
    this.pendingLines.add(String(line));
    this.classList.add('cart-drawer--loading');

    const lineItem = this.querySelector(`#cart-product-${line}`);
    if (!lineItem) return;

    lineItem.classList.add('cart-item--loading');
    lineItem.querySelectorAll('button, input').forEach((el) => {
      el.setAttribute('disabled', 'disabled');
    });
  }

  disableLoading(line) {
    this.pendingLines.delete(String(line));
    if (this.pendingLines.size === 0) this.classList.remove('cart-drawer--loading');

    // The row may have been replaced by the section swap, so re-query it.
    const lineItem = this.querySelector(`#cart-product-${line}`);
    if (!lineItem) return;

    lineItem.classList.remove('cart-item--loading');
    lineItem.querySelectorAll('button, input').forEach((el) => {
      el.removeAttribute('disabled');
    });
  }

  renderCart(cart) {
    return fetch(`${window.location.pathname}?sections=main-cart-items`)
      .then(response => response.json())
      .then(parsedState => {
        // Before the unchanged-contents shortcut: a total can change without the line HTML changing.
        this.updateAfterpay(cart.total_price);

        // Third-party apps (e.g. Remark) also call renderCart on every cart change. Skip the
        // re-render when nothing changed: replacing the drawer's DOM under a screen reader
        // resets its cursor.
        const contentsHTML = this.getSectionInnerHTML(parsedState['main-cart-items'], '.js-contents');
        if (contentsHTML === this.renderedContentsHTML) return;
        this.renderedContentsHTML = contentsHTML;

        this.subtotal.innerText = `$${(cart.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        this.cartContents.innerHTML = contentsHTML;
        this.totalPriceCheckout.innerHTML = `$${(cart.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

        if (this.originalTotalCartPage) {
          this.originalTotalCartPage.innerHTML = `$${(cart.original_total_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        }
        if (this.totalCartPage) {
          this.totalCartPage.innerHTML = `$${(cart.items_subtotal_price / 100).toFixed(0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
        }

        this.updateCartCount();
      })
      .catch((e) => {
        console.error(e);
      })
  }

  // The cart footers (drawer and cart page) are not part of the re-rendered section,
  // so the Afterpay line is rewritten here from the fresh cart total. Same rules as
  // snippets/cart-afterpay.liquid. total_price is after discounts and trade pricing.
  updateAfterpay(totalPrice) {
    const total = Number(totalPrice);
    if (isNaN(total)) return;

    const format = (cents) =>
      typeof window.Shopify?.formatMoney === 'function'
        ? window.Shopify.formatMoney(cents)
        : `$${(cents / 100).toFixed(2)}`;

    document.querySelectorAll('.qp-descrip[data-qp-min]').forEach((descrip) => {
      const text = descrip.querySelector('.qp-descrip__text');
      if (!text) return;

      const min = parseInt(descrip.dataset.qpMin, 10);
      const max = parseInt(descrip.dataset.qpMax, 10);
      let html;

      if (total < min) {
        html = `on orders <span class="qp--nowrap">over ${format(min)}</span>`;
      } else if (total > max) {
        html = `on orders <span class="qp--nowrap">up to ${format(max)}</span>`;
      } else {
        html = `of <span class="qp-descrip__price">${format(Math.round(total / 4))}</span>`;
      }

      // Only write on change, like updateCartCount, so the open drawer is not mutated needlessly.
      if (text.innerHTML !== html) text.innerHTML = html;
    });
  }

  updateCartCount() {
    this.cartItemCount = document.querySelector('[data-cart-length]') ? document.querySelector('[data-cart-length]').dataset.cartLength : null;
    // Only write on change: rewriting the same number still mutates the open drawer.
    const headerCount = this.cartItemCount ? String(parseInt(this.cartItemCount, 10)) : '';
    const drawerCount = this.cartItemCount ? String(parseInt(this.cartItemCount, 10)) : '0';
    if (this.cartCount.textContent !== headerCount) this.cartCount.textContent = headerCount;
    if (this.cartCountDrawer.textContent !== drawerCount) this.cartCountDrawer.textContent = drawerCount;
  }

  getSectionInnerHTML(html, selector) {
    return new DOMParser()
      .parseFromString(html, 'text/html')
      .querySelector(selector).innerHTML;
  }

  openDrawer() {
    if (!this.triggerElement || this.triggerElement === document.body) this.triggerElement = document.activeElement;
    this.body.classList.add('model-active');
    this.drawer.classList.add('is-active');
    this.setBackgroundInert(true);

    // iOS VoiceOver ignores focus() on an element that is still off-screen, so wait for the
    // slide-in to finish (with a fallback in case no transition runs).
    const close = this.outer.querySelector('.cart-close');
    let focused = false;
    const focusClose = () => {
      if (focused || !this.drawer.classList.contains('is-active')) return;
      focused = true;
      this.outer.removeEventListener('transitionend', onEnd);
      close?.focus();
    };
    const onEnd = (event) => {
      if (event.target === this.outer && event.propertyName === 'transform') focusClose();
    };
    this.outer.addEventListener('transitionend', onEnd);
    setTimeout(focusClose, 350);
  }

  closeDrawer() {
    if (!this.drawer.classList.contains('is-active')) return;
    this.body.classList.remove('model-active');
    this.drawer.classList.remove('is-active');
    this.setBackgroundInert(false);

    // Return focus to whatever opened the drawer (e.g. "Add Swatch to Cart").
    if (this.triggerElement?.isConnected) this.triggerElement.focus();
    this.triggerElement = null;
  }

  // Makes everything outside the drawer inert while it is open. aria-modal alone is not
  // enough on iOS: VoiceOver can still swipe to, or land on, content behind the drawer.
  setBackgroundInert(inert) {
    // Always restore what we made inert before: openDrawer can run twice (e.g. a bed with
    // Platform adds an extra product and opens the cart again). Without this, the second call
    // skips the already-inert elements, forgets them, and closing the drawer leaves the page dead.
    this.inertObserver?.disconnect();
    (this.inertElements || []).forEach((el) => (el.inert = false));
    this.inertElements = [];
    if (!inert) return;
    const makeInert = (el) => {
      if (el.nodeType !== Node.ELEMENT_NODE || el.inert || ['SCRIPT', 'STYLE', 'LINK'].includes(el.tagName)) return;
      el.inert = true;
      this.inertElements.push(el);
    };
    const path = [];
    for (let node = this.drawer; node && node !== document.body; node = node.parentElement) {
      path.push(node);
      [...node.parentElement.children].forEach((sibling) => sibling !== node && makeInert(sibling));
    }
    // Apps (e.g. the chat widget) can inject elements while the drawer is open; keep those inert too.
    this.inertObserver = new MutationObserver((mutations) => {
      mutations.forEach((m) => m.addedNodes.forEach((n) => !path.includes(n) && makeInert(n)));
    });
    path.forEach((node) => this.inertObserver.observe(node.parentElement, { childList: true }));
  }

  // Keeps keyboard focus inside the open drawer. Focusable elements are looked up
  // on each Tab because the line items re-render while the drawer is open.
  onKeyDown(event) {
    if (!this.drawer.classList.contains('is-active')) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeDrawer();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = getFocusableElements(this.outer).filter((el) => el.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!this.outer.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (document.activeElement === first || document.activeElement === this.outer)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  fetchAndOpenCart() {
    // Remember the trigger now: the add-to-cart button can lose focus while the cart loads.
    this.triggerElement = document.activeElement;
    this.fetchCart(() => {
      // Open only once the line items are rendered: replacing the drawer's content after
      // focus has moved in makes iOS VoiceOver drop its cursor.
      (this.renderPromise || Promise.resolve()).then(() => this.openDrawer());
    });
  }

  checkSetupFeeInCart(cart, event) {
    if (cart.items.length === 0) return;
    let wallpaperMinimumItems = [];
    for (var i=0; i < cart.items.length; i++) {
      if (cart.items[i].properties['_wallpaper_minimum']) {
        const itemTitle = cart.items[i].title.replace("- Yardage", "");
        wallpaperMinimumItems.push({
          id: cart.items[i].id,
          quantity: cart.items[i].quantity,
          title: itemTitle,
          variantTitle: cart.items[i].variant_title
        });
      }
    }

    const setupFeeItems = cart.items.filter((x) => x.id == '40628503150652');
    if (!wallpaperMinimumItems.length && !setupFeeItems.length) return;
    const updateProducts = {};
    const itemAdd = [];
    
    if (!wallpaperMinimumItems.length && setupFeeItems.length) {
      setupFeeItems.forEach((fee) => {
        updateProducts[fee.key] = 0;
      });
    } else {
      wallpaperMinimumItems.forEach((wallpaper) => { 
        let isSetupFeeInCart = false;
        let countUnder20 = 0;
        let countPanelsUnder5 = 0;
        let totalCount = 0;
        let feeKey = '';
        let feeCount = 0;
        setupFeeItems.forEach((fee) => {
          // _product_id can come back as a string or a number, so compare as strings.
          // A strict number/string mismatch counted 0 wallpapers, removed the fee, then
          // re-added it on the next fetchCart: an endless /cart/update + /cart/add loop.
          const matchingProductId = String(fee.properties['_product_id']);
          if (matchingProductId === String(wallpaper.id)) {
            countPanelsUnder5 = wallpaperMinimumItems.filter(x =>
              (x.variantTitle || '').includes('Panels') &&
              String(x.id) === matchingProductId && x.quantity <= 5
            ).length;

            countUnder20 = wallpaperMinimumItems.filter(x =>
              String(x.id) === matchingProductId &&
              x.quantity < 20 && !(x.variantTitle || '').includes('Panels')
            ).length;

            feeKey = fee.key;
            isSetupFeeInCart = true;
            feeCount = fee.quantity;
            totalCount = countPanelsUnder5 + countUnder20;
          }
        })
        
        if (feeKey != '' && feeCount != totalCount) {
          updateProducts[feeKey] = totalCount;
        }
        
        const isPanels = (wallpaper.variantTitle || '').includes('Panels');
        let isWallPaperAdd = false;
        if (wallpaper.quantity < 20 && !isPanels) {
          isWallPaperAdd = true;
        } else if (wallpaper.quantity <= 5 && isPanels) {
          isWallPaperAdd = true;
        }
        if (!isSetupFeeInCart && isWallPaperAdd) {
          itemAdd.push({
            id: 40628503150652,
            quantity: 1,
            properties: {
              _product_id: wallpaper.id,
              _product_title: wallpaper.title,
              "Setup Fee": wallpaper.title,
            }
          })
        }
      })
    }

    if (Object.keys(updateProducts).length) {
      this.autoSyncCart(routes.cart_update_url, { updates: updateProducts });
      return;
    }

    if (!itemAdd.length) return;
    // The setup fee variant id is hard-coded. If it does not exist on this store, the add
    // fails every time; autoSyncCart then stops instead of retrying on every fetchCart.
    this.autoSyncCart(routes.cart_add_url, { items: itemAdd });
  }

  checkRushQtyInCart(cart, event) {
    if (cart.items.length === 0) return;
    let rushItems = [];
    for (var i=0; i < cart.items.length; i++) {
      if (cart.items[i].properties['Rush Processing'] && !cart.items[i].properties['_product_id']) {
        rushItems.push({
          id: cart.items[i].id,
          quantity: cart.items[i].quantity,
          title: cart.items[i].title
        });
      }
    }

    const rushProcessingItem = cart.items.filter((x) => x.id == '40429314441276');
    if (!rushItems.length && !rushProcessingItem.length) return;

    // Rush items but no rush line (e.g. its variant id differs on this store): nothing to sync.
    // Reading rushProcessingItem[0] here used to throw "reading 'quantity'".
    if (!rushProcessingItem.length) return;
    if (rushProcessingItem[0].quantity == rushItems.length) return;

    const updateProducts = {};
    updateProducts[rushProcessingItem[0].key] = rushItems.length;
    this.autoSyncCart(routes.cart_update_url, { updates: updateProducts });
  }
}

customElements.define('cart-drawer', CartDrawer);
