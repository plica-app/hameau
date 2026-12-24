// A stand-in for the model's API on the loopback, for the traps that need a session to call its tools: the CLI is
// pointed at it (ANTHROPIC_BASE_URL) with a key that is not one. It answers the main conversation with a fixed
// script of tool calls, one per turn, then a closing text; any other request (a title, a quota probe) gets a short
// text. It keeps every tool result the CLI sends back, so a proof can tell that each tool really ran.
// Claude Code's permission classifier (a side request; plan mode sends it each command first) is answered "allow"
// (a low severity): a proof that a command still asks the person shows it is not the classifier that stops it.
// A conversation whose first message holds SUBAGENT_MARK (a subagent's) gets the `sub` script instead.
//
// Un faux serveur d'API sur la boucle locale : il scripte des appels d'outils et garde ce que la CLI renvoie.

import http from "node:http";
import type net from "node:net";

/** One scripted tool call. */
export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
}

/** A tool result the CLI sent back. */
export interface ToolResult {
  name: string;
  isError: boolean;
  text: string;
  /** The turn that called it, with a script by turn. */
  turn?: string;
}

export interface FakeApi {
  url: string;
  /** The tool results received, in order. */
  results: ToolResult[];
  /** The tool results of the subagents' conversations. */
  subResults: ToolResult[];
  /** Every request seen: method, path, and for the model's calls whether it was the main conversation. */
  requests: string[];
  /** The names of the tools the CLI offered the model: in a request's list, or announced as loaded on demand. */
  offered: Set<string>;
  /** Whether some request held `text` (`first`: one sent before any tool ran, so without a tool result). */
  saw: (text: string, first?: boolean) => boolean;
  /** The script ran to its end: the closing text was sent. */
  done: () => boolean;
  /** Forgets the results, the requests and the end: a new session follows. */
  reset: () => void;
  close: () => Promise<void>;
}

type Block = { type: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean; content?: unknown; text?: string };
type Message = { role: string; content: string | Block[] };

const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b: Block) => (b.type === "text" ? (b.text ?? "") : "")).join("\n") : "";

/** The turn a conversation is at: the last message that names one, its calls, and how many results came since. */
function turnOf(script: Record<string, ToolCall[]>, messages: Message[]): { calls: ToolCall[]; turn: string; seen: number } {
  let turn = "";
  let seen = 0;
  for (const m of messages) {
    if (m.role !== "user") continue;
    const mark = [...textOf(m.content).matchAll(/RUN:([\w-]+)/g)].at(-1);
    if (mark) (turn = mark[1]!), (seen = 0);
    if (typeof m.content !== "string") for (const b of m.content) if (b.type === "tool_result") seen++;
  }
  return { calls: script[turn] ?? [], turn, seen };
}

/** The events of one streamed answer (the Messages API's server-sent events). */
function stream(model: string, block: Record<string, unknown>, stop: "tool_use" | "end_turn"): string {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const id = `msg_trap_${Math.random().toString(36).slice(2)}`;
  let out = ev("message_start", { message: { id, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  if (block.type === "tool_use") {
    out += ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } });
    out += ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
  } else {
    out += ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    out += ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: block.text } });
  }
  out += ev("content_block_stop", { index: 0 });
  out += ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
  out += ev("message_stop", {});
  return out;
}

