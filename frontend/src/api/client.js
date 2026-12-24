export async function apiFetch(path, { method = "GET", body, signal, isForm = false } = {}) {
  const opts = { method, signal, headers: {} };
  if (body !== undefined) {
    if (isForm) {
      opts.body = body;
    } else {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
  }
  const t0 = performance.now();
  const res = await fetch(path, opts);
  const clientMs = Math.round(performance.now() - t0);
  const serverTiming = res.headers.get("Server-Timing") || "";

  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err.detail || JSON.stringify(err);
    } catch {
      msg = (await res.text()) || msg;
    }
    const e = new Error(msg);
    e.status = res.status;
    throw e;
  }
  if (contentType.includes("application/json")) {
    const data = await res.json();
    return { data, clientMs, serverTiming };
  }
  return { data: res, clientMs, serverTiming };
}
