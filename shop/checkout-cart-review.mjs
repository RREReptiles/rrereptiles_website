const catalogFields = [
    'item_id', 'public_name', 'price', 'purchase_mode', 'in_stock',
    'available_quantity', 'max_per_order', 'local_pickup_only', 'store_category'
];

export function normalizeCart(items) {
    const byId = new Map();
    if (!Array.isArray(items)) return [];
    for (const item of items) {
        if (!Number.isSafeInteger(item?.itemId) || item.itemId <= 0
            || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
        const previous = byId.get(item.itemId);
        const quantity = (previous?.quantity ?? 0) + item.quantity;
        if (!Number.isSafeInteger(quantity)) throw new Error('The cart quantity is too large.');
        const name = typeof item.name === 'string' ? item.name : previous?.name;
        byId.set(item.itemId, { itemId: item.itemId, quantity, ...(name && { name }) });
    }
    return [...byId.values()];
}

export function checkoutLines(items) {
    return items.map(({ itemId, quantity }) => ({ itemId, quantity }));
}

export function cartHash(items) {
    return JSON.stringify(checkoutLines(items).sort((a, b) => a.itemId - b.itemId));
}

export function canResumeCheckout(session, items, now = Date.now()) {
    return Boolean(session?.sessionId && session.clientSecret
        && Number(session.expiresAt) * 1000 > now
        && session.cartHash === cartHash(items));
}

export async function fetchCartProducts(catalogUrl, items, requestJson) {
    const ids = [...new Set(items.map(item => item.itemId))];
    const requests = [];
    for (let offset = 0; offset < ids.length; offset += 50) {
        const url = new URL(catalogUrl);
        url.searchParams.set('item_id', `in.(${ids.slice(offset, offset + 50).join(',')})`);
        url.searchParams.set('select', catalogFields.join(','));
        requests.push(requestJson(url.href, { method: 'POST', body: '{}' }));
    }
    const pages = await Promise.all(requests);
    if (pages.some(page => !Array.isArray(page))) throw new Error('Cart inventory could not be checked. Try again.');
    return pages.flat();
}

export function reviewCart(items, products) {
    const catalog = new Map(products.map(product => [Number(product.item_id), product]));
    const eligible = [];
    const changes = [];
    for (const item of items) {
        const product = catalog.get(item.itemId);
        const name = product?.public_name || item.name || `Item #${item.itemId}`;
        if (!product || product.purchase_mode !== 'checkout' || product.local_pickup_only || product.store_category === 'feeders') {
            changes.push({
                name,
                reason: product?.purchase_mode === 'inquiry' || product?.local_pickup_only
                    || product?.store_category === 'feeders'
                    ? 'Contact us to arrange purchase'
                    : 'Unavailable for checkout'
            });
            continue;
        }
        const available = Math.max(0, Math.floor(Number(product.available_quantity) || 0));
        const limit = product.max_per_order == null ? available : Math.min(available, Number(product.max_per_order));
        const quantity = product.in_stock ? Math.min(item.quantity, limit) : 0;
        if (quantity < item.quantity) {
            changes.push({
                name,
                reason: quantity > 0
                    ? `Only ${quantity} of ${item.quantity} can be ordered`
                    : 'Sold out'
            });
        }
        if (quantity > 0) eligible.push({ itemId: item.itemId, quantity, name });
    }
    return { eligible, changes };
}
