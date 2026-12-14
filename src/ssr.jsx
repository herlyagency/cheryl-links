import React from "react";
import { renderToString } from "react-dom/server";
import PublicPage from "./PublicPage";
// Used at deploy time by scripts/static-site.mjs to write the public page into the
// HTML, so it shows before any JavaScript has loaded.
export function render(site) {
  return renderToString(<PublicPage site={site} />);
}
