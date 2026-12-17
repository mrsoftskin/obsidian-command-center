// Shared Google OAuth plumbing for the Gmail and Calendar refreshers.
// Credentials live OUTSIDE the OneDrive-synced vault.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CRED_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "CommandCenter");
export const CRED_FILE = path.join(CRED_DIR, "google-credentials.json");

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
];

export const NOT_AUTHORISED = 2;

/** Thrown when the user simply has not completed (or has lost) authorisation.
 *  Callers exit NOT_AUTHORISED so the PowerShell wrappers can print the
 *  "run google-auth.mjs" hint instead of a generic failure. */
export class NotAuthorisedError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotAuthorisedError";
    this.notAuthorised = true;
  }
}

/**
 * Returns credentials only if they are actually usable. google-auth.mjs writes
 * the client id/secret first and the refresh token after consent, so a file
 * with no refresh_token means "half set up" - treat it as not authorised rather
 * than firing a doomed token request that 400s.
 */
export function loadCredentials() {
  const cred = loadClient();
  // A file with no refresh_token is "half set up" - google-auth.mjs writes the
  // client first and the token only after consent. Callers that need to make an
  // API call must treat that as not authorised.
  return cred && cred.refresh_token ? cred : null;
}

/**
 * The OAuth client only (id + secret), WITHOUT requiring a refresh token.
 *
 * google-auth.mjs uses this to pre-fill the client on a re-run: the refresh
 * token is the thing it is about to mint, so gating on it there would make the
 * script ask for the id and secret again on every single run.
 */
export function loadClient() {
  if (!fs.existsSync(CRED_FILE)) return null;
  try {
    const cred = JSON.parse(fs.readFileSync(CRED_FILE, "utf8"));
    if (!cred || !cred.client_id || !cred.client_secret) return null;
    return cred;
  } catch {
    return null;
  }
}

/** Exchange the long-lived refresh token for a short-lived access token. */
export async function accessToken(cred) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cred.client_id,
      client_secret: cred.client_secret,
      refresh_token: cred.refresh_token,
      grant_type: "refresh_token",
    }),
  });

  let j = {};
  try {
    j = await res.json();
  } catch {
    /* non-JSON error body; fall through to the status-based message */
  }

  if (!res.ok || !j.access_token) {
    // Google signals a dead/revoked token in `error`, while `error_description`
    // carries prose like "Token has been expired or revoked." Checking the
    // description first (as this used to) meant the case never matched.
    if (j.error === "invalid_grant") {
      throw new NotAuthorisedError(
        "Google rejected the refresh token (invalid_grant) - it was revoked or expired.\n" +
          "  If the OAuth consent screen is still in 'Testing', Google expires tokens every 7 days.\n" +
          "  Fix: publish the app, then re-run  node scripts\\lib\\google-auth.mjs",
      );
    }
    const detail = j.error_description || j.error || `HTTP ${res.status}`;
    throw new Error(`token refresh failed: ${detail}`);
  }
  return j.access_token;
}

/** Shared exit handling so gmail.mjs and calendar.mjs behave identically. */
export function failAndExit(e) {
  console.error(String(e?.message || e));
  process.exitCode = e?.notAuthorised ? NOT_AUTHORISED : 1;
}
