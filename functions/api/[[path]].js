const API_ORIGIN = "https://mtmm-api.shadowgang811.workers.dev";

export async function onRequest({ request }) {
  const incoming = new URL(request.url);
  const upstream = new URL(API_ORIGIN);
  upstream.pathname = incoming.pathname.replace(/^\\/api/, "") || "/";
  upstream.search = incoming.search;
  const forwarded = new Request(upstream.toString(), request);
  return fetch(forwarded);
}
