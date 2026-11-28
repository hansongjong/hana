// GET /c/:code — serve the static coupon page (site/c/index.html) for every coupon code.
// The page reads the code from the URL and calls /api/coupon/:code.
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  url.pathname = '/c/';
  const res = await env.ASSETS.fetch(new Request(url.toString(), request));
  const out = new Response(res.body, res);
  out.headers.set('x-robots-tag', 'noindex');
  out.headers.set('cache-control', 'no-store');
  return out;
}
