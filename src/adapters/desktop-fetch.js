function tauriInvoke() {
  return globalThis.__TAURI__?.core?.invoke || null;
}

function abortError() {
  return new DOMException("The operation was aborted", "AbortError");
}

async function invokeWithAbort(invoke, payload, signal) {
  if (!signal) return invoke("desktop_http_request", payload);
  if (signal.aborted) throw abortError();
  return Promise.race([
    invoke("desktop_http_request", payload),
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(abortError()), { once: true }))
  ]);
}

export async function desktopAwareFetch(input, init = {}) {
  const invoke = tauriInvoke();
  if (!invoke) return globalThis.fetch(input, init);

  const headers = {};
  new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  const result = await invokeWithAbort(invoke, {
    request: {
      url: String(input instanceof Request ? input.url : input),
      method: String(init.method || (input instanceof Request ? input.method : "GET")).toUpperCase(),
      headers,
      body: init.body == null ? null : String(init.body)
    }
  }, init.signal);
  return new Response(result.body, {
    status: result.status,
    headers: result.headers
  });
}
