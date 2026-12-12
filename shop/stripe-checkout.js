(() => {
    'use strict';

    const SUPABASE_URL = 'https://zezpkoulxjagljjbyhhk.supabase.co';
    let productThumbnails = {};

    async function loadProductThumbnails() {
        try {
            const response = await fetch('/shop/product-thumbnails.json?v=20261128-catalog-photos-1', { cache: 'no-cache' });
            if (response.ok) productThumbnails = await response.json();
        } catch (_) {
            productThumbnails = {};
        }
    }
    const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_w1szxATkVRFs2JBQOyG8rg_ULipgOPv';
    const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
    const CATALOG_URL = `${SUPABASE_URL}/rest/v1/rpc/get_storefront_catalog`;
    const CART_STORAGE_KEY = 'rre-storefront-cart-v1';
    const SESSION_STORAGE_KEY = 'rre-stripe-checkout-session-v1';
    const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

    let checkoutInstance = null;
    let activeSession = loadActiveSession();

    function cart() {
        let items;
        try {
            items = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '[]');
        } catch (_) {
            return [];
        }
        if (!Array.isArray(items)) return [];
        try {
            const names = JSON.parse(localStorage.getItem('rre-storefront-cart-names-v1') || '{}');
            return items.map(item => ({ ...item, name: names?.[item?.itemId] }));
        } catch (_) {
            return items;
        }
    }

    function loadActiveSession() {
        try {
            const value = JSON.parse(sessionStorage.getItem(SESSION_STORAGE_KEY) || 'null');
            return value && typeof value === 'object' ? value : null;
        } catch (_) {
            return null;
        }
    }

    function saveActiveSession(value) {
        activeSession = value;
        if (value) sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(value));
        else sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#039;');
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

    function setText(selector, value) {
        const element = document.querySelector(selector);
        if (element) element.textContent = value;
    }

    function showError(message) {
        document.querySelector('[data-checkout-loading]')?.setAttribute('hidden', '');
        document.querySelector('[data-checkout-layout]')?.setAttribute('hidden', '');
        const error = document.querySelector('[data-checkout-error]');
        error?.removeAttribute('hidden');
        setText('[data-checkout-error-message]', message);
    }

    function showPendingTotals(subtotal) {
        setText('[data-checkout-subtotal]', currency.format(subtotal));
        setText('[data-checkout-shipping]', 'Calculated at order review');
        setText('[data-checkout-tax]', 'Calculated at order review');
        setText('[data-checkout-total]', 'Calculated at order review');
        setText('[data-checkout-total-note]', 'Complete the delivery address in Stripe to see the final total.');
        document.querySelector('[data-checkout-totals]')?.classList.remove('is-final');
    }

    function showFinalTotals(result) {
        const shipping = Number(result.shippingTotal);
        const tax = Number(result.amountTax);
        const total = Number(result.orderTotal);
        if (!Number.isFinite(shipping) || !Number.isFinite(tax) || !Number.isFinite(total)) return;

        setText('[data-checkout-shipping]', currency.format(shipping));
        setText('[data-checkout-tax]', currency.format(tax));
        setText('[data-checkout-total]', currency.format(total));
        setText('[data-checkout-total-note]', 'Final shipping, tax, and total match the Stripe Checkout review.');
        document.querySelector('[data-checkout-totals]')?.classList.add('is-final');
    }

    function renderSummary(products, items, { reserved = false } = {}) {
        const catalog = new Map(products.map(product => [Number(product.item_id), product]));
        const subtotal = items.reduce((sum, item) => {
            return sum + Number(catalog.get(item.itemId)?.price || 0) * item.quantity;
        }, 0);
        document.querySelector('[data-checkout-items]').innerHTML = items.map(item => {
            const product = catalog.get(item.itemId);
            const name = product?.public_name || item.name || `Item #${item.itemId}`;
            const each = Number(product?.price || 0);
            return `
                <div class="checkout-item">
                    <img src="${escapeHtml(productThumbnails[String(item.itemId)]?.card || '/images/Logo.svg')}" alt="">
                    <div>
                        <h3>${escapeHtml(name)}</h3>
                        <p>Qty ${item.quantity}${reserved ? '' : ` × ${currency.format(each)}`}</p>
                    </div>
                    ${reserved ? '' : `<strong>${currency.format(each * item.quantity)}</strong>`}
                </div>
            `;
        }).join('');

        showPendingTotals(subtotal);
        if (reserved) {
            setText('[data-checkout-subtotal]', 'See payment form');
            setText('[data-checkout-total-note]', 'Your reserved order and prices are shown in Stripe.');
        }
        document.querySelector('[data-checkout-layout]').hidden = false;
    }

    async function confirmCartChanges(changes, hasEligibleItems) {
        const review = document.querySelector('[data-checkout-review]');
        const list = review.querySelector('[data-checkout-review-changes]');
        list.replaceChildren(...changes.map(({ name, reason }) => {
            const line = document.createElement('li');
            line.textContent = `${name} — ${reason}`;
            return line;
        }));
        const button = review.querySelector('[data-confirm-cart-review]');
        const empty = review.querySelector('[data-checkout-review-empty]');
        review.hidden = false;
        button.hidden = !hasEligibleItems;
        empty.hidden = hasEligibleItems;
        if (!hasEligibleItems) return false;
        await new Promise(resolve => button.addEventListener('click', resolve, { once: true }));
        review.hidden = true;
        return true;
    }

    async function cancelSession(sessionId) {
        if (!sessionId) return;
        try {
            await requestJson(`${FUNCTIONS_URL}/cancel-stripe-checkout`, {
                method: 'POST',
                body: JSON.stringify({ sessionId })
            });
        } catch (error) {
            console.warn('[checkout] cancellation cleanup failed', error);
        }
    }

    async function initialize() {
        try {
            const { normalizeCart, checkoutLines, cartHash, canResumeCheckout, fetchCartProducts, reviewCart } =
                await import('./checkout-cart-review.mjs?v=20261212-cart-review');
            let items = normalizeCart(cart());
            if (items.length === 0) {
                showError('Your cart is empty. Return to the shop and add an item before checking out.');
                return;
            }
            if (activeSession && !canResumeCheckout(activeSession, items)) {
                await cancelSession(activeSession.sessionId);
                saveActiveSession(null);
            }

            const [products, config] = await Promise.all([
                fetchCartProducts(CATALOG_URL, items, requestJson),
                requestJson(`${FUNCTIONS_URL}/stripe-config`, { method: 'GET' }),
                loadProductThumbnails()
            ]);
            if (!config.checkoutEnabled || !config.stripePublishableKey) throw new Error('Stripe checkout is not configured.');

            const previewEnabled = new URLSearchParams(window.location.search).get('storefront-preview') === '1';
            const liveMode = String(config.stripeEnvironment).toLowerCase() === 'live';
            if (liveMode && !config.publicStorefrontEnabled && !previewEnabled) {
                throw new Error('Online checkout is not open to the public yet.');
            }
            if (!liveMode) document.querySelector('[data-checkout-sandbox]')?.removeAttribute('hidden');

            const reserved = canResumeCheckout(activeSession, items);
            if (!reserved) {
                if (activeSession) {
                    await cancelSession(activeSession.sessionId);
                    saveActiveSession(null);
                }
                const { eligible, changes } = reviewCart(items, products);
                if (changes.length > 0) {
                    renderSummary(products, eligible);
                    const loading = document.querySelector('[data-checkout-loading]');
                    loading.hidden = true;
                    if (!await confirmCartChanges(changes, eligible.length > 0)) return;
                    items = eligible;
                    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(checkoutLines(items)));
                    loading.hidden = false;
                }
            }
            renderSummary(products, items, { reserved });
            const currentHash = cartHash(items);

            const stripe = Stripe(config.stripePublishableKey);
            const fetchClientSecret = async () => {
                if (canResumeCheckout(activeSession, items)) return activeSession.clientSecret;
                const session = await requestJson(`${FUNCTIONS_URL}/create-stripe-checkout`, {
                    method: 'POST',
                    body: JSON.stringify({ cart: checkoutLines(items) })
                });
                saveActiveSession({
                    sessionId: session.sessionId,
                    clientSecret: session.clientSecret,
                    expiresAt: session.expiresAt,
                    cartHash: currentHash
                });
                return session.clientSecret;
            };

            const onShippingDetailsChange = async event => {
                try {
                    const result = await requestJson(`${FUNCTIONS_URL}/update-stripe-shipping`, {
                        method: 'POST',
                        body: JSON.stringify({
                            checkoutSessionId: event.checkoutSessionId,
                            shippingDetails: event.shippingDetails
                        })
                    });
                    showFinalTotals(result);
                    return { type: 'accept' };
                } catch (error) {
                    console.error('[checkout] shipping error', error);
                    return { type: 'reject', errorMessage: error.message || 'Shipping could not be calculated for this address.' };
                }
            };

            checkoutInstance = await stripe.initEmbeddedCheckout({ fetchClientSecret, onShippingDetailsChange });
            document.querySelector('[data-checkout-loading]')?.setAttribute('hidden', '');
            checkoutInstance.mount('#checkout');
        } catch (error) {
            console.error('[checkout] initialization error', error);
            showError(error.message || 'Secure checkout could not be loaded.');
        }
    }

    document.querySelector('[data-cancel-checkout]')?.addEventListener('click', async () => {
        const sessionId = activeSession?.sessionId;
        saveActiveSession(null);
        if (checkoutInstance?.destroy) checkoutInstance.destroy();
        await cancelSession(sessionId);
        const preview = new URLSearchParams(window.location.search).get('storefront-preview') === '1';
        window.location.assign(`/${preview ? '?storefront-preview=1' : ''}`);
    });

    document.querySelector('[data-retry-checkout]')?.addEventListener('click', () => window.location.reload());

    initialize();
})();
