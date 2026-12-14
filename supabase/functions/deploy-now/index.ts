import { isOwner, cors } from "../_shared/owner.ts";
// Starts the "Deploy to GitHub Pages" workflow so published changes go live
// without waiting for the hourly schedule. Owner only.
// Secrets: GITHUB_DEPLOY_TOKEN (fine-grained token, this repo, Actions: read and write).
// Optional: GITHUB_REPO (default herlyagency/cheryl-links), GITHUB_WORKFLOW (default deploy.yml).
Deno.serve(async (req) => {
  const headers = cors(req);
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST")
    return new Response("{}", { status: 405, headers });
  if (!(await isOwner(req)))
    return new Response("{}", { status: 403, headers });
  const token = Deno.env.get("GITHUB_DEPLOY_TOKEN");
  if (!token)
    return Response.json(
      { error: "Set GITHUB_DEPLOY_TOKEN in Supabase function secrets." },
      { status: 500, headers },
    );
  const repo = Deno.env.get("GITHUB_REPO") || "herlyagency/cheryl-links";
  const workflow = Deno.env.get("GITHUB_WORKFLOW") || "deploy.yml";
  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "cheryl-links-deploy",
      },
      body: JSON.stringify({ ref: "main" }),
    },
  );
  if (res.status !== 204)
    return Response.json(
      { error: `GitHub refused the deploy (${res.status}).` },
      { status: 502, headers },
    );
  return Response.json({ ok: true }, { headers });
});
