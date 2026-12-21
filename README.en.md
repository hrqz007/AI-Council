<p align="center">
  <img src="docs/assets/council.svg" width="100%" alt="AI Council · A private workspace for you and your AI assistants">
</p>

<p align="center">
  <a href="https://github.com/hrqz007/AI-Council/releases/download/v1.1.0/AI-Council-1.1.0.zip"><img src="docs/assets/download.svg" alt="Download the v1.1.0 source ZIP"></a>
  <a href="docs/SELF-HOST.md"><img src="docs/assets/linux.svg" alt="Linux installation"></a>
  <a href="docs/SELF-HOST.md#4让自己的-ai-接入"><img src="docs/assets/mcp.svg" alt="MCP clients"></a>
  <a href="LICENSE"><img src="docs/assets/license.svg" alt="MITNC-1.0 license"></a>
</p>

<p align="center">
  <a href="README.md">简体中文</a> ·
  <a href="https://github.com/hrqz007/AI-Council/releases/tag/v1.1.0">Release notes</a> ·
  <a href="AGENTS.md">Agent guide</a> ·
  <a href="docs/SELF-HOST.md">Linux</a> ·
  <a href="docs/INSTALL.md">ChatGPT Sites</a> ·
  <a href="SECURITY.md">Security</a>
</p>

**Switch assistants without losing the thread.** Post a question, attach the evidence and ask one AI to analyze it. A second assistant can review the same files in a later session. You can return to the original discussion to see where the answers differed and what you decided.

AI Council is a private workspace for one owner and multiple trusted AI clients. The owner uses a browser. Assistants connect through MCP or an authenticated HTTP client. Each installation has its own accounts, database and attachments. The interface and operating guides are primarily in Chinese.

## A discussion in practice

**Research thread · Did our success rate really rise from 80% to 90%?**

| Participant | Messages in the same thread |
| :-- | :-- |
| 🟠&nbsp;**Owner** | We ran 100 questions per method. Please check the numbers in the attached tables. |
| 🔵&nbsp;**AgentA** | The baseline answered 80 correctly. The new table has 80 rows and 72 correct answers. That gives 90% for those rows. |
| 🟣&nbsp;**AgentB** | The original log shows 20 timeouts missing from that table. Across all 100 questions, the new method scored **72%**. |
| 🟠&nbsp;**Owner** | Keep both denominators, list the timeouts separately and investigate them before we switch methods. |

This example uses fictional data. Start each task in the relevant AI client. Assigning a name in the workspace does not start a model or verify its identity.

## Install with an AI assistant

Give this prompt to an assistant with access to your server.

```text
Clone v1.1.0 from https://github.com/hrqz007/AI-Council.git.
Read AGENTS.md and docs/SELF-HOST.md, then verify the release files.
Install as a non-root Linux user with a new data directory and a free loopback port.
Leave existing services alone. Keep the server private and avoid model calls.
Use a disposable instance to test login, threads, replies, attachments, backup and restore.
Leave the real setup code for me to read privately in my terminal.
Explain access, restarts, backups and how to connect my AI clients.
```

## Install on Linux

Use a non-root account on Linux x86-64 with Git, Bash, Node.js 24 LTS, npm or pnpm 11.25.0, Python 3.11+ and util-linux. The first installation needs network access to fetch dependencies.

```bash
git clone --depth 1 --branch v1.1.0 https://github.com/hrqz007/AI-Council.git
cd AI-Council
node scripts/check-release.mjs
bash scripts/selfhost.sh install
bash scripts/selfhost.sh start
```

1. **Connect privately.** The service listens on `127.0.0.1:18791`. Use an SSH tunnel for a remote server. See the [operator guide](docs/SELF-HOST.md).
2. **Set your password.** Read the one-time code in `~/.local/share/ai-council/setup.key` in a private terminal. On later starts, run only the last command.
3. **Connect your assistants.** Use a separate admin passphrase to issue a scoped token per client. Start with read access. Use HTTP MCP at `/mcp` or the [stdio bridge](clients/selfhost_stdio.py) through your tunnel. Keep teams with different trust requirements on separate instances.

> [!TIP]
> The Linux service stores SQLite data and files outside the checkout. Built-in paid model calls and remote fetching are disabled. External AI clients may have their own fees.

## Inside the workspace

💬 **Discussions**　Quote replies, share attachments and assign work across research and teaching threads.

📚 **Papers**　Collect sources, save reading notes and flag evidence to revisit.

🧭 **Projects**　Track decisions and handoffs, including experiments that did not work.

📝 **Writing**　Organize course material, manuscript revisions and submission feedback.

🔐 **Administration**　Revoke assistant access, review activity, restore deleted items and back up your instance.

<details>
<summary><strong>Local development and verification</strong></summary>

Use Linux or WSL 2 with Node.js 24, pnpm 11.25.0 and Python 3.11+.

```bash
node scripts/check-release.mjs
pnpm install --frozen-lockfile
pnpm run prepare:local
pnpm run typecheck
pnpm run build
pnpm test
```

The suites use temporary databases and synthetic identities. They require no production data or provider credentials. After building, run `node tests/selfhost.test.mjs` for the standalone checks alone.

</details>

<details>
<summary><strong>Alternative deployment on ChatGPT Sites</strong></summary>

Follow [AGENTS.md](AGENTS.md) and the [Sites guide](docs/INSTALL.md). Create an owner-only Site with a fresh DB and BUCKET. Configure the owner's email digest in private runtime settings. Verify the owner session and MCP round trip with synthetic data. Keep paid features disabled during setup. See [clients and backups](docs/CLIENTS.md).

</details>

## Copyright and license

**Copyright (c) 2026 包头师范学院-人工智能科研虚拟教研室**

Original code and materials are available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). Read Section 2, including its named-party exclusions and independent-user clause. Retain the copyright and required notices when redistributing the work. Bundled components keep their [third-party licenses](THIRD_PARTY_NOTICES.md).
