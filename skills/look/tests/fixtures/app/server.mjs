#!/usr/bin/env node
// The fixture app the look browser suite walks: a clean page, a console
// error, a request answering 500, a layout that changes below 600 px, a
// declared 404, and a page whose content never arrives.
//
//   node server.mjs [port]   prints "fixture app listening on http://127.0.0.1:<port>"

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const layout = (title, body, script = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  body { font: 16px system-ui, sans-serif; margin: 0; padding: 24px; }
  .wide { display: block; } .narrow { display: none; }
  @media (max-width: 600px) { .wide { display: none; } .narrow { display: block; } }
  nav a { margin-right: 16px; }
</style></head>
<body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;

const PAGES = {
  "/": layout("Shop", `<h1>Shop</h1><p id="cart">Cart: 2 items, total 40,00 KM</p>`),
  "/console": layout("Console", `<h1>Cart</h1>`, `console.error("Cart total is NaN");`),
  "/broken": layout(
    "Broken",
    `<h1>Orders</h1><p id="status">Loading</p>`,
    `fetch("/api/cart").then(r => { document.getElementById("status").textContent = "Status " + r.status; document.body.insertAdjacentHTML("beforeend", "<p id=loaded>done</p>"); });`,
  ),
  "/narrow": layout(
    "Navigation",
    `<nav class="wide"><a href="/">Shop</a><a href="/orders">Orders</a><a href="/account">Account</a></nav><button class="narrow">Menu</button><h1>Navigation</h1>`,
  ),
  "/missing": layout(
    "Missing",
    `<h1>Product</h1><p id="status">Loading</p>`,
    `fetch("/api/products/999").then(r => { document.getElementById("status").textContent = r.status === 404 ? "This product is gone. Back to the shop." : "Found"; document.body.insertAdjacentHTML("beforeend", "<p id=loaded>done</p>"); });`,
  ),
  "/slow": layout("Slow", `<h1>Waiting for results</h1>`),
};

export function startFixtureServer(port = 0) {
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path === "/api/cart") return res.writeHead(500, { "content-type": "application/json" }).end('{"error":"cart service down"}');
    if (path === "/api/products/999") return res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
    if (path === "/favicon.ico") return res.writeHead(204).end();
    const page = PAGES[path];
    if (!page) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  return new Promise((done) => {
    server.listen(port, "127.0.0.1", () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      done({ url, close: () => new Promise((closed) => server.close(closed)) });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { url } = await startFixtureServer(Number(process.argv[2] ?? 0));
  console.log(`fixture app listening on ${url}`);
}
