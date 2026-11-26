// 네이버 블로그 최근 글 6개를 가져와서 index.html 의 "블로그 소식" 칸을 새로 채웁니다.
// 쓰는 법 (내홈페이지 폴더에서):  node scripts/fetch-blog.mjs
//
// 하는 일
// 1. 블로그 RSS(https://rss.blog.naver.com/yessamugi.xml)를 읽어요.
// 2. 최근 글 6개의 제목·날짜·주소·대표 사진을 꺼내요.
// 3. 대표 사진은 images/blog/ 에 내려받아요. (네이버 사진은 다른 사이트에서 바로 띄우면 안 보일 수 있어서)
// 4. index.html 의 <!-- BLOG:START --> 와 <!-- BLOG:END --> 사이를 새 글 목록으로 바꿔요.
// 가져오다 실패하면 index.html 은 건드리지 않고 그대로 둬요.

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BLOG_ID = "yessamugi";
const RSS_URL = `https://rss.blog.naver.com/${BLOG_ID}.xml`;
const BLOG_URL = `https://blog.naver.com/${BLOG_ID}`;
const COUNT = 6;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = path.join(ROOT, "index.html");
const THUMB_DIR = path.join(ROOT, "images", "blog");
const START = "<!-- BLOG:START -->";
const END = "<!-- BLOG:END -->";
const UA = "Mozilla/5.0 (compatible; yes-samugi-homepage/1.0)";

function pick(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  if (!m) return "";
  return m[1].replace(/^\s*<!\[CDATA\[/, "").replace(/\]\]>\s*$/, "").trim();
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// 한국 시간 기준 2026.11.25 모양
function formatDate(pubDate) {
  const d = new Date(pubDate);
  if (Number.isNaN(d.getTime())) return { text: "", iso: "" };
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
  const day = String(kst.getUTCDate()).padStart(2, "0");
  return { text: `${y}.${m}.${day}`, iso: `${y}-${m}-${day}` };
}

function parseItems(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1];
    const guid = pick(block, "guid") || pick(block, "link").split("?")[0];
    const postId = (guid.match(/(\d+)\/?$/) || [])[1];
    if (!postId) continue;
    const desc = pick(block, "description");
    const img = (desc.match(/<img[^>]+src="([^"]+)"/) || [])[1] || "";
    items.push({
      postId,
      url: `${BLOG_URL}/${postId}`,
      title: decodeEntities(pick(block, "title")),
      date: formatDate(pick(block, "pubDate")),
      img: decodeEntities(img),
    });
  }
  return items;
}

async function download(url, file) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (!type.startsWith("image/")) throw new Error(`사진이 아님 (${type})`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

// 조금 더 큰 사진(type=w2)을 먼저 받아 보고, 안 되면 RSS에 있던 크기 그대로 받아요.
async function saveThumb(item) {
  if (!item.img) return null;
  const name = `${item.postId}.jpg`;
  const file = path.join(THUMB_DIR, name);
  if (existsSync(file)) return `images/blog/${name}`;
  const base = item.img.split("?")[0];
  for (const url of [`${base}?type=w2`, item.img]) {
    try {
      await download(url, file);
      return `images/blog/${name}`;
    } catch (e) {
      console.warn(`  사진 받기 실패 (${url}): ${e.message}`);
    }
  }
  return null;
}

function renderList(posts) {
  const cards = posts.map((p) => {
    const thumb = p.thumb
      ? `<img src="${p.thumb}" alt="" loading="lazy" width="400" height="250">`
      : `<span class="news-nothumb" aria-hidden="true"></span>`;
    return `        <li>
          <a class="news-item" href="${escapeHtml(p.url)}" target="_blank" rel="noopener">
            <span class="news-thumb">${thumb}</span>
            <span class="news-text">
              <span class="news-title">${escapeHtml(p.title)}</span>
              <time datetime="${p.date.iso}">${p.date.text}</time>
            </span>
          </a>
        </li>`;
  });
  return `${START}
      <ul class="news-list">
${cards.join("\n")}
      </ul>
      ${END}`;
}

async function main() {
  console.log(`블로그 글 가져오는 중: ${RSS_URL}`);
  const res = await fetch(RSS_URL, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`RSS를 읽지 못했어요 (${res.status})`);
  const items = parseItems(await res.text()).slice(0, COUNT);
  if (items.length === 0) throw new Error("RSS에 글이 없어요");

  await mkdir(THUMB_DIR, { recursive: true });
  const posts = [];
  for (const item of items) {
    posts.push({ ...item, thumb: await saveThumb(item) });
    console.log(`  ${item.date.text}  ${item.title}`);
  }

  // 목록에서 빠진 옛 글 사진은 지워요.
  const keep = new Set(posts.filter((p) => p.thumb).map((p) => `${p.postId}.jpg`));
  for (const f of await readdir(THUMB_DIR)) {
    if (f.endsWith(".jpg") && !keep.has(f)) await unlink(path.join(THUMB_DIR, f));
  }

  const html = await readFile(INDEX, "utf8");
  const s = html.indexOf(START);
  const e = html.indexOf(END);
  if (s < 0 || e < s) throw new Error("index.html 에서 BLOG:START / BLOG:END 표시를 찾지 못했어요");
  const next = html.slice(0, s) + renderList(posts) + html.slice(e + END.length);
  if (next === html) {
    console.log("바뀐 글이 없어요.");
  } else {
    await writeFile(INDEX, next, "utf8");
    console.log(`index.html 에 글 ${posts.length}개를 넣었어요.`);
  }
}

main().catch((err) => {
  console.error(`실패: ${err.message}`);
  process.exit(1);
});
