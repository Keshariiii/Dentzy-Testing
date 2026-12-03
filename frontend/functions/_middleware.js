const NOINDEX = 'noindex, nofollow, noarchive';

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname === 'dentzy.in' || url.hostname === 'www.dentzy.in') {
    return context.next();
  }
  if (url.pathname === '/sitemap.xml') {
    return new Response('Not Found', { status: 404, headers: { 'X-Robots-Tag': NOINDEX } });
  }
  if (url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nAllow: /\n', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': NOINDEX },
    });
  }
  const res = await context.next();
  const headers = new Headers(res.headers);
  headers.set('X-Robots-Tag', NOINDEX);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
