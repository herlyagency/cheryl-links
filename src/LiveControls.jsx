import React, { useEffect, useState } from "react";
import { youtubeConnection } from "./api";
import { youtubeLiveStatus } from "./public-api";
import { CHANNEL_URL } from "../supabase/functions/_shared/youtube-live.js";
export default function LiveControls({ site, setSite, notify }) {
  const [connection, setConnection] = useState(null),
    [status, setStatus] = useState(null),
    [busy, setBusy] = useState(false);
  const profile = (values) =>
    setSite((site) => ({ ...site, profile: { ...site.profile, ...values } }));
  async function refresh() {
    setBusy(true);
    try {
      const [connection, status] = await Promise.all([
        youtubeConnection(),
        youtubeLiveStatus(),
      ]);
      setConnection(connection);
      setStatus(status);
    } catch (error) {
      notify(error.message, true);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);
  const outcome = new URLSearchParams(location.search).get("youtube");
  return (
    <>
      {outcome && (
        <div className="notice" role="status">
          {outcome === "connected"
            ? "YouTube connected. Automatic detection is ready."
            : outcome === "wrong-channel"
              ? "That account does not own @Cherylxxw. Connect the correct channel or Brand Account."
              : "Connection was not completed. Try connecting again."}
        </div>
      )}
      <section className="panel">
        <h2>Display mode</h2>
        <label className="field">
          <span>Live now mode</span>
          <select
            value={site.profile.liveMode || "auto"}
            onChange={(e) =>
              profile({
                liveMode: e.target.value,
                ...(e.target.value === "manual" && !site.profile.liveUrl
                  ? { liveUrl: `${CHANNEL_URL}/live` }
                  : {}),
              })
            }
          >
            <option value="auto">Automatic</option>
            <option value="manual">Force live</option>
            <option value="off">Off</option>
          </select>
        </label>
        {site.profile.liveMode === "manual" && (
          <>
            <label className="field">
              <span>YouTube stream URL</span>
              <input
                type="url"
                value={site.profile.liveUrl || ""}
                onChange={(e) => profile({ liveUrl: e.target.value })}
              />
            </label>
            <p className="small muted">
              Force live stays on until you change this mode. Use it only while
              streaming.
            </p>
          </>
        )}
        <p className="muted small">
          Automatic shows the badge and link only for verified public streams.
          Publish to apply changes.
        </p>
      </section>
      <section className="panel">
        <h2>YouTube connection</h2>
        <p>
          <a href={CHANNEL_URL} target="_blank" rel="noopener noreferrer">
            youtube.com/@Cherylxxw
          </a>
        </p>
        <p className="small muted">
          Read-only access checks broadcasts. It can’t upload or start streams.
        </p>
        <p role="status">
          {connection?.connected
            ? "Channel connected"
            : connection
              ? "Channel not connected"
              : "Checking connection…"}{" "}
          ·{" "}
          {status?.status === "live"
            ? "Public stream is live"
            : status?.status === "offline"
              ? "No public stream is live"
              : status?.status === "setup_required"
                ? "Automatic detection needs setup"
                : status?.status === "unknown"
                  ? "Live status could not be verified"
                  : "Checking live status…"}
        </p>
        {status?.checkedAt && (
          <p className="small muted">
            Last check: {new Date(status.checkedAt).toLocaleString()}
          </p>
        )}
        <div className="analytics-actions">
          <button className="button" disabled={busy} onClick={refresh}>
            Refresh status
          </button>
          <button
            className="primary"
            disabled={busy || !connection?.configured}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await youtubeConnection("connect");
                location.assign(result.url);
              } catch (error) {
                notify(error.message, true);
                setBusy(false);
              }
            }}
          >
            {connection?.connected ? "Reconnect YouTube" : "Connect YouTube"}
          </button>
          {connection?.connected && (
            <button
              className="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await youtubeConnection("disconnect");
                  await refresh();
                  notify("YouTube disconnected");
                } catch (error) {
                  notify(error.message, true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Disconnect
            </button>
          )}
        </div>
        <p className="small muted">
          Checks are cached for three minutes. Errors hide the live badge.
        </p>
        {!connection?.configured && connection && (
          <details>
            <summary>One-time Google setup</summary>
            <ol>
              <li>In Google Cloud, enable YouTube Data API v3.</li>
              <li>
                Configure Google Auth Platform for your own channel account. For
                an external app in Testing, add that account as a test user; its
                authorization may expire after seven days.
              </li>
              <li>
                Create an OAuth client of type Web application.{" "}
                {connection.callback ? (
                  <>
                    Add this exact authorized redirect URI:{" "}
                    <code className="live-callback">{connection.callback}</code>
                  </>
                ) : (
                  "Its authorized redirect URI appears here once this page is connected to Supabase."
                )}
              </li>
              <li>
                In Supabase → Edge Functions → Secrets, add{" "}
                <code>YOUTUBE_CLIENT_ID</code> and{" "}
                <code>YOUTUBE_CLIENT_SECRET</code>. Keep the secret out of
                GitHub variables and website code.
              </li>
              <li>
                Refresh status here, then choose Connect YouTube and authorize
                the @Cherylxxw channel.
              </li>
            </ol>
          </details>
        )}
      </section>
    </>
  );
}