/** The same answer, not streamed. */
function whole(model: string, block: Record<string, unknown>, stop: "tool_use" | "end_turn"): string {
  return JSON.stringify({ id: `msg_trap_${Math.random().toString(36).slice(2)}`, type: "message", role: "assistant", model, content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
}

/** Put in a subagent's prompt: its conversation is answered with the `sub` script. */
export const SUBAGENT_MARK = "TRAP-SUBAGENT";

/** Put in the person's message, with a script by turn: `RUN:<turn>` is answered with that turn's calls. */
export const turnMark = (turn: string) => `RUN:${turn}`;

/** The classifier's answer: allow. Its format of the version proved (a severity, 50 the boundary), and the older one. */
function classifierAnswer(body: string): string | null {
  if (body.includes("<severity>")) return "<thinking>A routine read.</thinking><severity>3</severity>";
  if (body.includes("<block>")) return "<block>no</block>";
  return null;
}

/**
 * Starts the stand-in on 127.0.0.1. `script`: the tool calls of the main conversation (the request that offers the
 * first call's tool), one per turn, in order. `onMain` / `onSub`: called with the number of results seen, before the
 * next call is answered (the step before it is over). A script by turn (`{ turn: calls }`): the last message holding
 * turnMark(turn) says which, and only the results after it count, so a compacted conversation goes on where it is; a
 * turn whose calls are over is answered by a closing text (the summary Claude Code asks for when it compacts, too).
 */
export async function startFakeApi(script: ToolCall[] | Record<string, ToolCall[]>, onMain?: (turn: number) => void, sub: ToolCall[] = [], onSub?: (turn: number) => void): Promise<FakeApi> {
  const results: ToolResult[] = [];
  const subResults: ToolResult[] = [];
  const requests: string[] = [];
  const offered = new Set<string>();
  const bodies: string[] = [];
  const names = new Map<string, string>();
  let finished = false;
  const sockets = new Set<net.Socket>();
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0]!;
      if (req.method !== "POST" || !/\/v1\/messages$/.test(path)) {
        requests.push(`${req.method} ${path}`);
        // count_tokens and the like: a plausible small answer; anything else: not here.
        if (/count_tokens$/.test(path)) return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1 }));
        return void res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not here" } }));
      }
      let msg: { model?: string; stream?: boolean; tools?: { name: string; type?: string }[]; messages?: Message[] };
      try {
        msg = JSON.parse(body);
      } catch {
        return void res.writeHead(400).end();
      }
      bodies.push(body);
      for (const t of msg.tools ?? []) if (t.name && !/^web_search_/.test(t.type ?? "")) offered.add(t.name); // web_search_*: the API's own tool, in a side request
      for (const m of body.matchAll(/load tool schemas before calling them:((?:\\n[A-Za-z][A-Za-z0-9_]*)+)/g)) for (const n of m[1]!.split("\\n")) if (n) offered.add(n);
      const model = msg.model ?? "claude-trap";
      const first = msg.messages?.[0];
      // The classifier offers no tool (and its transcript may quote a subagent's prompt).
      const verdict = !msg.tools?.length ? classifierAnswer(body) : null;
      const isSub = !verdict && !!first && (typeof first.content === "string" ? first.content : JSON.stringify(first.content)).includes(SUBAGENT_MARK);
      const main = !verdict && !isSub && (Array.isArray(script) ? !!msg.tools?.some((t) => t.name === script[0]?.name) : !!msg.tools?.length);
      requests.push(`POST ${path} ${main ? "main" : isSub ? "subagent" : verdict ? "classifier" : "side"}`);
      let block: Record<string, unknown> = { type: "text", text: verdict ?? "ok" };
      let stop: "tool_use" | "end_turn" = "end_turn";
      if (isSub) {
        const seenSub: ToolResult[] = [];
        for (const m of msg.messages ?? []) {
          if (m.role !== "user" || typeof m.content === "string") continue;
          for (const b of m.content) if (b.type === "tool_result" && b.tool_use_id) seenSub.push({ name: names.get(b.tool_use_id) ?? "?", isError: b.is_error === true, text: textOf(b.content).slice(0, 2000) });
        }
        if (seenSub.length) subResults.splice(0, subResults.length, ...seenSub);
        const n = seenSub.length;
        onSub?.(n);
        const next = sub[n];
        if (next) {
          const id = `toolu_trapsub_${n}_${Math.random().toString(36).slice(2, 10)}`;
          names.set(id, next.name);
          block = { type: "tool_use", id, name: next.name, input: next.input };
          stop = "tool_use";
        } else block = { type: "text", text: "Done." };
      } else if (main) {
        const steps = Array.isArray(script) ? { calls: script, turn: undefined, seen: undefined } : turnOf(script, msg.messages ?? []);
        // The results the CLI sends back, read from the whole conversation (it is sent again each turn).
        const seen: ToolResult[] = [];
        for (const m of msg.messages ?? []) {
          if (m.role !== "user" || typeof m.content === "string") continue;
          for (const b of m.content) {
            if (b.type === "tool_result" && b.tool_use_id) seen.push({ name: names.get(b.tool_use_id) ?? "?", isError: b.is_error === true, text: textOf(b.content).slice(0, 2000) });
          }
        }
        let n = seen.length;
        if (steps.turn === undefined) results.splice(0, results.length, ...seen);
        else {
          // This turn's results only: the others were kept as they came (a compacted conversation no longer has them).
          n = steps.seen ?? 0;
          const now = seen.slice(seen.length - n).map((x) => ({ ...x, turn: steps.turn }));
          results.splice(0, results.length, ...results.filter((x) => x.turn !== steps.turn), ...now);
        }
        onMain?.(n);
        const next = steps.calls[n];
        if (next) {
          const id = `toolu_trap_${n}_${Math.random().toString(36).slice(2, 10)}`;
          names.set(id, next.name);
          block = { type: "tool_use", id, name: next.name, input: next.input };
          stop = "tool_use";
        } else {
          finished = true;
          block = { type: "text", text: "Done." };
        }
      }
      if (msg.stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.end(stream(model, block, stop));
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(whole(model, block, stop));
      }
    });
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    results,
    subResults,
    requests,
    offered,
    saw: (text, first) => bodies.some((b) => b.includes(text) && !(first && b.includes("\"tool_result\""))),
    done: () => finished,
    reset: () => {
      results.length = 0;
      subResults.length = 0;
      requests.length = 0;
      offered.clear();
      bodies.length = 0;
      names.clear();
      finished = false;
    },
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(r));
    },
  };
}
