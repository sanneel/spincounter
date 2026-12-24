# Search engines

The site is built for `https://spincounter.pro` in English, Georgian and Russian. The address is `SITE` in `seo.mjs`.

## What is there
- 12 pages, 4 in each language: home, CS2 1v1, skin packs and FACEIT levels. English has no prefix, the others start with `/ka` and `/ru`. The English home page is the lobby itself.
- The 5v5, the bracket and checking a result are parts of the home page. In English they are questions in the FAQ of the lobby (`public/index.html`).
- The server writes the pages as plain HTML (`seo.mjs`), so they need no JavaScript. The texts are in `seo/en.mjs`, `seo/ka.mjs` and `seo/ru.mjs`.
- Pack prices, chances, the wheel, the commission and the testing notice come from the running site. They cannot go out of date.
- Each page has its own title, description, canonical address, language links, preview picture (`public/og.jpg`) and structured data.
- `/robots.txt` and `/sitemap.xml` are made from the same list of pages.
- Only `spincounter.pro` can be indexed. A site running under any other address answers with `noindex`, and `www` or `onrender.com` addresses lead to the domain once it is set.
- `/wallet` and `/cups` are never indexed. `robots.txt` does not mention `/admin`, because that would give it away.

## When you have the domain
1. In Render, add `spincounter.pro` and `www.spincounter.pro` under Custom Domains and set the DNS records it shows.
2. Set `APP_ORIGIN=https://spincounter.pro` in the Render dashboard and deploy. This opens the site to search engines. Everyone has to sign in again, because sign-ins belong to one address.
3. Move to a paid plan. The free one sleeps, and a slow first answer hurts both players and rankings.
4. Set `DEMO_MATCHES=off`. Otherwise visitors from Google see made-up players and results.
5. Check that `https://spincounter.pro/robots.txt` and `/sitemap.xml` open and that the old address leads to the new one.
6. Add the domain to [Google Search Console](https://search.google.com/search-console), [Bing Webmaster Tools](https://www.bing.com/webmasters) and [Yandex Webmaster](https://webmaster.yandex.com). Prove it is yours with a DNS record, then send `https://spincounter.pro/sitemap.xml` in each. Yandex matters for the Russian pages.
7. In Search Console, ask for indexing of `/`, `/ka`, `/ru` and the 1v1 page in each language.

## Afterwards
- Links from other sites decide most of the ranking. Good places: your Discord, Steam group, YouTube descriptions, Georgian gaming groups, streamers who play a match on the site. Do not buy links.
- Look at Search Console once a month. A page with many views and few clicks needs a better title. A search you did not expect is an idea for the next guide.
- FACEIT level steps can change. The guide says when they were checked; update the table and `article` date in all three languages together.
- Real money needs a licence and age checks in most countries, and Google Ads has its own rules for gambling. Check both before you target a country.

## Adding a page
Add one only when people search for something the four pages do not answer. A few full pages do better than many short ones.
1. Add its address to `PATHS` and its picture to `ART` in `seo.mjs`.
2. Add the text under the same key in all three files in `seo/`. Titles stay under 65 characters, descriptions between 100 and 175.
3. The menu and the footer link to it by themselves.
4. Run `node --test seo.test.mjs`. It checks titles, descriptions, languages, links and pictures, and it knows the number of pages.
