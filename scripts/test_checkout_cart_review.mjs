import assert from 'node:assert/strict';
import test from 'node:test';
import {
    canResumeCheckout, cartHash, checkoutLines, fetchCartProducts, normalizeCart, reviewCart
} from '../shop/checkout-cart-review.mjs';

const cart = [
    { itemId: 10, quantity: 1, name: 'Gecko' },
    { itemId: 20, quantity: 3 },
    { itemId: 30, quantity: 1 }
];

function product(itemId, overrides = {}) {
    return {
        item_id: itemId, public_name: `Product ${itemId}`, purchase_mode: 'checkout',
        in_stock: true, available_quantity: 10, price: 5, ...overrides
    };
}

test('one missing line and one limit preserve the rest of the order for review', () => {
    const review = reviewCart(cart, [product(20, { max_per_order: 2 }), product(30)]);
    assert.deepEqual(checkoutLines(review.eligible), [{ itemId: 20, quantity: 2 }, { itemId: 30, quantity: 1 }]);
    assert.deepEqual(review.changes, [
        { name: 'Gecko', reason: 'Unavailable for checkout' },
        { name: 'Product 20', reason: 'Only 2 of 3 can be ordered' }
    ]);
    assert.equal(cart[1].quantity, 3);
});

test('inquiry-only and sold-out products have distinct messages', () => {
    const review = reviewCart(cart, [
        product(10, { local_pickup_only: true }), product(20, { purchase_mode: 'inquiry' }),
        product(30, { in_stock: false })
    ]);
    assert.deepEqual(review.eligible, []);
    assert.deepEqual(review.changes.map(change => change.reason), [
        'Contact us to arrange purchase', 'Contact us to arrange purchase', 'Sold out'
    ]);
});

test('catalog requests contain only requested IDs and fields and fail without dropping lines', async () => {
    const requests = [];
    const products = await fetchCartProducts('https://example.test/rpc/get_storefront_catalog', cart, async (url, options) => {
        requests.push({ url: new URL(url), options });
        return [product(20), product(30)];
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.searchParams.get('item_id'), 'in.(10,20,30)');
    assert.match(requests[0].url.searchParams.get('select'), /available_quantity/);
    assert.doesNotMatch(requests[0].url.searchParams.get('select'), /description|image_urls/);
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(products.length, 2);
    await assert.rejects(fetchCartProducts('https://example.test/catalog', cart, async () => ({})));
});

test('cart titles do not change matching reservations and expiry still applies', () => {
    const session = { sessionId: 'example', clientSecret: 'test', cartHash: cartHash(cart), expiresAt: 100 };
    const changedPresentation = [...cart].reverse().map(item => ({ ...item, name: 'Renamed' }));
    assert.equal(canResumeCheckout(session, changedPresentation, 99000), true);
    assert.equal(canResumeCheckout(session, changedPresentation, 100000), false);
    assert.equal(canResumeCheckout(session, changedPresentation.slice(1), 99000), false);
    assert.deepEqual(normalizeCart([{ itemId: 30, quantity: 1 }, { itemId: 30, quantity: 2 }]), [
        { itemId: 30, quantity: 3 }
    ]);
});
