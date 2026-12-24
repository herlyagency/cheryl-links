// One copy of Cloudflare's script serves the analytics check, the age gate and the shop.
export function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    let s = document.getElementById("turnstile-script");
    if (!s) {
      s = document.createElement("script");
      s.id = "turnstile-script";
      s.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      document.head.appendChild(s);
    }
    s.addEventListener("load", () => resolve(window.turnstile), {
      once: true,
    });
    s.addEventListener("error", reject, { once: true });
  });
}

/** One fresh token. Each token works once, so every checkout attempt asks for its own. */
export async function turnstileToken(box) {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  if (!sitekey) throw Error("Turnstile is not configured");
  const turnstile = await loadTurnstile();
  return new Promise((resolve, reject) => {
    let id;
    const finish = (settle) => (value) => {
      clearTimeout(timer);
      if (id !== undefined) turnstile.remove(id);
      settle(value);
    };
    const timer = setTimeout(() => finish(reject)(Error("Timed out")), 60000);
    id = turnstile.render(box, {
      sitekey,
      theme: "light",
      appearance: "interaction-only",
      callback: finish(resolve),
      "error-callback": finish(reject),
    });
  });
}
