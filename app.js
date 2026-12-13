"use strict";
// 프런트에는 비밀값을 넣지 않는다. 세션 토큰은 sessionStorage에만 저장.
const cfg = window.AI_OFFICE_CONFIG || {};
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));

let mode = sessionStorage.getItem("ai-office-mode") || "single";
let turns = Number(sessionStorage.getItem("ai-office-turns") || 4);
if (![4, 6, 8].includes(turns)) turns = 4;

function token() { return sessionStorage.getItem("ai-office-session"); }

function showLogin(msg) {
  sessionStorage.removeItem("ai-office-session");
  $("app-screen").classList.add("hidden");
  $("login-screen").classList.remove("hidden");
  if (msg) $("login-status").textContent = msg;
  initGoogle();
}

function showApp() {
  $("login-screen").classList.add("hidden");
  $("app-screen").classList.remove("hidden");
  applyMode();
  pollReplies();
  pollFeed();
}

async function api(path, options = {}) {
  const resp = await fetch(cfg.RELAY_URL + path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token(),
      ...(options.headers || {}),
    },
  });
  if (resp.status === 401) { showLogin("세션이 만료됐어요. 다시 로그인하세요."); throw new Error("401"); }
  if (!resp.ok) throw new Error("요청 실패: " + resp.status);
  return resp.json();
}

function initGoogle() {
  if (!cfg.GOOGLE_CLIENT_ID || cfg.GOOGLE_CLIENT_ID.startsWith("YOUR_")) {
    $("login-status").textContent = "config.js에 GOOGLE_CLIENT_ID를 먼저 넣어주세요.";
    return;
  }
  if (!window.google?.accounts?.id) { setTimeout(initGoogle, 300); return; }
  google.accounts.id.initialize({
    client_id: cfg.GOOGLE_CLIENT_ID,
    callback: async (resp) => {
      try {
        const r = await fetch(cfg.RELAY_URL + "/api/auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id_token: resp.credential }),
        });
        if (!r.ok) throw new Error("로그인 거부: " + r.status);
        const data = await r.json();
        sessionStorage.setItem("ai-office-session", data.session_token);
        showApp();
      } catch (e) { $("login-status").textContent = e.message; }
    },
  });
  google.accounts.id.renderButton($("google-btn"), { theme: "outline", size: "large" });
}

// ---- 모드/턴 선택 ----
function applyMode() {
  $("mode-single").classList.toggle("active", mode === "single");
  $("mode-meeting").classList.toggle("active", mode === "meeting");
  $("turn-pills").classList.toggle("hidden", mode !== "meeting");
  $("participants").classList.toggle("hidden", mode !== "meeting");
  document.querySelectorAll(".turn-pill").forEach((b) =>
    b.classList.toggle("active", Number(b.dataset.turns) === turns));
  const names = { "agent-room": "뮤즈", pickle: "피클", "claude-code": "Claude Code", duet: "클로드 듀엣" };
  $("mode-hint").textContent = mode === "meeting"
    ? `${selectedParticipants().map((p) => names[p]).join(" → ")} 순서로 ${turns}턴 자동 회의를 해요.`
    : "질문 하나를 보내고 답 하나를 받아요.";
  $("message").placeholder = mode === "meeting"
    ? `회의 주제를 입력하세요 (${turns}턴)`
    : "지시 내용을 입력하세요";
  sessionStorage.setItem("ai-office-mode", mode);
  sessionStorage.setItem("ai-office-turns", String(turns));
}
function selectedParticipants() {
  // 체크박스 표시 순서(뮤즈→피클→Claude Code→듀엣)대로 참가자 목록을 만든다
  return [...document.querySelectorAll(".participant:checked")].map((c) => c.value);
}
document.querySelectorAll(".participant").forEach((c) => {
  c.onchange = () => {
    sessionStorage.setItem("ai-office-participants", JSON.stringify(selectedParticipants()));
    applyMode();
  };
});
// 저장된 참가자 선택 복원
try {
  const saved = JSON.parse(sessionStorage.getItem("ai-office-participants") || "null");
  if (Array.isArray(saved) && saved.length) {
    document.querySelectorAll(".participant").forEach((c) => { c.checked = saved.includes(c.value); });
  }
} catch (_) {}
$("mode-single").onclick = () => { mode = "single"; applyMode(); };
$("mode-meeting").onclick = () => { mode = "meeting"; applyMode(); };
document.querySelectorAll(".turn-pill").forEach((b) => {
  b.onclick = () => { turns = Number(b.dataset.turns); applyMode(); };
});

