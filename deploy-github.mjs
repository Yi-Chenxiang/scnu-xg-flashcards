// Deploy the built site to a public GitHub repository and enable GitHub Pages.
// Usage:
//   $env:GITHUB_TOKEN="ghp_..." ; $env:GITHUB_REPO="scnu-xg-flashcards" ; node scripts/deploy-github.mjs
//
// The token must be allowed to create repositories, write contents, and manage Pages.
// The script replaces the branch contents with this project's deploy files.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const token = process.env.GITHUB_TOKEN;
const repoName = process.env.GITHUB_REPO || 'scnu-xg-flashcards';

if (!token) {
  console.error('Missing GITHUB_TOKEN.');
  process.exit(1);
}

const api = 'https://api.github.com';

async function request(url, options = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'scnu-xg-pwa-deploy',
    ...(options.headers || {})
  };
  const response = await fetch(api + url, { ...options, headers });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const error = new Error(`${response.status} ${response.statusText}: ${JSON.stringify(body)}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

function collectFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (['scripts', 'tools', '.git', 'node_modules'].includes(entry.name)) continue;
      collectFiles(full, base, out);
    } else {
      out.push({ full, rel });
    }
  }
  return out;
}

async function main() {
  const me = await request('/user');
  const owner = me.login;
  console.log(`GitHub user: ${owner}`);
  let repo = null;
  try {
    repo = await request(`/repos/${owner}/${repoName}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    repo = await request('/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: repoName,
        private: false,
        description: '华南师范大学（汕尾校区）2026秋习概冲刺台：4套真题、提纲翻卡、100分模考',
        auto_init: false
      })
    });
    console.log(`Created repository: ${owner}/${repoName}`);
  }
  if (repo.size > 0 && !process.env.REPLACE_EXISTING) {
    throw new Error(
      `Repository ${owner}/${repoName} already exists and is not empty. ` +
      'Set REPLACE_EXISTING=1 to replace it, or choose a new GITHUB_REPO name.'
    );
  }

  const files = collectFiles(root).filter((file) => !file.rel.startsWith('.git/'));
  console.log(`Uploading ${files.length} files...`);

  const blobs = [];
  for (const file of files) {
    const data = fs.readFileSync(file.full);
    const blob = await request(`/repos/${owner}/${repoName}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: data.toString('base64'), encoding: 'base64' })
    });
    blobs.push({ path: file.rel, mode: '100644', type: 'blob', sha: blob.sha });
  }

  let parentSha = null;
  try {
    const ref = await request(`/repos/${owner}/${repoName}/git/ref/heads/main`);
    parentSha = ref.object.sha;
  } catch (error) {
    if (error.status !== 404) throw error;
  }

  const tree = await request(`/repos/${owner}/${repoName}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ tree: blobs })
  });
  const commit = await request(`/repos/${owner}/${repoName}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({
      message: 'Build SCNU Shanwei xigai flashcards PWA',
      tree: tree.sha,
      parents: parentSha ? [parentSha] : []
    })
  });

  if (parentSha) {
    await request(`/repos/${owner}/${repoName}/git/refs/heads/main`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: true })
    });
  } else {
    await request(`/repos/${owner}/${repoName}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'refs/heads/main', sha: commit.sha })
    });
  }

  await request(`/repos/${owner}/${repoName}`, {
    method: 'PATCH',
    body: JSON.stringify({ default_branch: 'main' })
  }).catch(() => {});

  try {
    await request(`/repos/${owner}/${repoName}/pages`);
  } catch (error) {
    if (error.status !== 404) throw error;
    await request(`/repos/${owner}/${repoName}/pages`, {
      method: 'POST',
      body: JSON.stringify({
        source: { branch: 'main', path: '/' },
        build_type: 'legacy'
      })
    });
  }

  console.log(`Repository: https://github.com/${owner}/${repoName}`);
  console.log(`Pages:      https://${owner}.github.io/${repoName}/`);
  console.log('GitHub Pages usually becomes available within 1–3 minutes.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
