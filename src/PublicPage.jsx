import DiscountBadge from "./DiscountBadge";
import { youtubeLiveStatus } from "./public-api";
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
function LinkCard({ link: l, theme: t, preview, primary = false }) {
  const thumb = linkThumbnail(l);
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
      href={safeUrl(l.url)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => !preview && track("link_click", l.id)}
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
          <strong>{l.title}</strong>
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
    if (window.turnstile) render();
    else {
      let s = document.getElementById("turnstile-script");
      if (!s) {
        s = document.createElement("script");
        s.id = "turnstile-script";
        s.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        s.async = true;
        document.head.appendChild(s);
      }
      s.addEventListener("load", render, { once: true });
    }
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
            <LinkCard link={primary} theme={t} preview={preview} primary />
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
                <LinkCard key={l.id} link={l} theme={t} preview={preview} />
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
      {!preview && enabled && !blocked() && <Turnstile />}
    </div>
  );
}

export default PublicPage;
