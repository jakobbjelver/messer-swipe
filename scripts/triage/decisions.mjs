#!/usr/bin/env node
/**
 * The triage decision ledger.
 *
 *   node scripts/triage/decisions.mjs list [--open] [--json]
 *   node scripts/triage/decisions.mjs show D1
 *   node scripts/triage/decisions.mjs add D6 --title "..." [--issue 105] [--kind issue|work|call] [--domain users|internal] [--recommendation "..."]
 *   node scripts/triage/decisions.mjs set D1 done --note "applied in <sha>"
 *
 * The ledger is the carry-over source. The brief is a view of it, not the other
 * way round: an id that is open here must appear in the next brief even if the
 * previous output was truncated. ids are never reused; done/dropped stay as
 * history. The file is local state, not a repo artifact.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const FILE = process.env.TRIAGE_DECISIONS
  || join(homedir(), "Artifacts", "messer-swipe", "triage", "decisions.json");
const STATUSES = new Set(["open", "approved", "done", "dropped", "hold"]);
const KINDS = new Set(["issue", "work", "call"]);
const DOMAINS = new Set(["users", "internal"]);

function load() {
  try {
    const doc = JSON.parse(readFileSync(FILE, "utf8"));
    return { updatedAt: doc.updatedAt ?? null, decisions: doc.decisions ?? {} };
  } catch (error) {
    if (error.code !== "ENOENT") {
      process.stderr.write(`warning: cannot read ${FILE} (${error.message}); starting empty\n`);
    }
    return { updatedAt: null, decisions: {} };
  }
}

function save(doc) {
  mkdirSync(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  renameSync(tmp, FILE);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function sortIds(ids) {
  return ids.sort((a, b) => {
    const pa = /^D(\d+)([a-z]?)$/.exec(a);
    const pb = /^D(\d+)([a-z]?)$/.exec(b);
    if (!pa || !pb) return a.localeCompare(b);
    return Number(pa[1]) - Number(pb[1]) || (pa[2] ?? "").localeCompare(pb[2] ?? "");
  });
}

function usage() {
  process.stderr.write(`usage:
  decisions.mjs list [--open] [--json]
  decisions.mjs show <id>
  decisions.mjs add <id> --title <text> [--issue <n>] [--kind issue|work|call] [--domain users|internal] [--recommendation <text>]
  decisions.mjs set <id> <${[...STATUSES].join("|")}> [--note <text>] [--recommendation <text>]
`);
  process.exit(2);
}

function flag(args, name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function has(args, name) {
  return args.includes(`--${name}`);
}

const [command, ...args] = process.argv.slice(2);
const doc = load();

if (command === "list") {
  const openOnly = has(args, "open");
  const ids = sortIds(Object.keys(doc.decisions));
  const rows = ids
    .map((id) => doc.decisions[id])
    .filter((item) => !openOnly || ["open", "approved", "hold"].includes(item.status));
  if (has(args, "json")) {
    process.stdout.write(`${JSON.stringify({ updatedAt: doc.updatedAt, decisions: rows }, null, 2)}\n`);
  } else {
    for (const item of rows) {
      const target = item.issue ? ` #${item.issue}` : "";
      const note = item.note ? ` · ${item.note}` : "";
      process.stdout.write(`${item.id} [${item.status}] ${item.domain}${target} — ${item.title}${note}\n`);
    }
  }
} else if (command === "show") {
  const id = args[0];
  if (!id || !doc.decisions[id]) usage();
  process.stdout.write(`${JSON.stringify(doc.decisions[id], null, 2)}\n`);
} else if (command === "add") {
  const id = args[0];
  const title = flag(args, "title");
  if (!id || !title || !/^D\d+[a-z]?$/.test(id) || doc.decisions[id]) usage();
  const kind = flag(args, "kind") ?? "issue";
  const domain = flag(args, "domain") ?? "users";
  if (!KINDS.has(kind) || !DOMAINS.has(domain)) usage();
  const issueRaw = flag(args, "issue");
  const issue = issueRaw ? Number(issueRaw) : null;
  if (issue !== null && (!Number.isInteger(issue) || issue <= 0)) usage();
  doc.decisions[id] = {
    id,
    title,
    issue,
    kind,
    domain,
    status: "open",
    openedAt: today(),
    updatedAt: today(),
    recommendation: flag(args, "recommendation") ?? "",
    note: "",
  };
  doc.updatedAt = new Date().toISOString();
  save(doc);
  process.stdout.write(`added ${id}\n`);
} else if (command === "set") {
  const [id, status] = args;
  if (!id || !doc.decisions[id] || !STATUSES.has(status)) usage();
  const note = flag(args, "note");
  if (["done", "dropped"].includes(status) && !note) {
    process.stderr.write(`refused: set ${id} ${status} needs --note with the proof or the reason\n`);
    process.exit(1);
  }
  const item = doc.decisions[id];
  item.status = status;
  item.updatedAt = today();
  if (note !== undefined) item.note = note;
  const recommendation = flag(args, "recommendation");
  if (recommendation !== undefined) item.recommendation = recommendation;
  doc.updatedAt = new Date().toISOString();
  save(doc);
  process.stdout.write(`${id} -> ${status}\n`);
} else {
  usage();
}
