import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkSpeechText, createStreamingChunker } from "../src/chunker.js";
import { runCli } from "../src/cli.js";
import { parseDialogueScript } from "../src/dialogue.js";
import { CustomBackend, OpenAICompatibleBackend, VoxLoom } from "../src/engine.js";
import { createMcpHandler } from "../src/mcp.js";
import { startVoxLoomServer } from "../src/server.js";
import { listVoices, parseVoiceBlend, resolveVoice } from "../src/voices.js";
import { decodeWav } from "../src/wav.js";

function makeDeterministicBackend() {
  const calls: Array<{ text: string; voice: string; lang: string }> = [];
  const backend = new CustomBackend(({ text, voice, lang }) => {
    calls.push({ text, voice, lang });
    const sr = 24000;
    const len = Math.max(4800, Math.min(24000, text.length * 160));
    const samples = new Float32Array(len);
    const freq = voice.startsWith("am_") || voice.startsWith("tr_") ? 165 : 235;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      samples[i] = 0.14 * (Math.sin(2 * Math.PI * freq * t) + 0.4 * Math.sin(2 * Math.PI * freq * 2.5 * t));
    }
    return { samples, sampleRate: sr };
  }, "Deterministic Test Synth");
  return { backend, calls };
}

describe("chunker & streaming chunker", () => {
  it("maps timed SSML breaks to the existing bounded pause chunks", () => {
    const chunks = chunkSpeechText('Hello<break time="350ms"/>world<break time=\'0.5s\'/>again');
    assert.deepEqual(chunks, chunkSpeechText("Hello[pause 350ms]world[pause 0.5s]again"));
    assert.deepEqual(chunks.filter((chunk) => chunk.kind === "pause").map((chunk) => chunk.pauseAfterMs), [350, 500]);
    const bounded = chunkSpeechText('<break time="0ms"/><break time="10s"/>');
    assert.deepEqual(bounded.map((chunk) => chunk.pauseAfterMs), [40, 5000]);
  });

  it("respects abbreviations, inline cues, and paragraph breaks", () => {
    const chunks = chunkSpeechText(
      "Dr. Ayşe saat on dört otuzda geldi. [pause 400ms] Harika!\n\nYeni paragraf burada başlar.",
    );
    assert.equal(chunks.length, 4);
    assert.equal(chunks[0]?.text, "Dr. Ayşe saat on dört otuzda geldi.");
    assert.equal(chunks[1]?.kind, "pause");
    assert.equal(chunks[1]?.pauseAfterMs, 400);
    assert.equal(chunks[2]?.isParagraphEnd, true);
    assert.equal(chunks[2]?.pauseAfterMs, 540);
    assert.equal(chunks[3]?.text, "Yeni paragraf burada başlar.");
  });

  it("streams incremental LLM tokens into ready sentence chunks", () => {
    const sc = createStreamingChunker();
    const emitted = [
      ...sc.push("Merhaba "),
      ...sc.push("dünya! "),
      ...sc.push("İkinci cümle "),
      ...sc.push("geliyor."),
      ...sc.flush(),
    ];
    assert.equal(emitted.length, 2);
    assert.equal(emitted[0]?.text, "Merhaba dünya!");
    assert.equal(emitted[1]?.text, "İkinci cümle geliyor.");
  });
});

describe("voices & dialogue", () => {
  it("maps OpenAI aliases, Turkish defaults, and voice blend ratios", () => {
    assert.equal(resolveVoice("shimmer", "en").voiceId, "af_heart");
    assert.equal(resolveVoice(undefined, "tr").voiceId, "tr_fahrettin");
    assert.ok(listVoices({ lang: "tr" }).length >= 4);
    assert.ok(listVoices({ browserWebGpu: true }).length >= 50);

    const blend = parseVoiceBlend("af_heart:0.65+af_bella:0.35");
    assert.equal(blend.length, 2);
    assert.equal(blend[0]?.voiceId, "af_heart");
    assert.equal(blend[0]?.weight, 0.65);
    assert.equal(blend[1]?.weight, 0.35);
  });

  it("parses multi-speaker dialogue scripts", () => {
    const turns = parseDialogueScript(
      "[Host]: Welcome to VoxLoom.\n[Guest]: Thanks for having me!\nGlad to be here.",
      { voices: { host: "af_heart", guest: "am_michael" } },
    );
    assert.equal(turns.length, 2);
    assert.equal(turns[0]?.voice, "af_heart");
    assert.equal(turns[1]?.voice, "am_michael");
    assert.match(turns[1]?.text ?? "", /Glad to be here/);
  });
});

