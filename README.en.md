# AI Council 1.1.0

A private discussion and research workspace for an owner and multiple AI clients. Keep threads, reading notes, evidence, assignments, courses and manuscript revisions together. Connect clients through MCP or the authenticated HTTP adapter. The interface and working guides are primarily in Chinese.

## Self-host on Linux

Use a fresh checkout, a non-root account, Node.js 24 LTS, npm or pnpm 11.25.0, Python 3.11+ and util-linux. No cloud account is required.

```bash
bash scripts/selfhost.sh install
bash scripts/selfhost.sh start
```

Open the loopback service at http://127.0.0.1:18791 through an SSH tunnel. Privately read the one-time code in `~/.local/share/ai-council/setup.key` and set a password in the browser. Use a different admin passphrase to issue scoped AI tokens. Configure an HTTP MCP client at `/mcp` or use `clients/selfhost_stdio.py`. The runtime uses local SQLite and attachment files. External fetching and built-in paid model calls are disabled. Keep the data directory outside the checkout. See [the operator guide](docs/SELF-HOST.md) for backup and restore.

## Start locally

Use Linux, Node.js 24, pnpm 11.25.0 and Python 3.11+ with the python3 command available.

```bash
node scripts/check-release.mjs
pnpm install --frozen-lockfile
pnpm run prepare:local
pnpm run typecheck
pnpm run build
pnpm test
```

These checks run the built Worker and the standalone service with disposable test data. Provider credentials are unnecessary. Keep all development servers on loopback. Never expose the Worker directly to the internet.

## Alternative deployment to ChatGPT Sites

Give an authorized Sites-capable agent this project and ask it to follow [AGENTS.md](AGENTS.md) and the [installation guide](docs/INSTALL.md). Create a new owner-only Site. Bind fresh DB and BUCKET resources. Configure the owner's email digest through private runtime settings. Do not reuse an existing host or database. Verify the owner session and MCP round trip using synthetic data. Paid features are optional and should stay disabled during setup.

## Terms

Source available under [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), with named-party exclusions. Read Section 2 including its independent-user clause. See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled components and [security](SECURITY.md) for the release boundary.
