/**
 * Public, stable URLs for RestaurantOS's bundled menu photography.
 *
 * Restaurant records are created by both the Vite application and CommonJS desktop
 * launchers. `import.meta.url` is not available in CommonJS, so persisting Vite's
 * fingerprinted import URL from the server made seeded restaurant photos disappear.
 * Keep these public paths stable and translate URLs saved by older builds here.
 */
const bundledMenuImages = new Set([
  'avatar_chef_owner_1792382623363.jpg',
  'dish_biryani_pot_1792382623746.jpg',
  'dish_butter_chicken_1792382622436.jpg',
  'dish_paneer_tikka_1792382622324.jpg',
  'hero_restaurant_interior_1792382622730.jpg',
  'avatar_chef_owner_1792382623363.webp',
  'dish_biryani_pot_1792382623746.webp',
  'dish_butter_chicken_1792382622436.webp',
  'dish_paneer_tikka_1792382622324.webp',
  'hero_restaurant_interior_1792382622730.webp',
]);

/** Only these bundled images are also published as .webp under public/restaurantos/menu/. */
const bundledWebpImages = new Set([
  'hero_restaurant_interior_1792382622730.webp',
]);

export function resolveRestaurantImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (!url) return '';

  const path = url.split(/[?#]/, 1)[0];
  const filename = path.slice(path.lastIndexOf('/') + 1)
    .replace(/-[a-z0-9_-]{8}(?=\.(?:png|jpe?g|webp|avif|gif)$)/i, '');

  // Serve the bundled file from public/restaurantos/menu/ with its REAL extension —
  // only the hero image ships as .webp, so rewriting every dish to .webp 404s.
  if (bundledMenuImages.has(filename)) {
    const preferred = filename.replace(/\.jpe?g$/i, '.webp');
    return `/restaurantos/menu/${bundledWebpImages.has(preferred) ? preferred : filename}`;
  }

  // External http(s) images are served through our own origin (image proxy) so that
  // hosts which block hotlinking still render on the guest menu.
  if (/^https?:\/\//i.test(url)) {
    return `/api/public/image-proxy?url=${encodeURIComponent(url)}`;
  }

  return url;
}