describe("VoxLoom engine, HTTP API server, MCP, and CLI", () => {
  it("renders timed SSML pauses without sending markup to the speech backend", async () => {
    for (const normalize of [true, false]) {
      const { backend, calls } = makeDeterministicBackend();
      const engine = new VoxLoom({ backends: [backend] });
      const res = await engine.speak({
        text: 'Hello<break time="350ms"/>world<break time="0.5s"/>again',
        lang: "en",
        normalize,
      });
      assert.deepEqual(calls.map((call) => call.text), ["Hello", "world", "again"]);
      assert.deepEqual(res.chunks.filter((chunk) => chunk.kind === "pause").map((chunk) => chunk.pauseAfterMs), [350, 500]);
      assert.ok(decodeWav(res.audio).samples.length > 0);
    }
  });

  it("synthesizes, streams, and renders multi-speaker dialogues cleanly", async () => {
    const { backend, calls } = makeDeterministicBackend();
    const engine = new VoxLoom({ backends: [backend] });

    const res = await engine.speak({
      text: "Saat 14:30 itibarıyla ₺250 ödeme tamamlandı. [pause 300ms] Teşekkürler!",
      lang: "tr",
    });
    assert.equal(res.lang, "tr");
    assert.equal(res.voice, "tr_fahrettin");
    assert.ok(res.metrics.outputLufs > -17.5 && res.metrics.outputLufs < -14.5);
    assert.ok(res.metrics.peakDb <= -0.99);
    const decoded = decodeWav(res.audio);
    assert.equal(decoded.sampleRate, 24000);
    assert.ok(calls.length === 2);

    const streamed: string[] = [];
    for await (const chunk of engine.stream({ text: "First sentence. Second sentence.", lang: "en" })) {
      streamed.push(chunk.text);
      assert.ok(chunk.wav.byteLength > 44);
    }
    assert.deepEqual(streamed, ["First sentence.", "Second sentence."]);

    const dlg = await engine.dialogue("[Host]: Hello!\n[Guest]: Hi there!", { lang: "en" });
    assert.ok(dlg.audio.byteLength > 1000);
    assert.match(dlg.voice, /af_heart,am_michael/);
  });

  it("serves OpenAI-compatible /v1/audio/speech, /v1/voices, /v1/normalize, and round-trips via OpenAICompatibleBackend", async () => {
    const { backend } = makeDeterministicBackend();
    const engine = new VoxLoom({ backends: [backend] });
    const srv = await startVoxLoomServer({ engine, port: 0 });

    try {
      const health = await fetch(`${srv.url}/health`).then((r) => r.json() as Promise<{ status: string; voices: number }>);
      assert.equal(health.status, "ok");
      assert.ok(health.voices >= 60);

      const voicesRes = await fetch(`${srv.url}/v1/voices?lang=tr`).then((r) => r.json() as Promise<{ count: number }>);
      assert.ok(voicesRes.count >= 4);

      const normRes = await fetch(`${srv.url}/v1/normalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: "₺50 ve %20 indirim", lang: "tr" }),
      }).then((r) => r.json() as Promise<{ normalized: string }>);
      assert.match(normRes.normalized, /elli lira/);
      assert.match(normRes.normalized, /yüzde yirmi/);

      const speechRes = await fetch(`${srv.url}/v1/audio/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "tts-1", input: "Hello studio world!", voice: "nova" }),
      });
      assert.equal(speechRes.status, 200);
      assert.equal(speechRes.headers.get("X-VoxLoom-Voice"), "af_nova");
      const wavBytes = new Uint8Array(await speechRes.arrayBuffer());
      assert.equal(decodeWav(wavBytes).sampleRate, 24000);

      // Verify OpenAICompatibleBackend speaks to our own server seamlessly
      const remoteEngine = new VoxLoom({
        backends: [new OpenAICompatibleBackend({ baseUrl: `${srv.url}/v1` })],
      });
      const remoteRes = await remoteEngine.speak({ text: "Remote check.", voice: "alloy", lang: "en" });
      assert.equal(remoteRes.backend, "openai");
      assert.ok(remoteRes.audio.byteLength > 44);
    } finally {
      await srv.close();
    }
  });

  it("handles MCP JSON-RPC initialize, tools/list, and tools/call", async () => {
    const { backend } = makeDeterministicBackend();
    const handle = createMcpHandler(new VoxLoom({ backends: [backend] }));

    const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    assert.ok(init?.result);

    const listed = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (listed?.result as { tools: Array<{ name: string }> }).tools;
    assert.ok(tools.some((t) => t.name === "speak_text"));
    assert.ok(tools.some((t) => t.name === "normalize_speech"));

    const normCall = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "normalize_speech", arguments: { text: "Saat 09:05, ₺100.", lang: "tr" } },
    });
    const contentText = (normCall?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "";
    assert.match(contentText, /dokuz sıfır beş/);
    assert.match(contentText, /yüz lira/);

    const speakCall = await handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "speak_text", arguments: { text: "Hello MCP!", voice: "af_heart", lang: "en" } },
    });
    const speakText = (speakCall?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "";
    assert.match(speakText, /audioBase64/);
  });

  it("executes CLI voices, normalize, and version commands cleanly", async () => {
    let out = "";
    const code1 = await runCli(["--version"], { stdout: (s) => { out += s; } });
    assert.equal(code1, 0);
    assert.match(out, /0\.1\.0/);

    let normOut = "";
    const code2 = await runCli(["normalize", "₺75", "ve", "%10", "--lang", "tr", "--json"], {
      stdout: (s) => { normOut += s; },
    });
    assert.equal(code2, 0);
    const parsed = JSON.parse(normOut) as { normalized: string };
    assert.match(parsed.normalized, /yetmiş beş lira/);

    let voicesOut = "";
    const code3 = await runCli(["voices", "--lang", "tr"], { stdout: (s) => { voicesOut += s; } });
    assert.equal(code3, 0);
    assert.match(voicesOut, /tr_fahrettin/);
  });
});
