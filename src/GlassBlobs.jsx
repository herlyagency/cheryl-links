import React from "react";

/**
 * Stands in for prints that have no photo yet: drifting blobs of clear glass that bend a moving
 * light. Purely abstract, so nothing here depicts or hints at a real poster. The styling, the
 * reduced-motion version and an explanation of the light are in style.css.
 */
export default function GlassBlobs({ tall = false, flip = false, label = "" }) {
  return (
    <div
      className={`glass-blobs ${tall ? "glass-tall" : ""} ${flip ? "glass-flip" : ""}`}
    >
      <div className="glass-scene" aria-hidden="true">
        <i className="glass-glow" />
        {[1, 2, 3, 4, 5].map((n) => (
          <i key={n} className={`glass-blob glass-blob-${n}`}>
            <i className="glass-light" />
            <i className="glass-core">
              <i className="glass-light" />
            </i>
            <i className="glass-shine" />
          </i>
        ))}
      </div>
      {label && <span className="glass-label">{label}</span>}
    </div>
  );
}
