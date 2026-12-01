# ChatApp — lightweight WhatsApp-style chat PWA

Vanilla HTML + CSS + JavaScript. No build step, no frameworks.
Uses **Firebase Authentication** (accounts) and **Cloud Firestore** (real-time messages), both on the free plan.

## What's inside

```
index.html            the page (login, chat list, chat screen)
styles.css            all colours and styling (edit colours at the top)
app.js                all the app logic, commented
firebase-config.js    <-- PASTE YOUR FIREBASE KEYS HERE (and set the app name)
manifest.json         PWA info (name, icons, theme colour)
sw.js                 service worker (installable + fast + works offline)
firestore.rules       security rules to paste into Firebase
icons/                app icons (192, 512, maskable, iPhone, favicon)
```

## Features

- Username + password accounts, log in / log out, editable profile name
- Create group chats, join with a 6-letter code or an invite link
- Real-time text messages showing sender and time
- Typing indicator, online status, delete your own messages, dark mode
- Installable on Android and iPhone (Add to Home Screen), works offline for reading old chats

---

## YOUR TASKS (do these in order)

### Task 1 — Create a Firebase project
1. Go to **https://console.firebase.google.com** and sign in with a Google account.
2. Click **Create a project** (or **Add project**).
3. Type a project name, e.g. `my-chat-app`, then click **Continue**.
4. Turn **Google Analytics OFF** (not needed), then click **Create project**. Wait, then click **Continue**.

### Task 2 — Get your keys and paste them into the code
1. On the project home page, click the **Web** icon, which looks like `</>`.
2. Type an app nickname (e.g. `chat-web`). Leave "Firebase Hosting" **unticked**. Click **Register app**.
3. You'll see a block called `firebaseConfig`. Keep this page open.
4. On your computer, unzip the project and open **`firebase-config.js`** in Notepad (or any editor).
5. Copy each value into the matching line between the quotes: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`. Save the file.
   - Lost the page? Click the **gear icon > Project settings > General**, scroll to **Your apps**.

### Task 3 — Turn on Firestore Database
1. In the left menu click **Build > Firestore Database**, then **Create database**.
2. Choose a location close to your users (it **cannot be changed later**). Click **Next**.
3. Choose **Start in production mode**, then click **Create**.

### Task 4 — Turn on Authentication (Email/Password)
1. Left menu: **Build > Authentication**, then **Get started**.
2. Open the **Sign-in method** tab and click **Email/Password**.
3. Switch on the first toggle (**Enable**). Leave "Email link" off. Click **Save**.

> The app turns a username like `kwame` into the hidden email `kwame@chatapp.app`. Users never type an email.

### Task 5 — Add the security rules
1. Go to **Firestore Database > Rules** tab.
2. Delete everything in the box.
3. Open **`firestore.rules`** from this project, copy all of it, and paste it in.
4. Click **Publish**.

(Do not use "test mode" rules. They expire after 30 days and let anyone read your data. The rules provided work for testing and for real use with friends.)

### Task 6 — Try it on your computer (optional)
Service workers and logins need `http://localhost` or `https`. Double-clicking `index.html` will not work.
- With Python installed: open a terminal in the project folder, run `python -m http.server 8080`, then visit **http://localhost:8080**.
- Or skip this and go straight to Task 7.

### Task 7 — Put it online for free (pick ONE)

**Option A: Netlify (easiest, drag and drop)**
1. Go to **https://app.netlify.com/drop** and sign up (free).
2. Drag the **unzipped folder** (the one containing `index.html`) onto the page.
3. After a few seconds you get a link like `https://random-name.netlify.app`.
4. Optional: **Site configuration > Change site name** to get a nicer link.

**Option B: Vercel**
1. Go to **https://vercel.com** and sign up (free).
2. Click **Add New > Project**. Import a GitHub repo containing these files (upload the files to a new GitHub repo first), or use the Vercel CLI.
3. Framework preset: **Other**. Leave build command empty. Click **Deploy**.

**Option C: GitHub Pages**
1. Create a free account at **https://github.com**. Click **New repository**, name it, set it to **Public**, and create it.
2. Click **uploading an existing file**, drag in ALL files and the `icons` folder (so `index.html` is at the top level), then **Commit changes**.
3. Go to **Settings > Pages**. Under "Branch" choose **main** and **/ (root)**, then **Save**.
4. After about a minute your link is `https://YOUR-USERNAME.github.io/REPO-NAME/`.

If login says **"unauthorized domain"**: Firebase Console > **Authentication > Settings > Authorized domains > Add domain**, and add your site address (without `https://`).

### Task 8 — Test on phones with friends
1. Open your site link on your phone and **Create account**.
2. Tap the green **+**, then **Create a group**. Open the group, tap its name at the top, and copy the **code** or **Share invite link**.
3. Send the link or code to a friend. They open the site, create an account, and either tap the invite link or tap **+ > Join with a code**.
4. Chat. Try the typing indicator, tap a message of yours to delete it, and try dark mode (moon icon).
5. **Install it as an app:**
   - **Android (Chrome):** menu **⋮ > Install app** (or **Add to Home screen**).
   - **iPhone (must be Safari):** tap the **Share** button, then **Add to Home Screen**, then **Add**.

---

## Customising

**App name — change in 3 places:**
1. `firebase-config.js` → `APP_NAME`
2. `index.html` → `<title>` and `apple-mobile-web-app-title`
3. `manifest.json` → `name` and `short_name`

**Colours:**
- Open `styles.css`; the variables at the very top control everything (`--brand` is the green header, `--bubble-me` / `--bubble-them` are bubble colours, and so on). Dark mode has its own block just below.
- Also update the header colour in `index.html` (`<meta name="theme-color">`) and in `manifest.json` (`theme_color`, `background_color`) so the phone's status bar matches.

**Icons:** replace the PNG files in `icons/` with your own (same file names and sizes).

**Updating the live site later:** re-upload the changed files. If phones still show the old version, change `VERSION = "v1"` to `"v2"` in `sw.js` before uploading.

## Good to know

- Online status is a "heartbeat" every 30 seconds; a user counts as online if seen in the last 90 seconds. If a phone's clock is very wrong, status may look off.
- Deleting a message shows "This message was deleted" for everyone.
- Only the latest 100 messages of a chat load, to stay fast and cheap.
- The free Firebase plan is plenty for a group of friends. Check usage under Firestore > Usage.
- Anyone with a group code can join that group, so share codes only with people you trust.


## Notifications

In the app: menu (⋮) > **Turn on notifications**, then tap **Allow**.
- You get an alert for new messages from other people while the app is open in the background (and a small banner inside the app when you're in another chat).
- **Not included:** alerts when the app is fully closed or the phone has killed it. That needs "push" (Firebase Cloud Messaging plus a Cloud Function), and Firebase only allows Cloud Functions on the paid Blaze plan (needs a card). Ask for that upgrade if you want it.
- iPhone: only works after Add to Home Screen (iOS 16.4+).
