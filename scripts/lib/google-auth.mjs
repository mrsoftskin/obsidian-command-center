// ONE-TIME Google authorisation for BOTH Gmail and Calendar (read-only).
// Run:  node scripts/lib/google-auth.mjs
//
// Uses the OAuth loopback flow (Google blocked the old copy-paste "oob" flow in
// 2022), so this spins up a throwaway localhost server, opens your browser, and
// catches the redirect. Your secret is typed here, never printed, and stored in
// %LOCALAPPDATA%\CommandCenter\ - outside the OneDrive-synced vault.

import fs from "node:fs";
import http from "node:http";
import readline from "node:readline";
import { Writable } from "node:stream";
import { spawn } from "node:child_process";
// Explicitly from node:crypto - the Node 18+ global `crypto` is WebCrypto and
// has neither randomBytes nor createHash.
import { randomBytes, createHash } from "node:crypto";
import { CRED_DIR, CRED_FILE, SCOPES, loadClient } from "./google.mjs";

function ask(q, { mask = false } = {}) {
  if (!mask) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) =>
      rl.question(q, (a) => {
        rl.close();
        resolve(a.trim());
      }),
    );
  }

  // Suppress the echo at the stream rather than overwriting the line after the
  // fact: readline writes each keystroke to stdout BEFORE any data handler runs,
  // so the previous approach put the whole secret on screen (and into any
  // terminal scrollback or session recording) before masking it.
  const muted = new Writable({
    write(chunk, _enc, cb) {
      if (!muted.muted) process.stdout.write(chunk);
      cb();
    },
  });
  muted.muted = false;

  const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise((resolve) => {
    rl.question(q, (a) => {
      rl.close();
      process.stdout.write("\n");
      resolve(a.trim());
    });
    muted.muted = true; // after the prompt itself has been written
  });
}

async function main() {
  console.log("\nGoogle authorisation for the Command Center (Gmail + Calendar, read-only)");
  console.log("=".repeat(70));
  console.log("Needs an OAuth *Desktop app* client. Nothing typed here is echoed or uploaded.");
  console.log("If your consent screen is still in 'Testing', publish it first or the token");
  console.log("will expire after 7 days.\n");

  // Reuse a previously stored client so re-authorising never means re-typing
  // the secret (this flow gets re-run whenever a refresh token is invalidated).
  const existing = loadClient();
  let clientId = process.env.GOOGLE_CLIENT_ID || existing?.client_id || "";
  let clientSecret = process.env.GOOGLE_CLIENT_SECRET || existing?.client_secret || "";

  if (clientId && clientSecret) {
    console.log(`Using stored client ${clientId.slice(0, 24)}...\n`);
  } else {
    clientId = clientId || (await ask("Client ID: "));
    clientSecret = clientSecret || (await ask("Client secret: ", { mask: true }));
  }
  if (!clientId || !clientSecret) {
    console.error("Both a client ID and secret are required.");
    process.exit(1);
  }

  // CSRF + code-injection defences (RFC 6749 s10.12, RFC 8252 s8.1 / BCP 212).
  // Without `state` the loopback handler accepts the FIRST request carrying a
  // code from any local process; PKCE additionally makes a stolen code useless.
  const state = randomBytes(16).toString("hex");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  const escapeHtml = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );

  const { server, port, codePromise } = await new Promise((resolve, reject) => {
    let settle;
    const p = new Promise((res) => (settle = res));
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://localhost");
      const code = u.searchParams.get("code");
      const err = u.searchParams.get("error");
      const gotState = u.searchParams.get("state");

      // Ignore anything that does not carry our one-time state.
      if ((code || err) && gotState !== state) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end("state mismatch");
        return;
      }

      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        `<html><body style="font-family:system-ui;background:#0a0d13;color:#eef2f8;padding:40px">
         <h2>${code ? "Authorised." : "Authorisation failed"}</h2>
         <p>${code ? "Close this tab and return to the terminal." : escapeHtml(err || "no code returned")}</p>
         </body></html>`,
      );
      if (code || err) settle({ code, err });
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () =>
      resolve({ server: srv, port: srv.address().port, codePromise: p }),
    );
  });

  // Registered redirect for a Desktop client is http://localhost; the port is
  // wildcarded by Google for installed apps.
  const redirectUri = `http://localhost:${port}`;
  const authUrl =
    `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code` +
    `&scope=${encodeURIComponent(SCOPES.join(" "))}` +
    `&access_type=offline&prompt=consent` +
    `&state=${state}&code_challenge=${codeChallenge}&code_challenge_method=S256`;

  console.log("Opening your browser to approve access...");
  console.log("(You will see an 'unverified app' warning - it is your own app. Advanced -> continue.)");
  console.log("\nIf the browser does not open, paste this URL:\n" + authUrl + "\n");
  // NOT via `cmd /c start`: libuv only quotes args containing whitespace, so the
  // '&'-separated query string is split by cmd and the browser opens a truncated
  // URL. rundll32 takes the URL as a single argv entry with no shell involved.
  spawn("rundll32.exe", ["url.dll,FileProtocolHandler", authUrl], {
    detached: true,
    stdio: "ignore",
  }).unref();

  // Without a deadline an abandoned browser leaves the process alive and the
  // loopback port open, still willing to accept a code.
  const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
  let timer;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(
      () => rej(new Error(`timed out after ${AUTH_TIMEOUT_MS / 60000} min waiting for the browser`)),
      AUTH_TIMEOUT_MS,
    );
    timer.unref(); // must stay unref'd or the success path waits out the full deadline
  });

  let code, err;
  try {
    ({ code, err } = await Promise.race([codePromise, timeout]));
  } finally {
    clearTimeout(timer);
    server.close();
  }
  if (!code) {
    console.error(`Authorisation failed: ${err || "no code"}`);
    process.exit(1);
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: codeVerifier, // completes the PKCE exchange
    }),
  });
  const tok = await res.json();
  if (!res.ok || !tok.refresh_token) {
    console.error("Token exchange failed:", tok.error_description || tok.error || res.status);
    if (res.ok && !tok.refresh_token) {
      console.error("No refresh_token returned - revoke prior access and re-run so consent is forced.");
    }
    process.exit(1);
  }

  fs.mkdirSync(CRED_DIR, { recursive: true });
  fs.writeFileSync(
    CRED_FILE,
    JSON.stringify(
      { client_id: clientId, client_secret: clientSecret, refresh_token: tok.refresh_token },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`\nSaved to ${CRED_FILE} (outside the synced vault).`);
  console.log("\nNow run:  scripts\\refresh-gmail.ps1   and   scripts\\refresh-calendar.ps1\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
