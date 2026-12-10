import DiscountBadge from "./DiscountBadge";
import { youtubeLiveStatus, unlockGatedLinks } from "./public-api";
import {
  LIVE_LINK_ID,
  visibleLive,
} from "../supabase/functions/_shared/youtube-live.js";
import { highlightOptions, highlightStyle } from "./highlights";
import Celebration from "./Celebration";
import React, { useState, useEffect, useRef } from "react";
import { Heart, Share2, Check, ArrowUpRight } from "lucide-react";
import {
  safeUrl,
  visible,
  linkThumbnail,
  socialFollowerTotal,
  followerCountText,
  followerSizes,
  followerFonts,
  readableOn,
  externalUrl,
  inAppBrowser,
} from "./model";
import {
  enabled,
  blocked,
  remembered,
  remember,
  startTracking,
  track,
  trackEngagement,
  onRenew,
} from "./analytics";
import { SocialIcon as Icon } from "./social-icons";
import {
  platformLabels as icons,
  resolvePlatform,
  isPaymentPlatform,
} from "./social-platforms";

const LIVE_POLL_MS = 180000;

// Accepts only "<https url> <n>w" entries, as written by scripts/static-site.mjs.
function safeSrcSet(value) {
  if (typeof value !== "string" || !value) return undefined;
  const parts = value.split(",").map((part) => part.trim().split(/\s+/));
  return parts.every(
    (p) => p.length === 2 && safeUrl(p[0], true) && /^\d+w$/.test(p[1]),
  )
    ? parts.map((p) => p.join(" ")).join(", ")
    : undefined;
}
function LinkImage({
  src,
  srcSet,
  sizes,
  icon,
  url,
  hero = false,
  eager = false,
}) {
  const [failed, setFailed] = useState(false);
  if (failed || !src)
    return hero ? (
      <div className="feature-art" aria-hidden="true">
        <span>
          stay
          <br />
          <i>curious.</i>
        </span>
      </div>
    ) : (
      <Icon name={icon} url={url} />
    );
  return (
    <img
      className={hero ? "feature-thumbnail" : undefined}
      src={src}
      srcSet={safeSrcSet(srcSet)}
      sizes={srcSet ? sizes : undefined}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
// The small square image beside a link's title. Static exports add a tiny variant
// so a 40px icon never downloads the full-size thumbnail.
function iconSource(link) {
  return (
    (link.thumbnailIcon && safeUrl(link.thumbnailIcon, true)) ||
    linkThumbnail(link)
  );
}
function FollowerStat({ socials, theme: t }) {
  const total = socialFollowerTotal(socials);
  if (total == null) return null;
  const platforms = [
    ...new Set(
      socials
        .filter(
          (s) =>
            s.active && s.followers > 0 && !isPaymentPlatform(s.icon, s.url),
        )
        .map((s) => resolvePlatform(s.icon, s.url)),
    ),
  ].slice(0, 4);
  const size = Object.hasOwn(followerSizes, t.followerSize)
    ? t.followerSize
    : "medium";
  const font = Object.hasOwn(followerFonts, t.followerFont)
    ? t.followerFont
    : "page";
  return (
    <p
      className={`follower-stat follower-${size} follower-font-${font}`}
      title="Combined manually entered followers and subscribers across visible accounts; this is not a unique audience."
    >
      {platforms.length > 0 && (
        <span className="follower-icons" aria-hidden="true">
          {platforms.map((name) => (
            <span key={name}>
              <Icon name={name} size={13} strokeWidth={2} />
            </span>
          ))}
        </span>
      )}
      <strong>{followerCountText(total, t.followerFormat)}</strong>
      <span className="follower-label">followers</span>
    </p>
  );
}
function LinkCard({
  link: l,
  theme: t,
  preview,
  primary = false,
  gate = null,
  external = false,
}) {
  const thumb = linkThumbnail(l);
  const href = gate ? "#" : safeUrl(l.url);
  function open(e) {
    if (gate) {
      e.preventDefault();
      gate(l);
      return;
    }
    if (!preview) track("link_click", l.id);
    if (external && l.adult && !preview && href) {
      e.preventDefault();
      openLink(href, true);
    }
  }
  const base = l.background || (primary ? t.accent : t.card);
  const bgImage = l.backgroundImage && safeUrl(l.backgroundImage, true);
  const hero = l.featured && !primary;
  return (
    <a
      className={
        `link-card highlight-${Object.hasOwn(highlightOptions, l.highlight) ? l.highlight : "none"} ` +
        (primary ? "primary-cta " : "") +
        (hero ? "featured " : "") +
        (thumb && !primary ? "rich-preview" : "")
      }
      href={href}
      target={gate ? undefined : "_blank"}
      rel="noopener noreferrer"
      role={gate ? "button" : undefined}
      aria-haspopup={gate ? "dialog" : undefined}
      onClick={open}
      style={{
        ...highlightStyle(l),
        background: bgImage
          ? `linear-gradient(${base}ee,${base}ee),url("${bgImage}") center/cover`
          : base,
        color: l.text || (primary ? readableOn(base) : t.text),
        borderColor: l.border || undefined,
        borderRadius: l.radius ?? t.radius,
        ...(primary && { "--cta-bg": base }),
      }}
    >
      {["shine", "glow"].includes(l.highlight) && (
        <span className="link-highlight" aria-hidden="true" />
      )}
      {!l.featured && !primary && thumb && (
        <div className="rich-preview-image">
          <LinkImage
            src={thumb}
            srcSet={l.thumbnailSrcset}
            sizes="(max-width: 520px) calc(100vw - 80px), 440px"
            icon={l.icon}
            url={l.url}
          />
        </div>
      )}
      {hero && (
        <span className="featured-label">
          LATEST & GREATEST <span>↗</span>
        </span>
      )}
      <div className="card-inner">
        <span className="card-icon">
          <LinkImage
            key={iconSource(l)}
            src={iconSource(l)}
            icon={l.icon}
            url={l.url}
            eager={primary}
          />
        </span>
        <span className="card-copy">
          <strong>
            {l.title}
            {l.adult && <span className="adult-chip">18+</span>}
          </strong>
          <DiscountBadge link={l} />
          {l.description && <span>{l.description}</span>}
        </span>
        {primary ? (
          <span className="cta-arrow" aria-hidden="true">
            <ArrowUpRight size={20} />
          </span>
        ) : (
          <ArrowUpRight size={18} className="card-arrow" />
        )}
      </div>
      {hero &&
        (thumb ? (
          <LinkImage
            key={thumb}
            src={thumb}
            srcSet={l.thumbnailSrcset}
            sizes="(max-width: 520px) calc(100vw - 66px), 456px"
            icon={l.icon}
            url={l.url}
            hero
          />
        ) : (
          <div className="feature-art" aria-hidden="true">
            <div className="art-circle" />
            <span>
              stay
              <br />
              <i>curious.</i>
            </span>
            <div className="art-rays">✳</div>
            <span className="art-note">
              a new perspective
              <br />
              is one click away
            </span>
          </div>
        ))}
    </a>
  );
}
// One copy of Cloudflare's script serves both the analytics check and the age gate.
function loadTurnstile() {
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

/** Leaves for the destination; with "external", tries the phone's own browser first. */
function openLink(url, external) {
  const target = external ? externalUrl(url, navigator.userAgent) : url;
  if (target !== url) {
    // If the hand-off does nothing (e.g. iOS before 17), open the plain address here.
    const fallback = setTimeout(() => {
      if (!document.hidden) location.href = url;
    }, 1500);
    document.addEventListener(
      "visibilitychange",
      () => clearTimeout(fallback),
      {
        once: true,
      },
    );
  }
  location.href = target;
}

const AGE_KEY = "cheryl-age-confirmed";
// 18+ addresses released by the adult-links function, kept for this page view only.
const unlocked = new Map();
function ageConfirmed() {
  try {
    return localStorage.getItem(AGE_KEY) === "yes";
  } catch {
    return false;
  }
}

/**
 * The same confirmation for every visitor: "I'm 18 or older" or "Go back".
 * Gated links arrive without an address; it is fetched only after a Turnstile check.
 */
function AgeGate({ link, external, preview, onClose }) {
  const [returning] = useState(() => !preview && ageConfirmed());
  const [step, setStep] = useState(returning ? "opening" : "ask");
  const box = useRef(null);
  const token = useRef("");
  const waiting = useRef([]);
  const needsUnlock = !link.url && !unlocked.has(link.id);

  useEffect(() => {
    if (!returning && !preview) track("age_gate_view", link.id);
  }, []);
  useEffect(() => {
    if (!needsUnlock) return;
    let id,
      cancelled = false;
    const failed = () => {
      waiting.current.splice(0).forEach(({ reject }) => reject(Error()));
    };
    if (!import.meta.env.VITE_TURNSTILE_SITE_KEY) return;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !box.current) return;
        id = turnstile.render(box.current, {
          sitekey: import.meta.env.VITE_TURNSTILE_SITE_KEY,
          theme: "light",
          appearance: "interaction-only",
          callback: (value) => {
            token.current = value;
            waiting.current.splice(0).forEach(({ resolve }) => resolve(value));
          },
          "expired-callback": () => {
            token.current = "";
          },
          "error-callback": failed,
        });
      })
      .catch(failed);
    return () => {
      cancelled = true;
      failed();
      if (id !== undefined) window.turnstile?.remove(id);
    };
  }, []);
  const checkToken = () =>
    token.current
      ? Promise.resolve(token.current)
      : !import.meta.env.VITE_TURNSTILE_SITE_KEY
        ? Promise.reject(Error("Turnstile is not configured"))
        : new Promise((resolve, reject) => {
            waiting.current.push({ resolve, reject });
            setTimeout(() => reject(Error("Timed out")), 20000);
          });

  async function go() {
    setStep("opening");
    try {
      let url = safeUrl(link.url) || unlocked.get(link.id);
      if (!url) {
        for (const l of await unlockGatedLinks(await checkToken()))
          if (safeUrl(l.url)) unlocked.set(l.id, safeUrl(l.url));
        url = unlocked.get(link.id);
      }
      if (!url) throw Error("Link unavailable");
      if (preview) {
        window.open(url, "_blank", "noopener,noreferrer");
        onClose();
        return;
      }
      track("link_click", link.id);
      openLink(url, external);
    } catch {
      setStep("error");
    }
  }
  useEffect(() => {
    if (returning) go();
  }, []);
  function confirm() {
    if (!preview) {
      try {
        localStorage.setItem(AGE_KEY, "yes");
      } catch {}
      track("age_gate_confirm", link.id);
    }
    go();
  }
  function back() {
    if (step === "ask" && !preview) track("age_gate_back", link.id);
    onClose();
  }
  useEffect(() => {
    const key = (e) => e.key === "Escape" && back();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });

  return (
    <div
      className="age-gate"
      onClick={(e) => e.target === e.currentTarget && back()}
    >
      <div
        className="age-gate-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="age-gate-title"
      >
        {step === "ask" && (
          <>
            <span className="age-gate-badge" aria-hidden="true">
              18+
            </span>
            <h2 id="age-gate-title">This link is for adults</h2>
            <p>
              <strong>{link.title}</strong> leads to content for people aged 18
              or older.
            </p>
            <button className="age-gate-confirm" onClick={confirm} autoFocus>
              I'm 18 or older
            </button>
            <button className="age-gate-back" onClick={back}>
              Go back
            </button>
          </>
        )}
        {step === "opening" && (
          <>
            <h2 id="age-gate-title">Opening {link.title}…</h2>
            <p className="age-gate-note">Checking your browser first.</p>
            <button className="age-gate-back" onClick={onClose}>
              Cancel
            </button>
          </>
        )}
        {step === "error" && (
          <>
            <h2 id="age-gate-title">This link didn't open</h2>
            <p>Please close this and try again in a moment.</p>
            <button className="age-gate-back" onClick={onClose} autoFocus>
              Close
            </button>
          </>
        )}
        <div ref={box} className="age-gate-check" />
      </div>
    </div>
  );
}

