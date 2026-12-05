// Fake OpenAI-compatible provider for local tests. Run: node scripts/fake-ai.mjs [port]
// then start the app with OSTEL_FAKE_AI_URL=http://127.0.0.1:<port>/v1 (ignored in production).
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4010);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function replyFor(question) {
  const q = question.toLowerCase();
  if (q.includes("mars")) return "I don't know that one. Want me to connect you with someone on the team?<confidence>0.2</confidence>";
  if (q.includes("slow")) return "Let me think about that for a while, it takes some time to write this answer out fully.<confidence>0.9</confidence>";
  if (q.includes("ship")) return "We ship within the US only [1]. Orders leave within 2 days [1].\n<confidence>0.91</confidence>";
  return "Happy to help with that [1].<confidence>0.7</confidence>";
}

let lastRequest = null;

createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  if (req.url === "/last") return res.end(JSON.stringify(lastRequest));
  if (req.url?.endsWith("/models")) return res.end(JSON.stringify({ data: [] }));
  if (!req.url?.endsWith("/chat/completions")) return res.writeHead(404).end();
  const parsed = JSON.parse(body);
  lastRequest = { ...parsed, authorization: req.headers.authorization?.slice(0, 12) };
  const { messages, model } = parsed;
  const last = messages.at(-1)?.content ?? "";
  // Translation requests: echo each <t> item prefixed with the target language.
  const to = /^You translate .* into (\w+)\./.exec(messages[0]?.content ?? "")?.[1];
  const text = to ? last.replace(/(<t id="\d+">)/g, `$1(${to}) `) : replyFor(last);
  const delay = last.toLowerCase().includes("slow") ? 400 : 15;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  // Small, uneven chunks so the confidence tag is split across events.
  for (let i = 0; i < text.length; ) {
    const n = 3 + (i % 5);
    res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: text.slice(i, i + n) } }] })}\n\n`);
    i += n;
    await sleep(delay);
  }
  res.write(`data: ${JSON.stringify({ model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, ...(parsed.usage?.include && { cost: 0.000123 }) } })}\n\n`);
  res.end("data: [DONE]\n\n");
}).listen(port, "127.0.0.1", () => console.info(`fake AI on http://127.0.0.1:${port}/v1`));
