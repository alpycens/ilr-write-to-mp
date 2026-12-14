// Builds mps.json (all sitting MPs with their parliamentary email) from the UK Parliament Members API.
// Runs on GitHub Actions (Node 20+, built-in fetch). Usage: node scripts/update-mps.mjs
import { writeFile } from "node:fs/promises";

const BASE = "https://members-api.parliament.uk/api";
const PAGE = 20, PARALLEL = 4;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJSON(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error("HTTP " + r.status + " " + url);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1500 * i);
    }
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const first = await getJSON(`${BASE}/Members/Search?House=1&IsCurrentMember=true&take=${PAGE}&skip=0`);
const total = first.totalResults;
const skips = []; for (let s = PAGE; s < total; s += PAGE) skips.push(s);
const pages = [first, ...await pool(skips, PARALLEL, s => getJSON(`${BASE}/Members/Search?House=1&IsCurrentMember=true&take=${PAGE}&skip=${s}`))];
const members = pages.flatMap(p => (p.items || []).map(i => i.value));

const mps = await pool(members, PARALLEL, async v => {
  let email = "";
  try {
    const arr = (await getJSON(`${BASE}/Members/${v.id}/Contact`)).value || [];
    const pick = arr.find(x => x.typeId === 1 && x.email) || arr.find(x => x.email);
    email = pick ? pick.email.trim() : "";
  } catch (e) { console.warn("no contact for", v.id, e.message); }
  return {
    id: v.id,
    name: v.nameDisplayAs,
    party: v.latestParty ? v.latestParty.name : "",
    constituency: v.latestHouseMembership ? v.latestHouseMembership.membershipFrom : "",
    thumb: v.thumbnailUrl || `${BASE}/Members/${v.id}/Thumbnail`,
    email
  };
});

mps.sort((a, b) => a.constituency.localeCompare(b.constituency));
if (mps.length < 600) throw new Error("Only " + mps.length + " MPs fetched - not overwriting mps.json");
await writeFile("mps.json", JSON.stringify({ updated: new Date().toISOString(), count: mps.length, mps }, null, 1));
console.log("Wrote", mps.length, "MPs,", mps.filter(m => m.email).length, "with email");
