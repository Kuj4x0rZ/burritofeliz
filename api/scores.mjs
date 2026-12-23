const FILE = "https://api.github.com/repos/Kuj4x0rZ/burritofeliz/contents/scores.json";
const SITE = "https://kuj4x0rz.github.io";
const MAX_SCORES = 25;

function reply(data, status = 200) {
  return Response.json(data, {status, headers: {
    "Access-Control-Allow-Origin": SITE,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store"
  }});
}

async function readScores(headers) {
  const response = await fetch(FILE + "?ref=scores", {headers, cache: "no-store"});
  if (response.status === 404) return {entries: []};
  if (!response.ok) throw new Error("Cannot read scores");
  const file = await response.json();
  const bytes = Uint8Array.from(atob(file.content), character => character.charCodeAt(0));
  return {entries: JSON.parse(new TextDecoder().decode(bytes)), sha: file.sha};
}

function bestScoresByName(entries) {
  const best = new Map();
  for (const entry of entries) {
    const key = entry.name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
    const previous = best.get(key);
    if (!previous || entry.score > previous.score) best.set(key, entry);
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES);
}

function publicScores(entries) {
  return bestScoresByName(entries).map(({name, score}) => ({name, score}));
}

export const config = { runtime: "edge" };

export default async function handler(request) {
    if (new URL(request.url).pathname !== "/api/scores") return reply({}, 404);
    if (request.method === "OPTIONS") return reply({});
    if (!["GET", "POST"].includes(request.method)) return reply({}, 405);

    if (!process.env.GITHUB_SCORE_TOKEN) return reply({}, 503);
    const headers = {
      Authorization: "Bearer " + process.env.GITHUB_SCORE_TOKEN,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "Burrito-Feliz"
    };

    try {
      if (request.method === "GET") return reply(publicScores((await readScores(headers)).entries));
      if (request.headers.get("Origin") !== SITE) return reply({}, 403);

      const reader = request.body?.getReader();
      if (!reader) return reply({}, 400);
      const bytes = new Uint8Array(512);
      let length = 0;
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        if (length + value.length > bytes.length) {
          await reader.cancel();
          return reply({}, 413);
        }
        bytes.set(value, length);
        length += value.length;
      }

      let submission;
      try {
        submission = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
      } catch {
        return reply({}, 400);
      }
      const {id, score} = submission ?? {};
      const name = typeof submission?.name === "string" ? submission.name.normalize("NFC").trim() : "";
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) ||
          !/^[\p{L}\p{M}\p{N} _.'-]{1,24}$/u.test(name) ||
          !Number.isSafeInteger(score) || score <= 0 || score > 10_000_000) {
        return reply({}, 400);
      }

      for (let attempt = 0; attempt < 4; attempt++) {
        const {entries, sha} = await readScores(headers);
        if (entries.some(entry => entry.id === id)) return reply(publicScores(entries));
        const next = bestScoresByName([...entries, {id, name, score}]);
        if (!next.some(entry => entry.id === id)) return reply(publicScores(entries));
        const bytes = new TextEncoder().encode(JSON.stringify(next, null, 2) + "\n");
        const response = await fetch(FILE, {
          method: "PUT", headers,
          body: JSON.stringify({
            message: "Actualiza el marcador de Burrito Feliz", branch: "scores",
            sha,
            content: btoa(String.fromCharCode(...bytes))
          })
        });
        if (response.ok) return reply(publicScores(next));
        if (![409, 422].includes(response.status)) break;
      }
    } catch {
      return reply({}, 503);
    }
    return reply({}, 503);
}
