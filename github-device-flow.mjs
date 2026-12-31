// Starts GitHub's OAuth device flow using the public "GitHub CLI" OAuth app.
// The user opens https://github.com/login/device and enters the one-time code.
// On success the token is saved to the workspace (outside the public site) for the deploy step.
//
// Run from the project root:
//   node scripts/github-device-flow.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(projectRoot, '..');
const tokenPath = path.join(workspaceRoot, '.github_token.txt');

const clientId = '178c6fc778ccc68e1d6a';
const clientSecret = '34ddeff2b558a23d38fba8a6de74f086ede1cc0b';
const scopes = 'repo read:org gist';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function postForm(url, params) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'scnu-xg-pwa-publish'
    },
    body: new URLSearchParams(params).toString()
  });
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new Error(`Unexpected GitHub response: ${text.slice(0, 300)}`); }
}

async function main() {
  const code = await postForm('https://github.com/login/device/code', {
    client_id: clientId,
    scope: scopes
  });
  if (!code.user_code || !code.device_code) {
    throw new Error(`Could not start device flow: ${JSON.stringify(code)}`);
  }

  console.log('GITHUB_DEVICE_CODE=' + code.user_code);
  console.log('GITHUB_DEVICE_URL=' + (code.verification_uri || 'https://github.com/login/device'));
  console.log('GITHUB_DEVICE_EXPIRES=' + code.expires_in);
  console.log('Waiting for authorization...');

  let interval = Math.max(5, Number(code.interval || 5));
  while (true) {
    await sleep(interval * 1000);
    const token = await postForm('https://github.com/login/oauth/access_token', {
      client_id: clientId,
      client_secret: clientSecret,
      device_code: code.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    });
    if (token.access_token) {
      fs.writeFileSync(tokenPath, token.access_token, { encoding: 'utf8', mode: 0o600 });
      console.log('TOKEN_READY');
      console.log('Token saved outside the site folder for deployment.');
      return;
    }
    if (token.error === 'authorization_pending') continue;
    if (token.error === 'slow_down') { interval += 5; continue; }
    if (token.error === 'expired_token') throw new Error('The one-time code expired. Run the script again.');
    if (token.error === 'access_denied') throw new Error('Authorization was denied.');
    throw new Error(`GitHub OAuth error: ${JSON.stringify(token)}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
