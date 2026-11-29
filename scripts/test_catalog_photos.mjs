import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { verifiedGallery } from '../shop/catalog-photos.mjs';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const source = 'https://example.supabase.co/storage/v1/object/public/reptitrax-item-photos/items/76/new.jpg';
const hash = createHash('sha256').update(source).digest('hex');
const current = {card:'/images/product-thumbnails/catalog-'+hash+'-480.webp',detail:'/images/product-thumbnails/catalog-'+hash+'-960.webp'};
const old = {card:'/images/product-thumbnails/76-480.webp',detail:'/images/product-thumbnails/76-960.webp',source:'/images/old.jpg'};
test('stale legacy photo cannot override current ReptiTrax gallery', async () => {
  assert.deepEqual(await verifiedGallery({item_id:76,image_urls:[source]}, {'76':old}), []);
});
test('matching optimized photos retain authoritative order', async () => {
  assert.deepEqual(await verifiedGallery({item_id:76,image_urls:[source]}, {'76':{gallery:[current]}}), [current]);
});
test('explicit clear never falls back', async () => {
  assert.deepEqual(await verifiedGallery({item_id:76,image_urls:[]}, {'76':old}), []);
});
test('legacy image survives only if explicitly referenced in current catalog', async () => {
  assert.deepEqual(await verifiedGallery({item_id:76,image_urls:['https://rrereptiles.com/images/old.jpg']}, {'76':old}), [{card:old.card,detail:old.detail}]);
});
