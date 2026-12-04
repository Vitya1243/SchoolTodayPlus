import { icon } from "./ui.js";

export function messageGestures(bubble, { reply, menu }) {
  let drag, timer;
  const cancelHold = () => clearTimeout(timer);
  const reset = () => {
    cancelHold();
    drag = null;
    bubble.classList.remove("chat-dragging");
    bubble.style.removeProperty("--reply-offset");
    bubble.style.removeProperty("--reply-progress");
  };
  const actionable = (target) =>
    target.closest("button,a,input,textarea,audio,video,summary");

  bubble.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || actionable(event.target))
      return;
    drag = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      offset: 0,
    };
    timer = setTimeout(() => {
      reset();
      menu();
    }, 480);
  });
  bubble.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const x = drag.x - event.clientX;
    const y = Math.abs(event.clientY - drag.y);
    if (Math.abs(x) > 7 || y > 7) cancelHold();
    if (drag.offset === 0 && y > Math.abs(x) + 6) return reset();
    if (!reply || (x < 8 && !drag.offset)) return;
    if (!bubble.hasPointerCapture(event.pointerId))
      bubble.setPointerCapture(event.pointerId);
    drag.offset = Math.max(0, Math.min(76, x > 62 ? 62 + (x - 62) * 0.2 : x));
    bubble.classList.add("chat-dragging");
    bubble.style.setProperty("--reply-offset", -drag.offset + "px");
    bubble.style.setProperty("--reply-progress", Math.min(1, drag.offset / 52));
  });
  bubble.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    const triggered = drag.offset >= 52;
    reset();
    if (triggered) reply();
  });
  bubble.addEventListener("pointercancel", reset);
  bubble.addEventListener("lostpointercapture", reset);
  bubble.addEventListener("contextmenu", (event) => {
    if (actionable(event.target)) return;
    event.preventDefault();
    reset();
    menu();
  });
}

export async function voiceWav(recording, audioContext) {
  const decoded = await audioContext.decodeAudioData(
    await recording.arrayBuffer(),
  );
  const rate = 16000;
  const length = Math.ceil(decoded.duration * rate);
  const offline = new OfflineAudioContext(1, length, rate);
  const input = offline.createBufferSource();
  input.buffer = decoded;
  input.connect(offline.destination);
  input.start();
  const pcm = (await offline.startRendering()).getChannelData(0);
  const wav = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  for (const [offset, text] of [
    [0, "RIFF"],
    [8, "WAVEfmt "],
    [36, "data"],
  ])
    for (let i = 0; i < text.length; i++)
      wav.setUint8(offset + i, text.charCodeAt(i));
  wav.setUint32(4, wav.byteLength - 8, true);
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, rate * 2, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++)
    wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return new File([wav.buffer], "voice-message.wav", { type: "audio/wav" });
}

export function compactVoice(load, source) {
  const panel = document.createElement("div");
  panel.className = "chat-voice-player";
  const audio = document.createElement("audio");
  audio.preload = "none";
  const toggle = document.createElement("button");
  toggle.type = "button";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.min = "0";
  seek.max = "1";
  seek.step = ".1";
  seek.value = "0";
  seek.disabled = true;
  seek.setAttribute("aria-label", "Позиція у голосовому");
  const time = document.createElement("small");
  const label = (playing) => {
    toggle.replaceChildren(icon(playing ? "pause" : "play"));
    toggle.setAttribute(
      "aria-label",
      playing ? "Пауза" : "Відтворити голосове",
    );
  };
  label(false);
  time.textContent = "0:00";
  toggle.addEventListener("click", async () => {
    if (!audio.paused) return audio.pause();
    toggle.disabled = true;
    try {
      if (!audio.src) audio.src = source || (await load());
      await audio.play();
    } catch {
      time.textContent = "Недоступно";
    } finally {
      toggle.disabled = false;
    }
  });
  audio.addEventListener("play", () => label(true));
  audio.addEventListener("pause", () => label(false));
  audio.addEventListener("loadedmetadata", () => {
    if (!Number.isFinite(audio.duration)) return;
    seek.max = String(audio.duration);
    seek.disabled = false;
  });
  audio.addEventListener("timeupdate", () => {
    seek.value = String(audio.currentTime);
    const seconds = Math.floor(audio.currentTime);
    time.textContent =
      Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  });
  seek.addEventListener("input", () => {
    audio.currentTime = Number(seek.value);
  });
  panel.append(toggle, seek, time, audio);
  return panel;
}
