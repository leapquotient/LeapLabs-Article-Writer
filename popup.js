const out = document.getElementById("out");
const statusEl = document.getElementById("status");

function setStatus(msg) {
  statusEl.textContent = msg || "";
}

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Runs inside the page. Reads DOM text even if copy/selection is blocked.
// Won't bypass paywalls where full text isn't loaded.
function extractFromPage() {
  const title = document.title || "";
  const url = location.href;

  const clone = document.documentElement.cloneNode(true);
  clone.querySelectorAll("script, style, noscript, svg, canvas, iframe").forEach(el => el.remove());

  const candidates = [
    clone.querySelector("article"),
    clone.querySelector("main"),
    clone.querySelector('[role="main"]'),
    clone.querySelector(".article"),
    clone.querySelector(".post"),
    clone.querySelector(".content")
  ].filter(Boolean);

  const root = candidates[0] || clone.body || clone;

  let text = (root.innerText || root.textContent || "").trim();
  text = text.replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ");

  const md = document.querySelector('meta[name="description"]');
  const metaDesc = md?.content?.trim() || "";

  return { title, url, metaDesc, text };
}

function buildYourPrompt(extracted) {
  const { title, url, text } = extracted;

  return `
I will paste a legal news report/court update below.

Rewrite it into a publication-style legal news article in clear, natural English. It must not sound like AI. Keep it medium length: not too long, not too short. Write only in paragraphs (no bullet points, no numbered lists).

Structure it like a newsroom report: begin with a crisp headline, then a first paragraph that states the ruling and the core takeaway in one shot. After that, add brief background facts, then the court’s reasoning and the legal principle, and end with the outcome/next step (dismissed/allowed/quashed/bail granted, etc.). Avoid repetition and avoid dramatic wording.

Do not copy the website’s narration sentence-for-sentence. Paraphrase everything in your own words. However, you may reproduce short direct quotations that are clearly attributable to the court (or to the order/judgment) when they are important. Keep quotations minimal, accurate, and limited to key lines only. Do not lift long passages. Do not quote the publisher’s commentary verbatim.

Maintain neutrality and fairness. If the report concerns divorce, maintenance, dowry/498A, false promise to marry, custody, DV Act residence, or similar matrimonial litigation, include a very subtle rights-and-due-process angle in one or two sentences only—focused on safeguards, evidence thresholds, and preventing misuse—without sounding ideological or blaming any gender. The tone should remain judicial and measured.

Now rewrite the following text:

Title: ${title || ""}
URL: ${url || ""}

Text:
${text || ""}
`.trim();
}

document.getElementById("extract").addEventListener("click", async () => {
  setStatus("Extracting…");
  out.value = "";

  const tab = await getTab();
  if (!tab?.id) {
    out.value = "Error: No active tab.";
    setStatus("");
    return;
  }

  chrome.scripting.executeScript(
    { target: { tabId: tab.id }, func: extractFromPage },
    (res) => {
      if (chrome.runtime.lastError) {
        out.value = "Error: " + chrome.runtime.lastError.message;
        setStatus("");
        return;
      }

      const extracted = res?.[0]?.result;
      if (!extracted) {
        out.value = "Error: Could not extract.";
        setStatus("");
        return;
      }

      chrome.storage.local.set({ lastExtract: extracted }, () => {
        const t = extracted.text || "";
        if (t.length < 500) {
          out.value =
            `TITLE: ${extracted.title}\nURL: ${extracted.url}\n\n` +
            `Extracted text looks short (maybe paywall/dynamic load).\n` +
            `Try scrolling fully, then Extract again.\n\n` +
            `Meta description:\n${extracted.metaDesc || "(none)"}`;
          setStatus("Extraction limited ⚠️");
          return;
        }

        out.value = `Extracted ✅\n\nTITLE: ${extracted.title}\nURL: ${extracted.url}\n\nNow click “Make Prompt”.`;
        setStatus("Extracted ✅");
      });
    }
  );
});

document.getElementById("makePrompt").addEventListener("click", () => {
  chrome.storage.local.get(["lastExtract"], (res) => {
    const ex = res.lastExtract;
    if (!ex?.text) {
      out.value = "First click Extract Text.";
      return;
    }
    out.value = buildYourPrompt(ex);
    setStatus("Prompt ready ✅");
  });
});

document.getElementById("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(out.value || "");
    setStatus("Copied ✅");
    setTimeout(() => setStatus(""), 1200);
  } catch {
    setStatus("Copy failed. Press Ctrl+C.");
  }
});

document.getElementById("openChatGPT").addEventListener("click", () => {
  // Opens ChatGPT; you'll paste the prompt from clipboard/textarea
  chrome.tabs.create({ url: "https://chatgpt.com/" });
});

function summarizeText(text, maxSentences = 5) {
  const stop = new Set(["the","a","an","and","or","but","if","then","than","to","of","in","on","for","with","as","by","at","from","that","this","those","these","is","are","was","were","be","been","being","it","its","into","about","over","under","after","before","not","no","so","such","their","there","here","which","who","whom","whose"]);
  const sentences = (text.match(/[^.!?]+[.!?]+/g) || [text]).map(s => s.trim()).filter(Boolean);
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(t => t && !stop.has(t));
  const freq = {};
  for (const t of tokens) freq[t] = (freq[t] || 0) + 1;
  const scores = sentences.map(s => {
    const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
    let sum = 0;
    for (const w of words) if (freq[w]) sum += freq[w];
    return sum;
  });
  const idx = sentences.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, Math.min(maxSentences, sentences.length)).sort((a, b) => a - b);
  const picks = idx.map(i => sentences[i]).join(" ");
  return picks || sentences.slice(0, Math.min(3, sentences.length)).join(" ");
}

document.getElementById("summarize").addEventListener("click", () => {
  chrome.storage.local.get(["lastExtract"], (res) => {
    const ex = res.lastExtract;
    if (!ex?.text) {
      out.value = "First click Extract Text.";
      return;
    }
    const summary = summarizeText(ex.text, 5);
    out.value = `Summary ✅\n\nTITLE: ${ex.title}\nURL: ${ex.url}\n\n${summary}`;
    setStatus("Summary ready ✅");
  });
});
