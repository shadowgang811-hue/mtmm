const API_ORIGIN = "https://mtmm-api.shadowgang811.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const upstream = new URL(API_ORIGIN);
  upstream.pathname = incoming.pathname;
  upstream.search = incoming.search;
  const forwarded = new Request(upstream.toString(), request);
  const response = await fetch(forwarded);
  const headers = new Headers(response.headers);
  headers.delete("content-security-policy-report-only");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
