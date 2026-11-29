const placeholder = '/images/Logo.svg';
function pathOf(source) {
    try {
        const url = new URL(source, 'https://rrereptiles.com/');
        return ['rrereptiles.com','www.rrereptiles.com'].includes(url.hostname) ? decodeURIComponent(url.pathname) : null;
    } catch (_) { return null; }
}
function validVariant(photo) {
    return photo && ['card', 'detail'].every(key =>
        typeof photo[key] === 'string' && photo[key].startsWith('/images/product-thumbnails/'));
}
async function digest(source) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function verifiedGallery(product, manifest) {
    const entry = manifest?.[String(product.item_id)];
    const sources = Array.isArray(product.image_urls) ? product.image_urls.filter(Boolean) :
        [product.image_url].filter(Boolean);
    if (!entry || !sources.length) return [];
    const candidates = entry.gallery || [entry];
    const legacy = entry.website || entry;
    const result = [];
    for (const source of [...new Set(sources)]) {
        let photo;
        if (pathOf(source) && legacy.source && pathOf(source) === pathOf(legacy.source)) {
            photo = legacy;
        } else {
            const hash = await digest(source);
            photo = candidates.find(value => value.card?.includes('/catalog-' + hash + '-480.webp') &&
                value.detail?.includes('/catalog-' + hash + '-960.webp'));
        }
        if (!validVariant(photo)) return [];
        result.push({card: photo.card, detail: photo.detail});
    }
    return result;
}
export async function verifiedCatalogPhotos(products, manifest) {
    const entries = await Promise.all(products.map(async product => {
        try { return [String(product.item_id), await verifiedGallery(product, manifest)]; }
        catch (_) { return [String(product.item_id), []]; }
    }));
    return Object.fromEntries(entries);
}
export { placeholder };
