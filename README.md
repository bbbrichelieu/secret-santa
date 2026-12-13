# Secret Santa

This site draws names for a Secret Santa, lets the organizer text each person a private sealed letter, and gives everyone a wish list they can share.

## How an exchange runs

The organizer does everything from their phone. First, they add each person's name and mobile number. If some people shouldn't draw each other, such as couples or housemates, the organizer can keep those pairs apart.

Next, the organizer texts everyone a wish-list invite. Each tap opens Messages with that person's private link already typed in. People use the link to add gift ideas and tap the things they're into, and the organizer page shows who has started a list.

When the organizer draws names, the matches are made and kept on the server, and nobody sees them, including the organizer. The organizer then texts everyone their letter, which goes to the same link as the invite. Opening it shows a wax-sealed letter from Santa that names who they're shopping for, along with that person's wish list.

After the draw, everyone can keep adding to their own list. Their Santa sees the changes, and new ideas get a "New" tag. A Santa can also ask their person a question anonymously.

## Wish lists

Wish lists also work outside of a Secret Santa. Anyone looking at someone else's list can tap "I'm getting this" so that nobody buys the same gift twice. Other people only see that the idea is claimed, not who claimed it. The list's owner never sees claims, even if they open their own share link on the same phone.

During an exchange, only your Santa sees your list, and they can claim ideas from it. On the morning after the exchange day, everyone's lists open to the whole group in an Everyone tab, so they work as regular Christmas lists. The organizer can also open the lists sooner and text everyone that they're open.

Every list has a share link that its owner can text or copy to anyone, whether or not they're in the exchange. People can also make a list without an exchange by using "Just want a wish list?" on the start page. The owner gets a private edit page at `/l/...`, and the share link at `/s/...` is the one to send to everyone else.

## Keeping data and staying safe

Phone numbers are erased 30 days after the exchange day. Exchanges and lists are deleted after a year with no visits, or sooner if the organizer or the list's owner deletes them. A scheduled function in `netlify/functions/cleanup.mjs` handles this once a day.

The organizer can delete an exchange at any time with the button at the bottom of the organizer page, which erases everything right away. A privacy page at `/privacy` is linked from every page. To show an email address on it, fill in `SITE.contact` near the top of `public/app.js`.

One visitor can start 5 exchanges or lists an hour and 15 a day. Visitors are counted by a scrambled fingerprint that is kept for one day. Search engines can list the start page and the privacy page, but private pages and the server routes stay hidden.

Texted links show a card with the sealed envelope, which comes from `public/og.jpg`. Bookmarks saved to a phone's home screen use the wax seal icon.

Netlify's Deploy Previews and branch deploys use a separate test store called `secret-santa-preview`, so trying out a change can't affect a real exchange.

## Putting it online

This takes about 15 minutes on a computer and uses free accounts.

1. Make a GitHub account at github.com if you don't have one.
2. Click **New** to create a repository. Name it `secret-santa`, choose **Private**, and click **Create repository**.
3. On the new repository page, click **uploading an existing file**. Open this folder, select everything inside it, and drag that selection onto the page. Don't drag the folder itself. Then click **Commit changes**. Afterward, `netlify.toml` should appear on the repository's front page. If you only see a single folder there, the upload went in one level too deep.
4. Make a Netlify account at netlify.com and choose **Sign up with GitHub**. The free plan is enough.
5. In Netlify, choose **Add new project**, then **Import an existing project**, then **GitHub**. Pick `secret-santa` and click **Deploy**. Leave the build settings alone, because `netlify.toml` already has them. Wait until the deploy says **Published**.
6. If you want a nicer address, change the project name in the project's settings. For example, the name `richelieu-santa` gives you `richelieu-santa.netlify.app`.
7. Open `your-site.netlify.app/api/me` to check the server. It should say `{"error":"This link is missing its key."}`. If it says "Page not found," the server part isn't running.
8. Open the site on your phone, fill in **Start a gift exchange**, and bookmark the organizer page it takes you to. Use your main `.netlify.app` address, and ignore any address that starts with `agent-`, because those are previews made by Netlify's AI helper.

If you're comfortable with a terminal, you can instead run `npm install` and then `npx netlify-cli deploy --prod` from this folder.

## Changing things later

When you upload a changed file to GitHub, Netlify republishes the site within about a minute, and the data people entered stays in place. The words people see, the gift categories, the budget presets and the themes are in `public/app.js`, with the lists near the top. The colors and fonts are at the top of `public/styles.css`. The draw rules are in `lib/draw.mjs`, and the rest of the server logic is in `lib/core.mjs`.

## Trying it on your own computer

```
npm install
npm test        # 30 checks of the draw rules, secrecy, wish lists and notes
npm run dev     # opens a local copy at http://localhost:8888
```

Running `npm run build:demo` builds `demo/dist/index.html`, a one-file preview with a pretend family.

## How the pieces fit

```
public/            the site: index.html, styles.css, app.js
netlify/functions/ api.mjs handles every /api/* request; cleanup.mjs runs daily
lib/core.mjs       the rules for exchanges, people, wish lists and notes
lib/draw.mjs       the name draw
netlify.toml       Netlify settings
```

Data is stored in Netlify Blobs, the free database built into Netlify, in a store named `secret-santa`. Links look like `/o/<organizer key>`, `/p/<person key>`, `/l/<list owner key>` and `/s/<share key>`. Each key is a long random code. The organizer key and list owner keys are stored only as fingerprints. Person keys and share keys are kept so the site can build each person's text and each list's share link.
