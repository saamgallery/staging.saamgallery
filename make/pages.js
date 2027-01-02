#!/usr/bin/env node
/* ============================================================
 *  pages.js — one real HTML file per public route, for search.
 *
 *  The site is a single page: GitHub Pages serves 404.html for
 *  /<artist> and /<artist>/<work>, the router then opens the right
 *  view. That works for people, but the answer carries HTTP 404,
 *  so search engines treat every artist and work as "not found"
 *  and only the home page can be indexed.
 *
 *  This script runs after the page is composed (stg and prd). It
 *  reads the same catalogue the browser reads, works out the same
 *  slugs, and writes a copy of index.html for every public route,
 *  each with its own <title>, description, canonical link, Open
 *  Graph tags and JSON-LD. GitHub Pages then answers those paths
 *  with 200 and the router takes over exactly as before. It also
 *  adds the home page's canonical link and JSON-LD, and (prd only)
 *  writes sitemap.xml.
 *
 *  Plain Node, no packages: node is on every GitHub runner.
 *
 *    node make/pages.js <dist> <site-url> <env> [--sitemap] [--fixture file.json]
 *
 *  If the catalogue can't be fetched the build still succeeds and
 *  the site works as it did before (404 fallback); a warning says so.
 *
 *  KEEP IN STEP WITH ui/layout.js: slugify(), slugsFor(), the
 *  reserved route names and the two catalogue queries.
 * ============================================================ */

"use strict";
var fs = require("fs");
var path = require("path");

var args = process.argv.slice(2);
var DIST = args[0], SITE = String(args[1] || "").replace(/\/+$/, ""), ENV = Number(args[2]);
var SITEMAP = args.indexOf("--sitemap") >= 0;
var fixtureAt = args.indexOf("--fixture");
var FIXTURE = fixtureAt >= 0 ? args[fixtureAt + 1] : null;

if (!DIST || !SITE || !(ENV === 0 || ENV === 1)) {
    console.error("usage: node make/pages.js <dist> <site-url> <env 0|1> [--sitemap] [--fixture file.json]");
    process.exit(2);
}

var HOME_TITLE = "SAAM — a gallery held together";
var HOME_DESC = "SAAM is a curated virtual gallery from Cape Town, where artists exhibit and sell their work directly to collectors.";
var INSTAGRAM = "https://www.instagram.com/saam_artgallery/";
var EMAIL = "hello@saam.gallery";

/* The info pages, with what each is. Studio and admin are left out:
   they are sign-in screens, not pages to find in search. */
var STATIC_ROUTES = [
    { slug: "pricing", title: "Pricing for artists — SAAM",
      desc: "Two ways for an artist to join the wall at SAAM, a curated virtual gallery from Cape Town, and what each costs." },
    { slug: "apply", title: "Apply to exhibit — SAAM",
      desc: "Artists can apply to exhibit and sell their work at SAAM, a curated virtual gallery from Cape Town." },
    { slug: "terms", title: "Terms and conditions — SAAM",
      desc: "The terms for buying art and using the SAAM gallery website." },
    { slug: "artist-terms", title: "Artist terms — SAAM",
      desc: "The agreement between SAAM and every artist who exhibits in the gallery." }
];
var RESERVED = ["studio", "pricing", "apply", "terms", "artist-terms", "admin"];

/* ---- the same slugs as ui/layout.js ---- */
function slugify(text) {
    return String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "untitled";
}
function slugsFor(rows, label, taken) {
    var seen = {}, out = {};
    (taken || []).forEach(function (s) { seen[s] = true; });
    rows.slice().sort(function (a, b) { return a.id - b.id; }).forEach(function (row) {
        var base = slugify(label(row)), slug = base, n = 2;
        while (seen[slug]) slug = base + "-" + n++;
        seen[slug] = true;
        out[row.id] = slug;
    });
    return out;
}

/* ---- the catalogue, read as the browser reads it ---- */
function supabaseConfig() {
    var src = fs.readFileSync(path.join(__dirname, "..", "ui", "layout.js"), "utf8");
    var url = (src.match(/var SUPABASE_URL = "([^"]+)"/) || [])[1];
    var key = (src.match(/var SUPABASE_KEY = "([^"]+)"/) || [])[1];
    if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_KEY not found in ui/layout.js");
    return { url: url, key: key };
}

function loadCatalogue() {
    if (FIXTURE) return Promise.resolve(JSON.parse(fs.readFileSync(FIXTURE, "utf8")));
    var cfg = supabaseConfig();
    function get(q) {
        return fetch(cfg.url + "/rest/v1/" + q, { headers: { "apikey": cfg.key } }).then(function (res) {
            if (!res.ok) throw new Error(q.split("?")[0] + " " + res.status);
            return res.json();
        });
    }
    return Promise.all([
        get("artists?select=id,name,medium,based,instagram,short,bio&env=eq." + ENV + "&order=id"),
        get("works?select=id,artist_id,title,year,medium,size,price,available,sell_original,sell_prints,print_price,prints_available,image&env=eq." + ENV + "&order=id")
    ]).then(function (r) { return { artists: r[0], works: r[1], storage: cfg.url + "/storage/v1/object/public/artworks/" }; });
}