function Turnstile() {
  const ref = useRef(null);
  useEffect(() => {
    let id;
    let cancelled = false;
    const render = () => {
      if (!cancelled && window.turnstile && ref.current)
        id = window.turnstile.render(ref.current, {
          sitekey: import.meta.env.VITE_TURNSTILE_SITE_KEY,
          callback: startTracking,
          theme: "light",
          appearance: "interaction-only",
        });
      onRenew(() => id !== undefined && window.turnstile?.reset(id));
    };
    loadTurnstile()
      .then(render)
      .catch(() => {});
    const stopEngagement = trackEngagement();
    return () => {
      cancelled = true;
      stopEngagement();
      onRenew(null);
      if (id !== undefined) window.turnstile?.remove(id);
    };
  }, []);
  return <div ref={ref} className="turnstile" />;
}
function PublicPage({ site, preview = false }) {
  const { profile: p, theme: t, links, socials } = site;
  const [rememberDevice, setRemember] = useState(remembered);
  const [shareMessage, setShareMessage] = useState("");
  const [gated, setGated] = useState(null);
  const gateOn = p.ageGate !== false;
  const external = p.openExternal === true;
  // A link is gated when it is 18+ and the gate is on, or when it arrived without an
  // address (published while the gate was on).
  const gateFor = (l) => (l.adult && (gateOn || !l.url) ? setGated : null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const background =
    t.backgroundImage && safeUrl(t.backgroundImage, true)
      ? `linear-gradient(${t.background}cc,${t.background}cc),url("${safeUrl(t.backgroundImage, true)}") center/cover`
      : t.gradient
        ? `linear-gradient(150deg,${t.background},${t.backgroundEnd})`
        : t.background;
  const [liveResult, setLiveResult] = useState(null);
  useEffect(() => {
    let alive = true;
    if (["off", "manual"].includes(p.liveMode)) {
      setLiveResult(null);
      return;
    }
    // The server re-checks YouTube at most every 3 minutes, so polling faster only
    // spends Supabase Edge Function invocations. Background tabs don't poll at all.
    let last = 0;
    const load = () => {
      if (document.hidden || Date.now() - last < LIVE_POLL_MS - 1000) return;
      last = Date.now();
      youtubeLiveStatus()
        .then((result) => alive && setLiveResult(result))
        .catch(() => alive && setLiveResult({ status: "unknown" }));
    };
    load();
    const timer = setInterval(load, LIVE_POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [p.liveMode]);
  const live = visibleLive(p, liveResult);
  const shown = links.filter((l) => l.id !== LIVE_LINK_ID && visible(l, now));
  const primary = t.primaryCta === false ? null : shown[0];
  const rest = primary ? shown.slice(1) : shown;
  const left = t.align === "left";
  async function share() {
    if (!preview) track("share");
    try {
      if (navigator.share)
        await navigator.share({
          title: p.display_name,
          url: "https://cherylxxw.com",
        });
      else {
        await navigator.clipboard.writeText("https://cherylxxw.com");
        setShareMessage("Link copied");
        setTimeout(() => setShareMessage(""), 2000);
      }
    } catch {
      setShareMessage("Sharing unavailable");
    }
  }
  return (
    <div
      className={`public-page look-${t.look || "classic"} animation-${t.animation || "none"} ${preview ? "preview-page" : ""}`}
      style={{
        background,
        color: t.text,
        "--text": t.text,
        "--accent": t.accent,
        "--accent-text": readableOn(t.accent),
        "--page-background": t.background,
        colorScheme: t.mode,
        "--card": t.card,
        "--radius": t.radius + "px",
        "--gap": t.gap + "px",
        "--shadow":
          t.shadow === 0
            ? "none"
            : t.shadow === 2
              ? "0 8px 24px #00000012"
              : "0 3px 8px #00000005",
        fontFamily:
          t.font === "serif"
            ? "Georgia, serif"
            : "Inter, system-ui, sans-serif",
      }}
    >
      <Celebration theme={t} />
      <div className="public-top">
        <a className="wordmark" href="/" aria-label="Home">
          c<span>.</span>
        </a>
        {p.share && (
          <button
            className="share"
            onClick={share}
            aria-label="Share this page"
          >
            <Share2 size={17} />
          </button>
        )}
      </div>
      <main className="public-content" style={{ maxWidth: t.width }}>
        <header className={"profile " + (left ? "left" : "")}>
          <div
            className={`avatar-ring ${live ? "avatar-live" : ""}`}
            style={{ "--avatar-size": `${t.avatarSize}px` }}
          >
            <img
              src={safeUrl(p.avatar_url, true) || "/avatar.svg"}
              alt={`${p.display_name} profile`}
              width={t.avatarSize}
              height={t.avatarSize}
              fetchPriority="high"
              onError={(e) => {
                e.currentTarget.src = "/avatar.svg";
              }}
            />
            {live && <span className="avatar-live-label">LIVE</span>}
          </div>
          <p className="eyebrow">MY LITTLE CORNER OF THE INTERNET</p>
          <h1>
            {p.display_name}
            {p.badge && (
              <span
                className="profile-badge"
                title="Decorative profile badge"
                aria-label="Decorative profile badge"
              >
                <Check size={11} />
              </span>
            )}
            <span className="name-dot">.</span>
          </h1>
          {p.username && <p className="handle">@{p.username}</p>}
          <p className="bio">{p.bio}</p>
          <FollowerStat socials={socials} theme={t} />
        </header>
        {live && (
          <a
            className="youtube-live-card"
            href={live.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => !preview && track("link_click", LIVE_LINK_ID)}
          >
            {live.thumbnail && (
              <img
                src={live.thumbnail}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            )}
            <div>
              <span className="live-kicker">
                <i />
                LIVE NOW ON YOUTUBE
              </span>
              <strong>{live.title}</strong>
              <span className="live-watch">
                Watch live <ArrowUpRight size={16} />
              </span>
            </div>
          </a>
        )}
        {primary && (
          <div className="primary-cta-wrap">
            <LinkCard
              link={primary}
              theme={t}
              preview={preview}
              primary
              gate={gateFor(primary)}
              external={external}
            />
          </div>
        )}
        {socials.some((s) => s.active) && (
          <nav
            className={"social-row " + (left ? "left" : "")}
            aria-label="Social profiles"
          >
            {socials
              .filter((s) => s.active)
              .map((s) => (
                <a
                  key={s.id}
                  href={safeUrl(s.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={icons[resolvePlatform(s.icon, s.url)]}
                  onClick={() => !preview && track("link_click", s.id)}
                >
                  <Icon name={s.icon} url={s.url} size={17} />
                </a>
              ))}
          </nav>
        )}
        {rest.length > 0 && (
          <>
            <div className="link-heading">
              <span>
                {primary ? "MORE PLACES TO FIND ME" : "A FEW PLACES TO FIND ME"}
              </span>
              <span className="little-star">✳</span>
            </div>
            <section className="link-list" aria-label="More links">
              {rest.map((l) => (
                <LinkCard
                  key={l.id}
                  link={l}
                  theme={t}
                  preview={preview}
                  gate={gateFor(l)}
                  external={external}
                />
              ))}
            </section>
          </>
        )}
        <footer className="public-footer">
          <Heart size={12} />
          <span>{p.footer}</span>
          <small>
            © {new Date().getFullYear()} {p.display_name}
          </small>
          {!preview && enabled && (
            <button
              onClick={() => {
                remember(!rememberDevice);
                setRemember(!rememberDevice);
              }}
              title="Anonymous visit counts never use cookies. Remembering this device lets returning visits be recognised."
            >
              Remember this device for visit stats:{" "}
              {rememberDevice ? "on" : "off"}
            </button>
          )}
        </footer>
      </main>
      <a
        className="design-credit"
        href="https://moowomedia.com"
        target="_blank"
        rel="noopener noreferrer"
      >
        Custom designs by Moowo Media
      </a>
      {shareMessage && <div className="toast">{shareMessage}</div>}
      {gated && (
        <AgeGate
          key={gated.id}
          link={gated}
          external={external}
          preview={preview}
          onClose={() => setGated(null)}
        />
      )}
      {!preview && enabled && !blocked() && <Turnstile />}
    </div>
  );
}

export default PublicPage;