// ---- 탭 ----
$("tab-office").onclick = () => switchTab(true);
$("tab-room").onclick = () => switchTab(false);
function switchTab(office) {
  $("tab-office").classList.toggle("active", office);
  $("tab-room").classList.toggle("active", !office);
  $("panel-office").classList.toggle("hidden", !office);
  $("panel-room").classList.toggle("hidden", office);
  if (!office) pollFeed();
}
$("logout-btn").onclick = () => showLogin();

// ---- 전송 ----
$("send-btn").onclick = async () => {
  const message = $("message").value.trim();
  if (!message) return;
  let body;
  if (mode === "meeting") {
    const participants = selectedParticipants();
    if (participants.length < 2) {
      $("office-status").textContent = "회의 참가자를 2명 이상 골라주세요.";
      return;
    }
    body = { message, meeting_turns: turns, participants };
  } else {
    body = { message, source: $("target").value, meeting_turns: 1 };
  }
  try {
    await api("/api/muse-chat/send", { method: "POST", body: JSON.stringify(body) });
    $("message").value = "";
    $("office-status").textContent = "보냈어요. 다음 답변을 기다려요.";
    pollFeed();
  } catch (e) { $("office-status").textContent = e.message; }
};

// ---- 렌더링 ----
function whoOf(source) {
  if (source === "pickle") return { cls: "pickle", name: "피클 AI" };
  if (source === "claude-code") return { cls: "claude-code", name: "Claude Code" };
  if (source === "duet") return { cls: "duet", name: "클로드 듀엣" };
  return { cls: "muse", name: "메타 뮤즈" }; // web·agent-room은 뮤즈 몫
}
function meetingBadge(item) {
  return item.meeting_id
    ? `<span class="badge">🤝 회의 ${item.turn_index}/${item.meeting_turns}</span><br>`
    : "";
}
function stripHeader(text) {
  return String(text || "").replace(/^\[자동 회의 \d+\/\d+\] 주제:\s*/, "");
}
function renderFeed(items) {
  const html = [];
  for (const item of items) {
    // 2턴 이후 중계문은 가운데 한 줄 배지로 접는다
    if (item.meeting_id && item.turn_index >= 2 && item.status === "pending") {
      const who = whoOf(item.source);
      html.push(`<div class="relay-badge">🤝 회의 ${item.turn_index}/${item.meeting_turns} · ${who.name}에게 전달 중</div>`);
    } else {
      html.push(
        `<div class="bubble-row me"><div><div class="bubble">${meetingBadge(item)}${esc(stripHeader(item.message))}</div></div></div>`
      );
    }
    if (item.status === "done" && item.reply) {
      const who = whoOf(item.source);
      html.push(
        `<div class="bubble-row ${who.cls}"><div><p class="name">${who.name}</p>` +
        `<div class="bubble">${meetingBadge(item)}${esc(item.reply)}</div></div></div>`
      );
    }
  }
  $("feed").innerHTML = html.join("") || "<p class='status'>아직 대화가 없어요.</p>";
}

async function pollFeed() {
  if (!token()) return;
  try {
    const data = await api("/api/agent-chat/feed");
    renderFeed(data.items || []);
    $("feed-status").textContent = "28초마다 동기화해요.";
  } catch (_) { /* 401은 api()에서 처리 */ }
}

async function pollReplies() {
  if (!token()) return;
  try {
    const data = await api("/api/muse-chat/replies");
    const items = data.items || [];
    if (items.length) {
      $("office-replies").innerHTML = items.map((item) => {
        const who = whoOf(item.source);
        return `<div class="card"><p class="name">${who.name}</p>${meetingBadge(item)}<div>${esc(item.reply)}</div></div>`;
      }).join("");
      // 화면에 띄웠으면 즉시 ack
      await api("/api/muse-chat/ack", {
        method: "POST",
        body: JSON.stringify({ ids: items.map((i) => i.id) }),
      });
      $("office-status").textContent = "";
    }
  } catch (_) { /* 401은 api()에서 처리 */ }
}

setInterval(pollReplies, 25000);
setInterval(pollFeed, 28000);

if (token()) showApp(); else showLogin();
