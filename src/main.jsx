import React from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import "./style.css";
const root = document.getElementById("root");
// Keep the prompt in place without mounting links, media or page analytics.
if (!document.getElementById("instagram-prompt").hidden) root.remove();
// Deployed public pages arrive prerendered (scripts/static-site.mjs): attach to that
// HTML instead of drawing the page again.
else if (
  root.hasChildNodes() &&
  location.pathname.replace(/\/$/, "") !== "/admin"
)
  hydrateRoot(root, <App />);
else createRoot(root).render(<App />);
