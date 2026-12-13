# Secret Santa

Draw names, text everyone a private sealed letter, and share wish lists.

How an exchange runs, all from the organizer's phone:

1. **Add everyone:** name and mobile number.
2. **Keep pairs apart (optional):** couples or housemates won't draw each other.
3. **Text wish-list invites:** each tap opens Messages with that person's private link typed in. They add gift ideas and tap the things they're into. The organizer page shows who has started.
4. **Draw names:** the matches are made and kept on the server. Nobody sees them, the organizer included.
5. **Text everyone their letter:** same link as the invite. Opening it shows a wax-sealed letter from Santa naming who they're shopping for, plus that person's wish list.

After the draw, everyone can keep adding to their own list. Their Santa sees the changes, and new ideas get a "New" tag. Santas can also ask their person a question anonymously.

## Ready for the public

This version is set up for strangers to use, not just your family:

- **Delete this exchange:** a button at the bottom of the organizer page erases everything right away.
- **Automatic cleanup:** a scheduled function (`netlify/functions/cleanup.mjs`) runs once a day. It erases phone numbers 30 days after the exchange day and deletes exchanges and lists after a year with no visits.
- **Privacy page** at `/privacy`, linked from every page. To show an email address there, fill in `SITE.contact` near the top of `public/app.js`.
- **Limits:** one visitor can start 5 exchanges an hour and 15 a day. Visitors are counted by a scrambled fingerprint that's kept for one day.
- **Search engines** can list the start page and privacy page. Private pages (`/o/`, `/p/`) and the API stay hidden.
- **Link previews:** texted links show a card with the sealed envelope (`public/og.jpg`). Bookmarks saved to a phone's home screen use the wax seal icon.
- **Previews never touch real data:** Deploy Previews and branch deploys use a separate test store (`secret-santa-preview`), so trying out a change can't affect a real exchange.

## Wish lists for everyone

Wish lists work on their own too, not just inside a Secret Santa:

- **Claiming:** anyone looking at someone else's list can tap **I'm getting this** so nobody doubles up. Others just see "Claimed." The list's owner never sees claims, not even by opening their own share link on the same phone.
- **During the exchange:** only your Santa sees your list, and they can claim from it.
- **After the exchange:** the morning after the exchange day, everyone's lists open to the whole group (an **Everyone** tab), so they work as everyday Christmas lists. Organizers can open them sooner from the organizer page and text everyone that they're open.
- **Share links:** every list has a **Share your list** section. Text or copy the link to anyone, inside the group or not.
- **Standalone lists:** "Just want a wish list?" on the start page makes a list with no exchange at all. The owner gets a private edit page (`/l/...`), and the share link (`/s/...`) goes to everyone else.
- **Keeping data:** phone numbers are erased 30 days after the exchange day. Lists and exchanges are deleted after a year with no visits, or whenever the organizer or list owner deletes them.

## Put it online (free, about 15 minutes, on a computer)

1. **Make a GitHub account** at github.com if you don't have one.
2. **Create a repository:** click **New**, name it `secret-santa`, choose **Private**, and click **Create repository**.
3. **Upload the files:** on the new repository page, click **uploading an existing file**. Open this folder, select **everything inside it** (`lib`, `netlify`, `public`, `demo`, `scripts`, `netlify.toml`, `package.json`, `package-lock.json`, `README.md`), drag that in, then click **Commit changes**. Don't drag the folder itself. Afterward, `netlify.toml` must show on the repository's front page. If you only see a single folder there, the upload went in one level too deep.
4. **Make a Netlify account** at netlify.com and choose **Sign up with GitHub**. The free plan is enough.
5. **Import the project:** in Netlify, choose **Add new project → Import an existing project → GitHub**, pick `secret-santa`, and click **Deploy**. Leave the build settings alone; `netlify.toml` already has them. Wait until the deploy says **Published**.
6. **Give it a nicer address (optional):** in the project's settings, change the project name, for example `richelieu-santa`, to get `richelieu-santa.netlify.app`.
7. **Check it:** open `your-site.netlify.app/api/me`. It should say `{"error":"This link is missing its key."}`, which means the server part is running. "Page not found" means it isn't.
8. **Start your exchange:** open the site on your phone, fill in **Start a gift exchange**, and bookmark the organizer page it takes you to. Use your main `.netlify.app` address. Ignore any address that starts with `agent-`; those are previews from Netlify's AI helper.

Already comfortable with a terminal? From this folder run `npm install`, then `npx netlify-cli deploy --prod`.

## Changing things later

If you upload a changed file to GitHub, Netlify republishes the site within about a minute. The data people entered stays put.

- Words people see, the categories, budget presets and themes: `public/app.js` (lists are near the top).
- Colors and fonts: the top of `public/styles.css`.
- Draw rules: `lib/draw.mjs`. Server logic: `lib/core.mjs`.

## Try it on your own computer

```
npm install
npm test        # 30 checks: the draw rules, secrecy, wish lists, notes
npm run dev     # opens a local copy at http://localhost:8888
```

`npm run build:demo` builds `demo/dist/index.html`, a one-file preview with a pretend family.

## How the pieces fit

```
public/            the site: index.html, styles.css, app.js
netlify/functions/ api.mjs, which handles every /api/* request
lib/core.mjs       the rules for exchanges, people, wish lists and notes
lib/draw.mjs       the name draw
netlify.toml       Netlify settings
```

Data is stored in Netlify Blobs, the free database built into Netlify, in a store named `secret-santa`. Links look like `/o/<organizer key>` and `/p/<person key>`. The keys are long random codes. The organizer key is stored only as a fingerprint. Person keys are kept so the organizer page can build each person's text.
