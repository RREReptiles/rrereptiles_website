(() => {
    'use strict';

    const animalGenders = new Map([
        ['male', { symbol: '♂', label: 'Male' }],
        ['female', { symbol: '♀', label: 'Female' }],
        ['mixed', { symbol: '♂♀', label: 'Mixed' }],
    ]);

    const SUPABASE_URL = 'https://zezpkoulxjagljjbyhhk.supabase.co';
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_w1szxATkVRFs2JBQOyG8rg_ULipgOPv';
    const CATALOG_URL = `${SUPABASE_URL}/rest/v1/rpc/get_storefront_catalog`;
    const THUMBNAIL_MANIFEST_URL = '/shop/product-thumbnails.json?v=20261128-catalog-photos-1';
    const CART_STORAGE_KEY = 'rre-storefront-cart-v1';
    const CART_NAMES_KEY = 'rre-storefront-cart-names-v1';
    const currency = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD'
    });


    const state = {
        products: new Map(),
        cart: loadCart(),
        loaded: false,
        animalGroup: 'all',
        animalSort: 'featured'
    };
    let productThumbnails = {};
    let verifiedPhotos = {};
    let publishedSlugs = new Set();

    async function loadProductThumbnails() {
        try {
            const response = await fetch(THUMBNAIL_MANIFEST_URL, { cache: 'no-cache' });
            productThumbnails = response.ok ? await response.json() : {};
        } catch (_) {
            productThumbnails = {};
        }
    }

    async function loadPublishedSlugs() {
        try {
            const response = await fetch('/shop/catalog-publish.json', { cache: 'no-cache' });
            const manifest = response.ok ? await response.json() : null;
            publishedSlugs = new Set(Array.isArray(manifest?.slugs) ? manifest.slugs : []);
        } catch (_) {
            publishedSlugs = new Set();
        }
    }

    function loadCart() {
        try {
            const parsed = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter(item => Number.isInteger(item.itemId) && Number.isInteger(item.quantity))
                .map(item => ({ itemId: item.itemId, quantity: Math.max(1, item.quantity) }));
        } catch (_) {
            return [];
        }
    }

    function saveCart() {
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
        rememberCartNames();
    }

    function cartNames() {
        try {
            return JSON.parse(localStorage.getItem(CART_NAMES_KEY) || '{}') || {};
        } catch (_) {
            return {};
        }
    }

    function rememberCartNames() {
        const previous = cartNames();
        const names = {};
        for (const item of state.cart) {
            const name = state.products.get(item.itemId)?.public_name || previous[item.itemId];
            if (typeof name === 'string') names[item.itemId] = name;
        }
        try {
            localStorage.setItem(CART_NAMES_KEY, JSON.stringify(names));
        } catch (_) {
            // Names are optional. A storage error here must leave the cart usable.
        }
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#039;');
    }





    function productImage(product) {
        return verifiedPhotos[String(product.item_id)]?.[0]?.card || '/images/Logo.svg';
    }

    function productDetailUrl(product) {
        const slug = String(product?.slug || `item-${product?.item_id || 'product'}`);
        const encodedSlug = encodeURIComponent(slug);
        return publishedSlugs.has(slug) ? `/products/${encodedSlug}.html` : `/product.html?slug=${encodedSlug}`;
    }

    function syncProductDetailLink(card, product) {
        if (!card || !product) return;
        const title = card.querySelector('.product-info h3, h3');
        if (!title) return;
        let link = title.querySelector('a.storefront-product-link');
        if (!link) {
            link = document.createElement('a');
            link.className = 'storefront-product-link';
            link.textContent = title.textContent.trim();
            title.replaceChildren(link);
        }
        link.href = productDetailUrl(product);
        link.setAttribute('aria-label', `View details for ${product.public_name}`);
        const descriptionIds = Array.from(card.querySelectorAll('.storefront-animal-id, .storefront-animal-gender'),
            detail => detail.id);
        if (descriptionIds.length) link.setAttribute('aria-describedby', descriptionIds.join(' '));
    }


    function productPrice(product) {
        const amount = Number(product.price);
        return Number.isFinite(amount) && amount > 0 ? currency.format(amount) : 'Contact for pricing';
    }

    function isLocalPickupOnly(product) {
        return product?.local_pickup_only === true || product?.store_category === 'feeders';
    }

    function purchaseMode(product) {
        return isLocalPickupOnly(product) ? 'inquiry' : product?.purchase_mode;
    }

    function totalCartQuantity() {
        return state.cart.reduce((sum, item) => sum + item.quantity, 0);
    }

    function cartLimit(product) {
        if (!product?.in_stock || purchaseMode(product) !== 'checkout') return 0;
        const available = Math.max(0, Number(product.available_quantity || 0));
        return product.max_per_order == null ? available : Math.min(available, Number(product.max_per_order));
    }

    function cartSubtotal() {
        return state.cart.reduce((sum, item) => {
            const product = state.products.get(item.itemId);
            return sum + (product ? Number(product.price) * Math.min(item.quantity, cartLimit(product)) : 0);
        }, 0);
    }

    function ensureFeederPickupNotice() {
        const panel = document.getElementById('shop-feeders');
        if (!panel) return;

        let notice = panel.querySelector(':scope > .shop-notice');
        if (!notice) {
            notice = document.createElement('div');
            notice.className = 'shop-notice';
            panel.prepend(notice);
        }
        notice.classList.add('storefront-local-pickup-notice');
        notice.innerHTML = '<strong>Local Pickup Only:</strong> Live insects, feeder cultures, and other feeder items are available for local pickup in Colorado only. We do not ship live feeders. Use the Inquire button to confirm current availability, quantities, pricing, and pickup arrangements.';
    }

    function ensureTropicalPlantCategory() {
        const shopPage = document.getElementById('page-shop');
        const section = shopPage?.querySelector(':scope > .section');
        const tabs = section?.querySelector('.shop-tabs');
        if (!shopPage || !section || !tabs) return;

        let tab = tabs.querySelector('.shop-tab[data-shop="tropical-plants"]');
        if (!tab) {
            tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'shop-tab';
            tab.dataset.shop = 'tropical-plants';
            tab.textContent = 'Tropical Plants';
            tab.addEventListener('click', () => window.setShopCategory?.('tropical-plants'));

            const aquaticTab = tabs.querySelector('.shop-tab[data-shop="plants"]');
            aquaticTab?.insertAdjacentElement('afterend', tab);
            if (!tab.isConnected) tabs.appendChild(tab);
        }

        let panel = document.getElementById('shop-tropical-plants');
        if (!panel) {
            panel = document.createElement('div');
            panel.className = 'shop-category';
            panel.id = 'shop-tropical-plants';
            panel.innerHTML = `
                <p class="section-subtitle">Tropical and terrarium plants for planted enclosures, bioactive habitats, and indoor growing.</p>
                <div class="product-grid"></div>
            `;

            const aquaticPanel = document.getElementById('shop-plants');
            aquaticPanel?.insertAdjacentElement('afterend', panel);
            if (!panel.isConnected) section.appendChild(panel);
        }
    }

    function buildStorefrontShell() {
        const shopPage = document.getElementById('page-shop');
        const section = shopPage?.querySelector(':scope > .section');
        const tabs = section?.querySelector('.shop-tabs');
        if (!shopPage || !section || !tabs) return null;

        document.querySelector('.storefront-tab')?.remove();
        document.getElementById('shop-online-store')?.remove();

        let header = section.querySelector('[data-storefront-header]');
        if (!header) {
            header = document.createElement('div');
            header.className = 'storefront-header';
            header.dataset.storefrontHeader = '';
            header.innerHTML = `
                <div>
                    <h3>Shop Current Inventory</h3>
                    <p>Products and pricing are managed through our inventory system. Items remain unavailable online until their inventory and shipping details are verified.</p>
                </div>
                <button type="button" class="storefront-cart-button" data-storefront-open-cart>
                    Cart <span class="storefront-cart-count" data-storefront-cart-count>0</span>
                </button>
            `;
            tabs.parentNode.insertBefore(header, tabs);
        }

        let status = section.querySelector('[data-storefront-status]');
        if (!status) {
            status = document.createElement('div');
            status.className = 'storefront-status';
            status.dataset.storefrontStatus = '';
            status.textContent = 'Loading current inventory…';
            tabs.insertAdjacentElement('afterend', status);
        }

        header.querySelector('[data-storefront-open-cart]')?.addEventListener('click', openCart);
        return section;
    }

    function buildCartDrawer() {
        if (document.querySelector('[data-storefront-cart-overlay]')) return;
        const overlay = document.createElement('div');
        overlay.className = 'storefront-cart-overlay';
        overlay.dataset.storefrontCartOverlay = '';
        overlay.innerHTML = `
            <aside class="storefront-cart-drawer" role="dialog" aria-modal="true" aria-label="Shopping cart">
                <div class="storefront-cart-header">
                    <h3>Your Cart</h3>
                    <button type="button" class="storefront-cart-close" aria-label="Close cart" data-storefront-close-cart>&times;</button>
                </div>
                <div class="storefront-cart-items" data-storefront-cart-items></div>
                <div class="storefront-cart-footer">
                    <div class="storefront-cart-total">
                        <span>Subtotal</span>
                        <span data-storefront-cart-subtotal>$0.00</span>
                    </div>
                    <p class="storefront-checkout-note">USPS shipping and applicable sales tax are calculated from the delivery address during secure Stripe checkout.</p>
                    <div class="storefront-checkout-status" data-storefront-checkout-status aria-live="polite"></div>
                    <button type="button" class="storefront-add-button storefront-checkout-button" data-storefront-checkout disabled>
                        Secure Checkout
                    </button>
                </div>
            </aside>
        `;

        overlay.addEventListener('click', event => {
            if (event.target === overlay) closeCart();
        });
        overlay.querySelector('[data-storefront-close-cart]').addEventListener('click', closeCart);
        overlay.querySelector('[data-storefront-checkout]').addEventListener('click', beginCheckout);
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && overlay.classList.contains('open')) closeCart();
        });
        document.body.appendChild(overlay);
    }

    async function requestJson(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                apikey: SUPABASE_PUBLISHABLE_KEY,
                'Content-Type': 'application/json',
                ...(options.headers || {})
            }
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || payload.message || `Request failed (${response.status})`);
        return payload;
    }

    // Deduplicate requests from the storefront and its photo controller.
    let catalogRequest = null;
    let lastCatalogAttempt = 0;
    let lastCatalogSuccess = 0;

    async function fetchCatalogOnce() {
        const status = document.querySelector('[data-storefront-status]');
        if (!status) return null;
        status.hidden = false;
        status.textContent = 'Loading current inventory…';
        lastCatalogAttempt = Date.now();

        try {
            const [products] = await Promise.all([
                requestJson(CATALOG_URL, { method: 'POST', body: '{}' }),
                loadProductThumbnails(),
                loadPublishedSlugs()
            ]);
            if (!Array.isArray(products)) throw new Error('Catalog response was invalid.');
            const { verifiedCatalogPhotos } = await import('/shop/catalog-photos.mjs?v=20261128-authority-1');
            verifiedPhotos = await verifiedCatalogPhotos(products, productThumbnails);
            state.products = new Map(products.map(product => [Number(product.item_id), product]));
            state.loaded = true;
            lastCatalogSuccess = Date.now();
            rememberCartNames();
            renderProducts(products);
            renderCart();
            handleStorefrontRequest();
            status.hidden = true;
            window.dispatchEvent(new CustomEvent('rre:catalog-updated', { detail: { products } }));
            return products;
        } catch (error) {
            console.error('[storefront] catalog error', error);
            state.products.clear();
            state.loaded = false;
            verifiedPhotos = {};
            renderProducts([]);
            renderCart();
            window.dispatchEvent(new CustomEvent("rre:catalog-updated", { detail: { products: [] } }));
            status.hidden = false;
            status.innerHTML = 'We could not load current inventory. Please refresh or <a href="mailto:rrereptiles@gmail.com">contact us</a>.';
            return null;
        }
    }

    async function fetchCatalog() {
        if (catalogRequest) return catalogRequest;
        catalogRequest = fetchCatalogOnce();
        try {
            return await catalogRequest;
        } finally {
            catalogRequest = null;
        }
    }

    function getCatalogSnapshot() {
        return {
            products: state.loaded ? Array.from(state.products.values()) : null,
            photos: verifiedPhotos,
            lastAttempt: lastCatalogAttempt,
            lastSuccess: lastCatalogSuccess
        };
    }



    function markCardAvailability(card, product = null) {
        if (product) syncProductDetailLink(card, product);
        const info = card.querySelector('.product-info') || card;
        const price = info.querySelector('.price');
        if (price && product) price.textContent = productPrice(product);

        info.querySelectorAll('.inquire, [data-storefront-action], [data-storefront-stock-label], [data-storefront-local-pickup]').forEach(element => element.remove());

        if (product && isLocalPickupOnly(product)) {
            const badge = document.createElement('span');
            badge.className = 'storefront-local-pickup-badge';
            badge.dataset.storefrontLocalPickup = '';
            badge.textContent = 'Local Pickup Only';
            info.appendChild(badge);
        }

        const stock = document.createElement('p');
        stock.className = 'storefront-stock';
        stock.dataset.storefrontStockLabel = '';
        stock.textContent = product?.in_stock
            ? product.show_quantity === true
                ? 'In stock (' + Math.max(0, Number(product.available_quantity || 0)) + ' available)'
                : 'In stock'
            : 'Out of stock';
        info.appendChild(stock);

        if (product?.in_stock && purchaseMode(product) === 'checkout') {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'storefront-add-button';
            button.dataset.storefrontAction = '';
            button.dataset.storefrontAdd = String(product.item_id);
            button.textContent = 'Add to Cart';
            info.appendChild(button);
            return;
        }

        if (product?.in_stock && purchaseMode(product) === 'inquiry') {
            const link = document.createElement('a');
            link.className = 'storefront-inquiry-button';
            link.dataset.storefrontAction = '';
            link.href = `mailto:rrereptiles@gmail.com?subject=${encodeURIComponent(`Inquiry about ${product.public_name}`)}`;
            link.textContent = 'Inquire';
            info.appendChild(link);
            return;
        }

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'storefront-add-button';
        button.dataset.storefrontAction = '';
        button.disabled = true;
        button.textContent = 'Out of Stock';
        info.appendChild(button);
    }

    function generatedCard(product) {
        const card = document.createElement('div');
        card.className = 'product-card';
        card.dataset.storefrontGenerated = 'true';
        card.dataset.storefrontItemId = String(product.item_id);
        const description = product.short_description || product.description || '';
        const animalId = storefrontCategory(product) === 'animals'
            ? String(product.animal_details?.name_id ?? '').trim()
            : '';
        const gender = product.animal_group
            ? animalGenders.get(product.animal_details?.gender)
            : null;
        const title = `<h3>${escapeHtml(product.public_name)}</h3>`;
        const titleWithGender = gender
            ? `<div class="storefront-animal-title">
                ${title}
                <span class="storefront-animal-gender" id="storefront-animal-gender-${escapeHtml(product.item_id)}"
                    role="img" aria-label="Gender: ${gender.label}" title="${gender.label}">${gender.symbol}</span>
            </div>`
            : title;
        card.innerHTML = `
            <img src="${escapeHtml(productImage(product))}" alt="${escapeHtml(product.public_name)}" class="product-img" loading="lazy" decoding="async">
            <div class="product-info">
                ${titleWithGender}
                ${animalId ? `<p class="storefront-animal-id" id="storefront-animal-id-${escapeHtml(product.item_id)}">(${escapeHtml(animalId)})</p>` : ''}
                ${description ? `<p class="species">${escapeHtml(description)}</p>` : ''}
                <span class="price">${escapeHtml(productPrice(product))}</span>
            </div>
        `;
        markCardAvailability(card, product);
        return card;
    }










































































































































    function storefrontCategory(product) {
        const category = String(product?.store_category || '').trim().toLowerCase();
        if (['animal', 'animals', 'reptile', 'reptiles', 'geckos-crested', 'geckos-other'].includes(category)) {
            return 'animals';
        }
        return category || 'husbandry-supplies';
    }

    const ANIMAL_GROUP_LABELS = new Map([
        ['gecko', 'Geckos'],
        ['lizard_skink', 'Lizards & Skinks'],
        ['frog_amphibian', 'Frogs & Amphibians'],
        ['snake', 'Snakes'],
        ['turtle_tortoise', 'Turtles & Tortoises'],
        ['invertebrate', 'Invertebrates'],
        ['other', 'Other']
    ]);

    function animalGroup(product) {
        const group = String(product?.animal_group || '').trim().toLowerCase();
        return ANIMAL_GROUP_LABELS.has(group) ? group : 'other';
    }

    function compareAnimalProducts(a, b) {
        if (state.animalSort === 'name') {
            return String(a.public_name || '').localeCompare(String(b.public_name || ''));
        }
        if (state.animalSort === 'price-asc' || state.animalSort === 'price-desc') {
            const aPrice = Number(a.price || 0);
            const bPrice = Number(b.price || 0);
            const aPriced = aPrice > 0;
            const bPriced = bPrice > 0;
            if (aPriced !== bPriced) return aPriced ? -1 : 1;
            if (aPrice !== bPrice) {
                return state.animalSort === 'price-asc' ? aPrice - bPrice : bPrice - aPrice;
            }
        }
        const aOrder = Number.isFinite(Number(a.display_order)) ? Number(a.display_order) : 0;
        const bOrder = Number.isFinite(Number(b.display_order)) ? Number(b.display_order) : 0;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return String(a.public_name || '').localeCompare(String(b.public_name || ''));
    }

    function applyAnimalBrowseState() {
        const panel = document.getElementById('shop-animals');
        const grid = panel?.querySelector('.product-grid');
        const count = panel?.querySelector('[data-animal-results-count]');
        if (!grid) return;

        const cards = Array.from(grid.querySelectorAll('.product-card[data-storefront-item-id]'));
        const visible = [];
        cards.forEach(card => {
            const product = state.products.get(Number(card.dataset.storefrontItemId));
            if (!product) return;
            const matches = state.animalGroup === 'all' || animalGroup(product) === state.animalGroup;
            card.classList.toggle('animal-filter-hidden', !matches);
            if (matches) visible.push({ card, product });
        });

        visible.sort((a, b) => compareAnimalProducts(a.product, b.product));
        visible.forEach(({ card }) => grid.appendChild(card));

        panel.querySelectorAll('[data-animal-group]').forEach(button => {
            const selected = button.dataset.animalGroup === state.animalGroup;
            button.classList.toggle('active', selected);
            button.setAttribute('aria-pressed', selected ? 'true' : 'false');
        });
        const sort = panel.querySelector('[data-animal-sort]');
        if (sort && sort.value !== state.animalSort) sort.value = state.animalSort;
        if (count) count.textContent = `${visible.length} animal${visible.length === 1 ? '' : 's'} shown`;
    }

    function renderAnimalBrowseControls(products) {
        const panel = document.getElementById('shop-animals');
        const tools = panel?.querySelector('[data-animal-browse-tools]');
        const chips = panel?.querySelector('[data-animal-filter-chips]');
        const sort = panel?.querySelector('[data-animal-sort]');
        if (!tools || !chips || !sort) return;

        const animals = products.filter(product => storefrontCategory(product) === 'animals');
        if (animals.length === 0) {
            tools.hidden = true;
            return;
        }

        const counts = new Map();
        animals.forEach(product => {
            const group = animalGroup(product);
            counts.set(group, (counts.get(group) || 0) + 1);
        });
        if (state.animalGroup !== 'all' && !counts.has(state.animalGroup)) state.animalGroup = 'all';

        const buttons = [`<button type="button" class="animal-filter-chip" data-animal-group="all">All (${animals.length})</button>`];
        ANIMAL_GROUP_LABELS.forEach((label, group) => {
            const groupCount = counts.get(group) || 0;
            if (groupCount > 0) {
                buttons.push(`<button type="button" class="animal-filter-chip" data-animal-group="${group}">${escapeHtml(label)} (${groupCount})</button>`);
            }
        });
        chips.innerHTML = buttons.join('');
        chips.querySelectorAll('[data-animal-group]').forEach(button => {
            button.addEventListener('click', () => {
                state.animalGroup = button.dataset.animalGroup || 'all';
                applyAnimalBrowseState();
            });
        });
        sort.value = state.animalSort;
        sort.onchange = () => {
            state.animalSort = sort.value;
            applyAnimalBrowseState();
        };
        tools.hidden = false;
        applyAnimalBrowseState();
    }

    function renderProducts(products) {
        document.querySelectorAll('#page-shop .shop-category .product-card').forEach(card => card.remove());
        const seen = new Set();
        products.forEach(product => {
            const id = Number(product.item_id);
            if (seen.has(id)) return;
            seen.add(id);
            const category = storefrontCategory(product);
            const panel = document.getElementById('shop-' + category)
                || document.getElementById('shop-husbandry-supplies');
            const grid = panel?.querySelector('.product-grid');
            if (grid) grid.appendChild(generatedCard(product));
        });

        renderAnimalBrowseControls(products);

        document.querySelectorAll('[data-storefront-add]').forEach(button => {
            button.addEventListener('click', () => addToCart(Number(button.dataset.storefrontAdd)));
        });
    }

    function addToCart(itemId) {
        const product = state.products.get(itemId);
        if (!product || !product.in_stock || purchaseMode(product) !== 'checkout') return;
        const limit = cartLimit(product);
        const existing = state.cart.find(item => item.itemId === itemId);
        if (existing && existing.quantity < limit) existing.quantity += 1;
        else if (!existing && limit > 0) state.cart.push({ itemId, quantity: 1 });
        saveCart();
        renderCart();
        openCart();
    }

    function updateQuantity(itemId, delta) {
        const item = state.cart.find(entry => entry.itemId === itemId);
        const product = state.products.get(itemId);
        if (!item || (delta > 0 && item.quantity >= cartLimit(product))) return;
        item.quantity = Math.max(0, item.quantity + delta);
        if (item.quantity === 0) state.cart = state.cart.filter(entry => entry.itemId !== itemId);
        saveCart();
        renderCart();
    }

    function removeFromCart(itemId) {
        state.cart = state.cart.filter(item => item.itemId !== itemId);
        saveCart();
        renderCart();
    }

    function renderCart() {
        document.querySelectorAll('[data-storefront-cart-count]').forEach(element => {
            element.textContent = String(totalCartQuantity());
        });
        const itemsContainer = document.querySelector('[data-storefront-cart-items]');
        const subtotalElement = document.querySelector('[data-storefront-cart-subtotal]');
        if (!itemsContainer || !subtotalElement) return;
        const names = cartNames();
        if (state.cart.length === 0) {
            itemsContainer.innerHTML = '<div class="storefront-cart-empty">Your cart is empty.</div>';
        } else {
            itemsContainer.innerHTML = state.cart.map(item => {
                const product = state.products.get(item.itemId);
                const name = product?.public_name || names[item.itemId] || `Item #${item.itemId}`;
                const limit = cartLimit(product);
                const price = product ? `${currency.format(Number(product.price))} each` : 'Review availability at checkout';
                const status = state.loaded && limit < item.quantity
                    ? (limit > 0 ? `Only ${limit} available` : 'Unavailable for checkout')
                    : '';
                return `
                    <div class="storefront-cart-item">
                        <img src="${escapeHtml(product ? productImage(product) : '/images/Logo.svg')}" alt="" loading="lazy">
                        <div>
                            <h4>${escapeHtml(name)}</h4>
                            <div class="storefront-cart-item-price">${escapeHtml(price)}</div>
                            ${status ? `<div class="storefront-cart-item-price">${escapeHtml(status)}</div>` : ''}
                            <div class="storefront-quantity-controls" aria-label="Quantity controls">
                                <button type="button" data-storefront-decrease="${item.itemId}" aria-label="Decrease quantity">&minus;</button>
                                <span>${item.quantity}</span>
                                <button type="button" data-storefront-increase="${item.itemId}" aria-label="Increase quantity"${item.quantity >= limit ? ' disabled' : ''}>+</button>
                            </div>
                        </div>
                        <button type="button" class="storefront-remove-item" data-storefront-remove="${item.itemId}" aria-label="Remove ${escapeHtml(name)}">&times;</button>
                    </div>
                `;
            }).join('');
        }
        itemsContainer.querySelectorAll('[data-storefront-decrease]').forEach(button => {
            button.addEventListener('click', () => updateQuantity(Number(button.dataset.storefrontDecrease), -1));
        });
        itemsContainer.querySelectorAll('[data-storefront-increase]').forEach(button => {
            button.addEventListener('click', () => updateQuantity(Number(button.dataset.storefrontIncrease), 1));
        });
        itemsContainer.querySelectorAll('[data-storefront-remove]').forEach(button => {
            button.addEventListener('click', () => removeFromCart(Number(button.dataset.storefrontRemove)));
        });
        subtotalElement.textContent = currency.format(cartSubtotal());
        updateCheckoutVisibility();
    }

    function setCheckoutStatus(message, type = '') {
        const status = document.querySelector('[data-storefront-checkout-status]');
        if (!status) return;
        status.textContent = message;
        status.className = `storefront-checkout-status ${type}`.trim();
    }

    function updateCheckoutVisibility() {
        const button = document.querySelector('[data-storefront-checkout]');
        if (!button) return;
        const hasItems = state.loaded && state.cart.length > 0;
        button.disabled = !hasItems;
        setCheckoutStatus(hasItems
            ? 'Secure card and wallet payments are processed by Stripe.'
            : 'Products will become purchasable as their shipping details are verified.');
    }















































































































































    function handleStorefrontRequest() {
        const params = new URLSearchParams(window.location.search);
        const requestedValue = params.get('add');
        const requestedItemId = requestedValue === null ? null : Number(requestedValue);
        const hasRequestedItem = Number.isInteger(requestedItemId) && requestedItemId > 0;
        const shouldOpenCart = params.get('cart') === 'open' || hasRequestedItem;

        if (hasRequestedItem) addToCart(requestedItemId);
        else if (shouldOpenCart) openCart();

        if (!shouldOpenCart) return;
        params.delete('add');
        params.delete('cart');
        const query = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }

    function beginCheckout() {
        if (!state.loaded || state.cart.length === 0) return;
        const preview = new URLSearchParams(window.location.search).get('storefront-preview') === '1';
        window.location.assign(`/checkout.html${preview ? '?storefront-preview=1' : ''}`);
    }

    function openCart() {
        const overlay = document.querySelector('[data-storefront-cart-overlay]');
        if (!overlay) return;
        overlay.classList.add('open');
        document.body.classList.add('storefront-cart-open');
        overlay.querySelector('[data-storefront-close-cart]')?.focus();
    }

    function closeCart() {
        const overlay = document.querySelector('[data-storefront-cart-overlay]');
        if (!overlay) return;
        overlay.classList.remove('open');
        document.body.classList.remove('storefront-cart-open');
    }

    function updateWebsitePrivacyPolicy() {
        const section = document.getElementById('privacy-policy');
        if (!section) return;
        section.innerHTML = `
            <h3>Privacy Policy</h3>
            <p><strong>Last updated:</strong> July 24, 2026</p>
            <p>This privacy policy applies to rrereptiles.com, our online storefront, and customer communications. ReptiLog is covered by its own <a href="https://reptilog.app/privacy-policy.html" target="_blank" rel="noopener">privacy policy</a>.</p>

            <h4>Information We Collect</h4>
            <p>When you contact us, use the storefront, or place an order, we may receive your name, email address, phone number, billing or shipping address, order details, messages, transaction status, and technical information needed to operate and secure the website.</p>
            <p>The storefront stores cart contents in your browser and maintains a temporary checkout-session record so your cart and Stripe checkout can function correctly.</p>

            <h4>Payments</h4>
            <p>Online payments are processed by Stripe through its secure checkout interface. Red Rocks Exotic Reptiles does not receive or store your complete card number or security code. We receive the transaction and order information needed to process, fulfill, refund, and support your purchase.</p>

            <h4>How We Use and Share Information</h4>
            <p>Information is used to process payments, calculate shipping and applicable taxes, fulfill orders, communicate with customers, maintain inventory and accounting records, prevent fraud, and comply with legal obligations.</p>
            <p>We may share necessary information with Stripe, Supabase, shipping carriers, transactional email providers, and website infrastructure providers. We do not sell personal information or provide customer order information to advertisers.</p>

            <h4>Retention, Security, and Requests</h4>
            <p>We retain records as reasonably necessary for fulfillment, customer service, accounting, tax, dispute, fraud-prevention, and legal purposes. We use reasonable safeguards, but no online system can guarantee absolute security.</p>
            <p>You may contact <a href="mailto:rrereptiles@gmail.com">rrereptiles@gmail.com</a> to request access to, correction of, or deletion of personal information we control. Some records may need to be retained for legal, tax, accounting, or fraud-prevention purposes.</p>

            <p><a href="/policies/privacy-policy.html" target="_blank" rel="noopener"><strong>Read the full Privacy Policy</strong></a></p>
        `;
    }

    function init() {
        updateWebsitePrivacyPolicy();
        ensureTropicalPlantCategory();
        ensureFeederPickupNotice();
        const shell = buildStorefrontShell();
        if (!shell) return;
        buildCartDrawer();
        renderCart();
        fetchCatalog();
    }

    window.RREStorefront = { refresh: fetchCatalog, getCatalogSnapshot, openCart };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