/* ---- writing ---- */
function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function clip(s, n) {
    s = String(s || "").replace(/\s+/g, " ").trim();
    return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
}
function rand(n) { return "R " + Number(n).toLocaleString("en-ZA").replace(/[,\s]/g, " "); }
function ldScript(obj) {
    return '<script type="application/ld+json">' +
        JSON.stringify(obj).replace(/</g, "\\u003c") + "</script>";
}

/* Swap the home page's head tags for a route's own. Every tag it
   touches is in ui/layout.html; a missing one fails the build so a
   layout change can't silently ship pages with the home title. */
function page(template, o) {
    var html = template;
    function swap(re, to, what) {
        if (!re.test(html)) throw new Error("pages.js: " + what + " not found in 404.html");
        html = html.replace(re, to);
    }
    swap(/<title>[^<]*<\/title>/, "<title>" + esc(o.title) + "</title>", "<title>");
    swap(/(<meta name="description" content=")[^"]*(">)/, "$1" + esc(o.desc) + "$2", "meta description");
    swap(/(<meta property="og:title" content=")[^"]*(">)/, "$1" + esc(o.title) + "$2", "og:title");
    swap(/(<meta property="og:description" content=")[^"]*(">)/, "$1" + esc(o.desc) + "$2", "og:description");
    swap(/(<meta property="og:type" content=")[^"]*(">)/, "$1" + (o.ogType || "website") + "$2", "og:type");
    if (o.image) {
        swap(/(<meta property="og:image" content=")[^"]*(">)/, "$1" + esc(o.image) + "$2", "og:image");
        html = html.replace(/\s*<meta property="og:image:(width|height)" content="[^"]*">/g, "");
        html = html.replace(/(<meta property="og:image:alt" content=")[^"]*(">)/, "$1" + esc(o.imageAlt || o.title) + "$2");
    }
    var extra = '<link rel="canonical" href="' + esc(o.url) + '">\n    ' +
        '<meta property="og:url" content="' + esc(o.url) + '">\n    ' +
        '<meta property="og:site_name" content="SAAM">' +
        (o.ld || []).map(function (x) { return "\n    " + ldScript(x); }).join("");
    swap(/(<meta name="twitter:card"[^>]*>)/, "$1\n    " + extra, "twitter:card");
    return html;
}

function write(rel, html) {
    var file = path.join(DIST, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
}

function main(cat) {
    // 404.html is the untouched copy finish_html made, so a second run
    // starts clean instead of stacking tags on an already-written index.html.
    var template = fs.readFileSync(path.join(DIST, "404.html"), "utf8");
    var artists = cat.artists || [], works = cat.works || [];
    var storage = cat.storage || "";
    var org = { "@type": "Organization", "@id": SITE + "/#saam", "name": "SAAM", "url": SITE + "/",
        "logo": SITE + "/img/apple-touch-icon.png", "email": EMAIL, "sameAs": [INSTAGRAM],
        "address": { "@type": "PostalAddress", "addressLocality": "Cape Town", "addressCountry": "ZA" } };
    var urls = [SITE + "/"];

    function crumbs(list) {
        return { "@context": "https://schema.org", "@type": "BreadcrumbList",
            "itemListElement": list.map(function (c, i) {
                return { "@type": "ListItem", "position": i + 1, "name": c[0], "item": c[1] };
            }) };
    }

    /* Home: canonical + who the gallery is. Written over index.html
       only; 404.html keeps the plain head. */
    write("index.html", page(template, {
        title: HOME_TITLE, desc: HOME_DESC, url: SITE + "/",
        ld: [Object.assign({ "@context": "https://schema.org" }, org),
             { "@context": "https://schema.org", "@type": "WebSite", "name": "SAAM", "url": SITE + "/",
               "publisher": { "@id": SITE + "/#saam" } }]
    }));

    STATIC_ROUTES.forEach(function (r) {
        var url = SITE + "/" + r.slug;
        write(r.slug + ".html", page(template, { title: r.title, desc: r.desc, url: url,
            ld: [crumbs([["SAAM", SITE + "/"], [r.title.replace(/ — SAAM$/, ""), url]])] }));
        urls.push(url);
    });

    var aSlugs = slugsFor(artists, function (a) { return a.name; }, RESERVED);
    var nArtists = 0, nWorks = 0;
    artists.forEach(function (a) {
        var own = works.filter(function (w) { return w.artist_id === a.id; });
        if (!own.length) return;               // not on the roster yet, as in rosterArtists()
        var aSlug = aSlugs[a.id], aUrl = SITE + "/" + aSlug;
        var first = own.filter(function (w) { return w.image; })[0];
        var aDesc = a.short ? clip(a.short, 155)
            : clip("Original artworks by " + a.name + (a.based ? ", " + a.based : "") +
                   ", at SAAM, a curated virtual gallery from Cape Town.", 155);
        var person = { "@type": "Person", "name": a.name, "url": aUrl };
        if (a.instagram) person.sameAs = ["https://www.instagram.com/" + String(a.instagram).replace(/^@/, "") + "/"];
        if (a.based) person.homeLocation = { "@type": "Place", "name": a.based };
        if (a.bio) person.description = clip(a.bio, 300);
        var aHtml = page(template, {
            title: a.name + " — SAAM", desc: aDesc, url: aUrl, ogType: "profile",
            image: first ? storage + first.image : null, imageAlt: first ? first.title + " by " + a.name : null,
            ld: [{ "@context": "https://schema.org", "@type": "ProfilePage", "url": aUrl, "mainEntity": person },
                 crumbs([["SAAM", SITE + "/"], [a.name, aUrl]])]
        });
        // Both forms, so /<artist> loads whether Pages picks the file or the folder.
        write(aSlug + ".html", aHtml);
        write(aSlug + "/index.html", aHtml);
        urls.push(aUrl);
        nArtists++;

        var wSlugs = slugsFor(own, function (w) { return w.title; });
        own.forEach(function (w) {
            var wUrl = aUrl + "/" + wSlugs[w.id];
            var original = w.sell_original && w.available && w.price > 0;
            var prints = w.sell_prints && w.prints_available > 0 && w.print_price > 0;
            var bits = [w.title + " by " + a.name + (w.year ? ", " + w.year : "") + "."];
            if (w.medium || w.size) bits.push([w.medium, w.size].filter(Boolean).join(", ") + ".");
            if (original) bits.push("Original " + rand(w.price) + ".");
            if (prints) bits.push("Prints " + rand(w.print_price) + ".");
            if (!original && !prints) bits.push("At SAAM, Cape Town.");
            var art = { "@context": "https://schema.org", "@type": "VisualArtwork", "name": w.title,
                "url": wUrl, "creator": { "@type": "Person", "name": a.name, "url": aUrl } };
            if (w.image) art.image = storage + w.image;
            if (w.medium) art.artMedium = w.medium;
            if (w.year) art.dateCreated = String(w.year);
            if (w.size) art.size = w.size;
            var offers = [];
            if (original) offers.push({ "@type": "Offer", "name": "Original", "price": w.price, "priceCurrency": "ZAR",
                "availability": "https://schema.org/InStock", "url": wUrl, "seller": { "@id": SITE + "/#saam" } });
            if (prints) offers.push({ "@type": "Offer", "name": "Print", "price": w.print_price, "priceCurrency": "ZAR",
                "availability": "https://schema.org/InStock", "url": wUrl, "seller": { "@id": SITE + "/#saam" } });
            if (offers.length && art.image) {
                // Product too, so a work for sale can show its price in search.
                art["@type"] = ["VisualArtwork", "Product"];
                art.brand = { "@type": "Brand", "name": a.name };
                art.offers = offers.length === 1 ? offers[0] : offers;
            }
            write(aSlug + "/" + wSlugs[w.id] + ".html", page(template, {
                title: w.title + " — " + a.name + " — SAAM", desc: clip(bits.join(" "), 160), url: wUrl,
                image: w.image ? storage + w.image : null, imageAlt: w.title + " by " + a.name,
                ld: [art, crumbs([["SAAM", SITE + "/"], [a.name, aUrl], [w.title, wUrl]])]
            }));
            urls.push(wUrl);
            nWorks++;
        });
    });

    if (SITEMAP) {
        var xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
            urls.map(function (u) { return "  <url><loc>" + esc(u) + "</loc></url>"; }).join("\n") +
            "\n</urlset>\n";
        fs.writeFileSync(path.join(DIST, "sitemap.xml"), xml);
    }
    console.log("pages: home, " + STATIC_ROUTES.length + " info pages, " + nArtists + " artists, " +
        nWorks + " works" + (SITEMAP ? ", sitemap.xml (" + urls.length + " URLs)" : ""));
}

loadCatalogue().then(main, function (err) {
    console.warn("pages: WARNING catalogue not fetched (" + err.message + "); artist and work pages not written, site falls back to 404.html");
    return main({ artists: [], works: [] });
}).catch(function (err) {
    console.error(err.message || err);
    process.exit(1);
});
