// One audio element for the whole visit. Opening a disc never makes a sound; only an explicit
// Play does. Playing another song replaces the recording; closing a disc leaves it playing.
// The state shown on screen always comes from the element's own events, never from the click.
//
//   const player = createPlayer();
//   player.play(song, source)   // call straight from the click / tap / key, before any await
//   player.pause(), player.resume(), player.subscribe(fn), player.state()

export function createPlayer() {
  const audio = new Audio();
  audio.preload = "none";
  let loadedId = null;
  let loadedSong = null;
  let intent = 0;
  let problem = null; // { songId, name } for the last failed attempt
  let status = "idle"; // idle | loading | playing | paused | ended | error
  const subs = new Set();

  const emit = () => { const s = state(); subs.forEach((fn) => fn(s)); };
  const set = (next) => { status = next; emit(); };

  function state() {
    return {
      songId: loadedId,
      song: loadedSong,
      status,
      problem,
      currentTime: audio.currentTime || 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : null,
    };
  }

  // the transport follows the element
  audio.addEventListener("playing", () => { problem = null; set("playing"); });
  audio.addEventListener("pause", () => { if (status !== "error" && !audio.ended) set("paused"); });
  audio.addEventListener("waiting", () => { if (!audio.paused) set("loading"); });
  audio.addEventListener("ended", () => set("ended"));
  audio.addEventListener("timeupdate", emit);
  audio.addEventListener("durationchange", emit);
  audio.addEventListener("error", () => {
    if (!loadedId) return;
    const code = audio.error?.code;
    problem = { songId: loadedId, name: code === 4 ? "NotSupportedError" : "NetworkError" };
    set("error");
  });

  function play(song, source) {
    const request = ++intent;
    const href = new URL(source.url, document.baseURI).href;
    if (loadedId !== song.id || audio.src !== href) {
      audio.pause();
      loadedId = song.id;
      loadedSong = song;
      problem = null;
      audio.src = href;
    }
    if (audio.ended) audio.currentTime = 0;
    set("loading");
    const p = audio.play();
    if (p && p.catch) p.catch((error) => {
      if (request !== intent || error.name === "AbortError") return;
      problem = { songId: song.id, name: error.name }; // NotAllowedError: the browser wants another tap
      set("error");
    });
  }
  function pause() {
    ++intent;
    audio.pause();
  }
  function resume() {
    if (!loadedSong) return;
    play(loadedSong, { url: audio.src });
  }
  function seek(t) {
    if (!loadedId || !Number.isFinite(t)) return;
    const r = audio.seekable;
    if (r && r.length) audio.currentTime = Math.max(r.start(0), Math.min(r.end(r.length - 1), t));
  }

  return {
    audio,
    play, pause, resume, seek, state,
    subscribe(fn) { subs.add(fn); fn(state()); return () => subs.delete(fn); },
    isPlaying: () => !audio.paused && !audio.ended,
  };
}
