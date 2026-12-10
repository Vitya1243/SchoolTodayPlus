import { icon } from "./ui.js";

export function messageGestures(bubble, { reply, menu, enabled = () => true }) {
  let gesture,
    timer,
    suppressPhotoClick = false;
  const cancel = () => {
    clearTimeout(timer);
    const offset = gesture?.offset || 0;
    gesture = null;
    bubble.classList.remove("chat-dragging", "chat-holding");
    bubble.style.removeProperty("--reply-offset");
    bubble.style.removeProperty("--reply-progress");
    return Math.abs(offset) >= 42;
  };
  const actionable = (target) =>
    target.closest("button,a,input,textarea,audio,video,summary");
  const photoButton = (target) =>
    target.closest(".homework-photo .homework-file-control");
  bubble.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const photo = photoButton(event.target);
    if (photo) suppressPhotoClick = false;
    if (!enabled() || (!photo && actionable(event.target))) return;
    gesture = {
      x: event.clientX,
      y: event.clientY,
      id: event.pointerId,
      direction: 0,
      offset: 0,
      photo: !!photo,
    };
    if (!photo) bubble.classList.add("chat-holding");
    if (!photo && event.pointerType === "mouse")
      bubble.setPointerCapture?.(event.pointerId);
    timer = setTimeout(() => {
      cancel();
      if (photo) suppressPhotoClick = true;
      menu({ ignoreRelease: !!photo });
    }, 470);
  });
  bubble.addEventListener("pointermove", (event) => {
    if (gesture?.id !== event.pointerId) return;
    const x = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (Math.max(Math.abs(x), dy) > 7) {
      if (gesture.photo) return cancel();
      clearTimeout(timer);
      bubble.classList.remove("chat-holding");
    }
    if (gesture.photo) return;
    if (!gesture.direction) {
      if (dy > 9 && dy >= Math.abs(x)) return cancel();
      if (!reply || Math.abs(x) < 10 || Math.abs(x) < dy * 1.3) return;
      gesture.direction = Math.sign(x);
      bubble.dataset.swipe = x > 0 ? "right" : "left";
      bubble.classList.add("chat-dragging");
    }
    const progress = Math.max(0, x * gesture.direction);
    const distance = Math.min(
      66,
      progress <= 46 ? progress : 46 + (progress - 46) * 0.23,
    );
    gesture.offset = gesture.direction * distance;
    bubble.style.setProperty("--reply-offset", gesture.offset + "px");
    bubble.style.setProperty(
      "--reply-progress",
      Math.min(1, Math.max(0, (distance - 14) / 28)),
    );
  });
  bubble.addEventListener("pointerup", (event) => {
    if (gesture?.id === event.pointerId && cancel()) reply?.();
  });
  bubble.addEventListener("pointercancel", cancel);
  bubble.addEventListener("lostpointercapture", cancel);
  bubble.addEventListener("pointerleave", () => {
    if (gesture?.photo) cancel();
  });
  bubble.addEventListener(
    "click",
    (event) => {
      if (!suppressPhotoClick || !event.detail || !photoButton(event.target))
        return;
      suppressPhotoClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  bubble.addEventListener("contextmenu", (event) => {
    const photo = photoButton(event.target);
    if (!photo && actionable(event.target)) return;
    event.preventDefault();
    cancel();
    if (!enabled()) return;
    if (photo) suppressPhotoClick = true;
    menu({ ignoreRelease: !!photo });
  });
  bubble.addEventListener(
    "keydown",
    (event) => {
      if (
        enabled() &&
        photoButton(event.target) &&
        (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
      ) {
        event.preventDefault();
        event.stopPropagation();
        menu();
      }
    },
    true,
  );
  bubble.addEventListener("keydown", (event) => {
    if (
      event.target !== bubble ||
      !(
        event.key === "ContextMenu" ||
        (event.shiftKey && event.key === "F10") ||
        event.key === "Enter"
      )
    )
      return;
    event.preventDefault();
    menu();
  });
}

export function anchorChatMenu(dialog, bubble) {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0;
  const top = viewport?.offsetTop || 0;
  const right = left + (viewport?.width || innerWidth);
  const bottom = top + (viewport?.height || innerHeight);
  const target = bubble.getBoundingClientRect();
  const { width, height } = dialog.getBoundingClientRect();
  const historyBottom = bubble
    .closest(".chat-history")
    ?.getBoundingClientRect().bottom;
  const composerTop = bubble
    .closest(".chat-active")
    ?.querySelector(".chat-composer")
    ?.getBoundingClientRect().top;
  const below =
    target.bottom + height + 10 <
      Math.min(bottom, historyBottom ?? bottom, composerTop ?? bottom) ||
    target.top - height - 8 < top;
  const x = bubble.classList.contains("outgoing")
    ? target.right - width
    : target.left;
  const y = below ? target.bottom + 5 : target.top - height - 5;
  dialog.style.left = Math.max(left + 8, Math.min(right - width - 8, x)) + "px";
  dialog.style.top = Math.max(top + 8, Math.min(bottom - height - 8, y)) + "px";
  dialog.style.transformOrigin =
    (bubble.classList.contains("outgoing") ? "right " : "left ") +
    (below ? "top" : "bottom");
}

const movement = new WeakMap();
export function animateChatReflow(positions, duration = 300) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  for (const [node, previous] of positions) {
    if (!node.isConnected || !node.animate) continue;
    movement.get(node)?.cancel();
    const shift = previous - node.getBoundingClientRect().top;
    if (Math.abs(shift) < 1) continue;
    const animation = node.animate(
      [{ translate: "0 " + shift + "px" }, { translate: "0 0" }],
      { duration, easing: "cubic-bezier(.24,.76,.24,1)" },
    );
    movement.set(node, animation);
  }
}

export function animateChatSend(positions, bubble, inputBounds) {
  if (
    !bubble.animate ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  )
    return;
  animateChatReflow(positions, 475);
  const box = bubble.getBoundingClientRect();
  const dx = Math.max(-54, Math.min(54, inputBounds.right - box.right));
  const dy = Math.min(120, Math.max(32, inputBounds.top - box.top));
  bubble.animate(
    [
      { transform: `translate(${dx}px,${dy}px) scale(.91,.82)`, opacity: 0.3 },
      {
        transform: "translate(0,-3px) scale(1.008,1.026)",
        opacity: 1,
        offset: 0.79,
      },
      { transform: "none", opacity: 1 },
    ],
    { duration: 530, easing: "cubic-bezier(.23,.74,.25,1)" },
  );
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

const barsCount = 27;

export function soundWave() {
  const element = document.createElement("span");
  element.className = "chat-wave";
  element.setAttribute("aria-hidden", "true");
  const bars = Array.from({ length: barsCount }, () =>
    document.createElement("i"),
  );
  element.append(...bars);
  return {
    element,
    levels(values) {
      bars.forEach((bar, index) =>
        bar.style.setProperty(
          "--level",
          String(Math.max(0.1, Math.min(1, values[index] || 0))),
        ),
      );
    },
    progress(fraction) {
      bars.forEach((bar, index) =>
        bar.toggleAttribute("data-played", fraction > index / bars.length),
      );
    },
  };
}

function decodedLevels(buffer) {
  const data = buffer.getChannelData(0);
  const size = Math.max(1, Math.ceil(data.length / barsCount));
  const levels = Array.from({ length: barsCount }, (_, index) => {
    let peak = 0;
    const end = Math.min(data.length, (index + 1) * size);
    for (let sample = index * size; sample < end; sample += 3)
      peak = Math.max(peak, Math.abs(data[sample]));
    return peak;
  });
  const peak = Math.max(0.05, ...levels);
  return levels.map((value) => Math.sqrt(value / peak));
}

const clock = (value) => {
  const whole = Math.floor(value);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
};

export function compactVoice(load) {
  const panel = document.createElement("div");
  panel.className = "chat-voice-player";
  const audio = document.createElement("audio");
  audio.preload = "none";
  const toggle = document.createElement("button");
  toggle.type = "button";
  const wave = soundWave();
  const track = document.createElement("span");
  track.className = "chat-wave-track";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.min = "0";
  seek.max = "1";
  seek.step = ".05";
  seek.value = "0";
  seek.disabled = true;
  seek.setAttribute("aria-label", "Позиція у голосовому");
  const time = document.createElement("small");
  let url, observer, frame;
  const label = (playing) => {
    toggle.replaceChildren(icon(playing ? "pause" : "play"));
    toggle.setAttribute(
      "aria-label",
      playing ? "Пауза" : "Відтворити голосове",
    );
  };
  label(false);
  time.textContent = "0:00";
  const refresh = () => {
    if (!Number.isFinite(audio.duration) || !audio.duration) return;
    seek.value = String(audio.currentTime);
    wave.progress(audio.currentTime / audio.duration);
    time.textContent = clock(audio.currentTime || audio.duration);
  };
  const playhead = () => {
    refresh();
    if (!audio.paused && panel.isConnected)
      frame = requestAnimationFrame(playhead);
  };
  let preparing;
  async function prepare(background) {
    if (url) return;
    if (preparing) return preparing;
    preparing = (async () => {
      const blob = await load(background);
      if (!panel.isConnected || !blob?.size) return;
      url = URL.createObjectURL(blob);
      audio.preload = "metadata";
      audio.src = url;
      observer = new MutationObserver(() => {
        if (panel.isConnected) return;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        URL.revokeObjectURL(url);
        url = undefined;
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      const Decoder =
        window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Decoder) return;
      try {
        const decoded = await new Decoder(1, 1, 24000).decodeAudioData(
          await blob.arrayBuffer(),
        );
        wave.levels(decodedLevels(decoded));
        if (audio.paused) time.textContent = clock(decoded.duration);
      } catch {
        /* Native playback may support additional formats. */
      }
    })().finally(() => {
      preparing = null;
    });
    return preparing;
  }
  panel.prepareVoice = () => prepare(true);
  toggle.addEventListener("click", async () => {
    if (!audio.paused) return audio.pause();
    toggle.disabled = true;
    try {
      await prepare(false);
      if (!panel.isConnected || !url) return;
      await audio.play();
    } catch {
      time.textContent = "Недоступно";
    } finally {
      toggle.disabled = false;
    }
  });
  audio.addEventListener("play", () => {
    label(true);
    playhead();
  });
  audio.addEventListener("pause", () => {
    cancelAnimationFrame(frame);
    label(false);
    refresh();
  });
  audio.addEventListener("loadedmetadata", () => {
    if (!Number.isFinite(audio.duration)) return;
    seek.max = String(audio.duration);
    seek.disabled = false;
    refresh();
  });
  audio.addEventListener("seeked", refresh);
  seek.addEventListener("input", () => {
    audio.currentTime = Number(seek.value);
    refresh();
  });
  track.append(wave.element, seek);
  panel.append(toggle, track, time, audio);
  return panel;
}
