# Shared Brain

Shared Brain is a Markdown vault and context compiler for teams that build with coding agents. Give each agent a role, link that role to the team’s decisions, and build a prompt with the memory needed for its current task. The desktop workspace includes a Markdown editor, file search, backlinks, and a graph.

## Run it

Node.js 22.12+ on a supported Electron desktop platform.

```sh
npm ci
npm run dev
```

1. Select **Open demo vault**.
2. Open **Context studio** from the layers icon in the left ribbon.
3. Choose **Reviewer**, select **Try an invitation review**, and compile the context.
4. Inspect the citations, then copy the packet into your coding agent. Once the agent has the packet, mark it as present in the current conversation and compile a follow-up to see which passages are reused. Use **Start fresh** after switching conversations or after your agent compacts its history.

For your own project, open a vault folder and add roles from Context studio. Use the regular editor for Markdown notes and decisions. The studio can create a handoff between two roles. The vault graph shows role inheritance, tagged memories, and handoff participants alongside ordinary note links. You can version the vault with Git alongside your code or in a dedicated team repository. Workspaces and model data stay local. Collaboration in this version uses your existing Git workflow.

## Vault format

The editor can open Markdown throughout the vault. Put context-managed Markdown directly in `roles/`, `notes/`, or `sources/`, with unique lowercase kebab-case filenames. The compiler accepts YAML frontmatter and resolves simple links such as `[[invite-contract]]` and `[[notes/invite-contract#Expiry and retry]]`. File IDs are the filename without `.md`.

| Field | Purpose |
| --- | --- |
| `kind` | `role` in `roles/`, `source` in `sources/`, or `note`, `decision`, and `handoff` in `notes/`. Unmarked files in `notes/` default to `note`. |
| `title` | Display title. Falls back to the first H1 or the file ID. |
| `inherits` | Ordered parent role IDs for a role. Nested roles can reuse shared team instructions. |
| `roles` | Role IDs that raise a note’s ranking when relevant. |
| `from`, `to` | Distinct sender and recipient role IDs for a handoff. Only the recipient gets it in compiled context. |
| `status` | `active` (default), `draft`, or `superseded`. |
| `expires` | Last active date in `YYYY-MM-DD` (UTC). |
| `supersedes` | IDs of older notes that this note replaces, including earlier notes in their replacement chain. |
| `compress` | Set to `true` on a regular note to allow optional lossy prose compression. |

Use short headings for individual decisions or procedures. Keep original tickets and other evidence in `sources/` and link to them from a synthesis note. A role controls how the compiler selects context. Everyone with filesystem access to the vault can read its files.

## Use it from an agent

The CLI and desktop use the same compiler. For example, in an agent’s `AGENTS.md` you can tell it to run this command with its assigned role and the current task before working:

```sh
npm run --silent brain -- context \
  --vault ./examples/vault --role reviewer \
  --prompt 'Review invitation expiry and retry behavior.' --budget 6000
```

Use `--prompt -` to read a multiline prompt from standard input. Add `--json` for the packet, retrieval reasons, measurements, and conversation manifest. Use `--save-manifest turn-1.json` when creating a packet and `--previous turn-1.json` on the next turn after delivering it, in the same vault, role, and retained conversation. Save each subsequent manifest under a fresh filename. If the agent lost earlier messages, omit `--previous` and send a fresh packet.

```sh
npm run --silent brain -- lint --vault ./examples/vault
```

Lint reports unresolved links, absent roles, expired notes, duplicate IDs, and cycles. On each compile, active role profiles go first, followed by the task’s strongest lexical matches, role-linked passages, and relevant neighbors. Outdated passages are excluded. If previously sent memories change or become unavailable, the packet asks the agent to disregard them.

## Compression

1. **Select context.** The compiler ranks Markdown sections and enforces a UTF-8 byte budget for the whole packet. It shows the reasons each passage was selected.
2. **Reuse exact context.** A standalone prose paragraph pasted after the request can become a source reference when the same text is being sent or is already in the conversation. Earlier passages are skipped only when the supplied manifest matches the current vault, role, and revision. When the conversation already has all relevant passages, the packet contains only the current prompt.
3. **Compress optional prose.** LLMLingua-2 runs locally when selected. It compresses eligible excerpts from regular notes explicitly marked `compress: true`. Role instructions, decisions, handoffs, sources, and structured excerpts are kept verbatim. The preview labels model-compressed text and links to the original.

LLMLingua-2 requires a separate Python 3.11 environment and a model download on the first use. The core vault and exact reuse work without Python.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements-lingua.txt
SHARED_BRAIN_PYTHON="$PWD/.venv/bin/python" npm run dev
```

On Windows set `SHARED_BRAIN_PYTHON` to the absolute path of `.venv\Scripts\python.exe` before launching. For the CLI, pass `--rate 0.5`, `0.65`, or `0.8` under the same environment. The displayed target is a model retention setting. Byte counts are exact; model token counts and billing depend on the destination provider, tokenizer, and conversation caching. Exact reuse reduces the newly sent message, while old turns can still count toward context and billing.

### Demo measurement

Using the demo Reviewer task and the `o200k_base` tokenizer, the first packet measured 483 tokens. With LLMLingua-2 enabled at a 50% prose retention target, it measured 453 tokens. Repeating the task after confirming the first packet was in the same conversation sent 9 new tokens. These measurements cover the emitted text for one demo task. They do not measure answer quality or a provider’s billed usage.

## Development

```sh
npm test
npm run test:brain
npm run build
```

The vault workspace is based on [Obsidia by Niladri Chatterjee](https://github.com/niladri-1/Obsidian-Clone/tree/e9db7711e9732a6ea7d2fba9250620aa4de9b0c7), retained under its [MIT license](LICENSE). The layered Markdown approach is inspired by [Andrej Karpathy’s LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f). Optional model compression uses [Microsoft LLMLingua-2](https://github.com/microsoft/LLMLingua/blob/main/DOCUMENT.md).
