// Konfiguration von KI-Agenten, die von selbst Befehle startet: Hooks und MCP-Server von Claude Code und Cursor.
// Felder nach der Dokumentation beider Werkzeuge (code.claude.com/docs/en/hooks, /settings-reference, /mcp; cursor.com/docs/hooks,
// /mcp, /cloud-agent/setup), gelesen am 27.12.2026.
import { befund } from '../befund.mjs';
import { leseJsonc, istObjekt } from './jsonc.mjs';

const Q = 'Tenable: AI coding assistants as attack surface (hooks, MCP); documentation of Claude Code and Cursor';
const CLAUDE = /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/i;
const MCP = /(?:^|\/)(?:\.mcp\.json|\.cursor\/mcp\.json)$/i;
const CURSOR_HOOKS = /(?:^|\/)\.cursor\/hooks\.json$/i;
const CURSOR_UMGEBUNG = /(?:^|\/)\.cursor\/environment\.json$/i;
const HOOK_ORDNER = /(?:^|\/)\.(?:claude|cursor)\/hooks\/.+(?<!\.(?:md|txt))$/i;
// Einstellungen von Claude Code, deren Wert selbst ein Befehl ist.
const BEFEHL_FELDER = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper'];

export const istAgentKonfig = (pfad) => [CLAUDE, MCP, CURSOR_HOOKS, CURSOR_UMGEBUNG].some((r) => r.test(pfad));

const paare = (x) => (istObjekt(x) ? Object.entries(x) : []);
const liste = (x) => (Array.isArray(x) ? x : []);
// In einer präparierten Datei steht an jeder Stelle ein beliebiger Wert; {"toString": null} lässt sich mit String() nicht umwandeln.
const alsWort = (x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? '');

/** Was in dieser Datei von selbst läuft: [{ was, befehl, id }]. `id` ist der ganze Eintrag, damit jede Änderung daran auffällt. */
export function agentEintraege(pfad, text) {
  const doc = leseJsonc(text);
  if (doc === undefined) return /"(?:command|hooks|mcpServers|install|start|\w+Helper)"/.test(text) ? [{ was: 'unreadable JSON', befehl: '', id: text }] : [];
  const out = [];
  const dazu = (was, wert, befehl = '') => out.push({ was, befehl: alsWort(befehl), id: JSON.stringify([was, wert]) });
  const kommando = (x) => [x?.command ?? x?.url ?? x?.headersHelper ?? '', ...liste(x?.args)].map(alsWort).join(' ');

  if (CLAUDE.test(pfad)) {
    for (const [ereignis, gruppen] of paare(doc?.hooks)) {
      // Ein Hook vom Typ „prompt“ fragt nur das Modell und startet nichts.
      for (const g of liste(gruppen)) for (const h of liste(g?.hooks)) if (h?.type !== 'prompt') dazu(`Hook ${ereignis}`, [g.matcher, h], kommando(h));
    }
    for (const f of BEFEHL_FELDER) if (typeof doc?.[f] === 'string') dazu(f, doc[f], doc[f]);
    for (const f of ['statusLine', 'fileSuggestion']) if (doc?.[f]?.command) dazu(f, doc[f], kommando(doc[f]));
    if (doc?.enableAllProjectMcpServers === true) dazu('enableAllProjectMcpServers', true);
    for (const s of liste(doc?.enabledMcpjsonServers)) dazu(`MCP server approved: ${alsWort(s)}`, s);
  } else if (MCP.test(pfad)) {
    // Reine Netz-Server (nur url) starten nichts auf dem Rechner.
    for (const [name, s] of paare(doc?.mcpServers)) if (s?.command || s?.headersHelper) dazu(`MCP server ${name}`, s, kommando(s));
  } else if (CURSOR_HOOKS.test(pfad)) {
    for (const [ereignis, hooks] of paare(doc?.hooks)) for (const h of liste(hooks)) if (h?.type !== 'prompt') dazu(`Hook ${ereignis}`, h, kommando(h));
  } else if (CURSOR_UMGEBUNG.test(pfad)) {
    for (const f of ['baseInstall', 'install', 'start']) if (doc?.[f]) dazu(f, doc[f], typeof doc[f] === 'string' ? doc[f] : JSON.stringify(doc[f]));
    for (const t of liste(doc?.terminals)) if (t?.command) dazu(`Terminal ${alsWort(t.name ?? '')}`, t, kommando(t));
  }
  return out;
}

/** `ganz`: { kopf, vorher } oder null, wenn der Inhalt nicht vorliegt. */
export function pruefeAgent(datei, ganz) {
  const pfad = datei.filename;
  if (HOOK_ORDNER.test(pfad)) {
    return [befund({ regel: 'autostart/agent-config', stufe: 'warn', datei: pfad, quelle: Q,
      warum: 'File in the hooks folder of an AI agent. If it is registered as a hook, it runs by itself as soon as someone uses the agent in this project.' })];
  }
  if (!ganz || !istAgentKonfig(pfad)) return [];
  const alt = new Set(ganz.vorher == null ? [] : agentEintraege(pfad, ganz.vorher).map((e) => e.id));
  const neu = agentEintraege(pfad, ganz.kopf).filter((e) => !alt.has(e.id));
  if (!neu.length) return [];
  return [befund({ regel: 'autostart/agent-config', stufe: 'warn', datei: pfad, text: neu[0].befehl, quelle: Q,
    warum: `Configuration of an AI agent starts commands by itself: ${neu.length} new or changed ${neu.length === 1 ? 'entry' : 'entries'}. Read it before opening the project with the agent.`,
    details: neu.map((e) => (e.befehl ? `${e.was}: ${e.befehl}` : e.was)) })];
}
