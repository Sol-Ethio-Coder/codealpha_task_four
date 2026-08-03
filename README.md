# Signal — Real-Time Video Conferencing & Collaboration Tool

A full-stack video calling app: multi-user WebRTC video, screen sharing, a live
shared whiteboard, encrypted chat, and file sharing — built on **Express**,
**MongoDB Atlas**, and **Socket.io**.

**Developer:** Sol Ethio Coder — https://sol-ethio-coder.netlify.app

---

## Features

**Core (from spec)**
- 🎥 Multi-user video calling (WebRTC mesh)
- 🖥️ Screen sharing
- 📎 File sharing (drag-in from chat panel)
- 🖊️ Real-time collaborative whiteboard
- 🔐 Data encryption (AES-256-GCM for stored chat, bcrypt for passwords, JWT sessions)
- 👤 User authentication (email/password, or instant guest join)

**Extra Socket.io-powered features**
- ✋ Raise hand, with a live animated badge on the video tile
- 😊 Floating emoji reactions
- 🔇 Host controls: mute everyone, remove a participant, automatic host handoff
- ⌨️ Typing indicators in chat
- 📶 Live connection-quality indicator (round-trip ping)
- 👑 Automatic host promotion if the host leaves
- 🖼️ Custom-generated favicon & app icons

---

## Architecture

```
server.js            Express app + HTTP server + Socket.io bootstrap
config/db.js          MongoDB Atlas connection (Mongoose)
config/encryption.js  AES-256-GCM helpers for chat payloads
models/                User, Room, Message schemas
middleware/auth.js     JWT middleware for REST + Socket.io handshake
routes/                auth, rooms, upload REST endpoints
sockets/index.js       All real-time logic: WebRTC signaling relay,
                       whiteboard sync, chat, presence, reactions, host controls
public/                Static frontend (vanilla HTML/CSS/JS, no build step)
```

**Video/audio path:** the server *never* touches media. Each browser opens a
direct `RTCPeerConnection` to every other participant (a full mesh) and
Socket.io is only used to relay the SDP offer/answer and ICE candidates
needed to establish that connection. Media itself is protected end-to-end by
WebRTC's mandatory DTLS-SRTP.

**Chat/data path:** chat messages are encrypted with AES-256-GCM before
being written to MongoDB, and decrypted server-side only when a client with
a valid session requests history. Passwords are hashed with bcrypt (12
rounds); auth uses signed, expiring JWTs.

---

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Create a MongoDB Atlas cluster
1. Sign up at https://www.mongodb.com/cloud/atlas and create a free (M0) cluster.
2. Under **Database Access**, create a user with a password.
3. Under **Network Access**, allow your IP (or `0.0.0.0/0` for quick testing).
4. Click **Connect → Drivers** and copy the connection string.

### 3. Configure environment variables
```bash
cp .env.example .env
```
Fill in `.env`:
```
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>/signal?retryWrites=true&w=majority
JWT_SECRET=<a long random string>
DATA_ENCRYPTION_KEY=<a 32-byte hex string>   # generate with: openssl rand -hex 32
```

### 4. Run it
```bash
npm run dev     # with nodemon
# or
npm start
```
Visit **http://localhost:5000**.

---

## Deploying frontend and backend separately (Netlify + Render)

Netlify serves static files only — it can't run a persistent Node process
or hold WebSocket connections open, which this app needs for Socket.io. So
if you want to use Netlify, split the deployment:

- **Backend** (`server.js`, `routes/`, `sockets/`, `models/`, `config/`,
  `middleware/`) → Render (or Railway/Fly.io/any host that runs a
  long-lived Node process)
- **Frontend** (`public/`) → Netlify

Steps:
1. Deploy the backend to Render first (Build: `npm install`, Start:
   `npm start`, same env vars as above). Note the resulting URL, e.g.
   `https://signal-backend.onrender.com`.
2. On Netlify: **New site from Git**, same repo, **Base directory:**
   `public`, **Publish directory:** `public`, no build command needed.
3. Open `public/js/config.js` and set:
   ```javascript
   const API_BASE = "https://signal-backend.onrender.com";
   ```
   Commit and push — Netlify redeploys automatically.
4. On Render, set `CLIENT_URL=https://your-app.netlify.app` so CORS and
   the Socket.io handshake accept requests from the Netlify origin.
5. In MongoDB Atlas, under **Network Access**, allow `0.0.0.0/0` since
   Render's outbound IPs aren't static.

Already handled in the code for you:
- `public/_redirects` rewrites `/room/*` to `room.html` — Netlify has no
  server-side routing, so without this, direct links to a room 404.
- The Socket.io client script in `room.html` loads from a CDN rather than
  the same-origin `/socket.io/socket.io.js` path, since that path only
  exists on the backend.
- Auth uses a `Bearer` token from `localStorage` on every request (not
  just the cookie), so it isn't affected by cross-origin cookie
  restrictions between the two domains.

If you'd rather not deal with any of this, deploying the whole app as one
Render Web Service (see above) needs none of these extra steps — it's
the simpler path.

## Notes for production

- Put the app behind HTTPS — WebRTC's `getUserMedia`/`getDisplayMedia` require
  a secure context in every browser except `localhost`.
- Add a **TURN server** (e.g. coturn, Twilio, or Cloudflare Calls) to
  `ICE_SERVERS` in `public/js/room.js` — STUN alone won't traverse every
  symmetric NAT/firewall.
- For more than a handful of participants per room, a full mesh gets
  expensive on upload bandwidth; consider introducing an SFU (e.g.
  mediasoup, LiveKit) at that point.
- If you scale to multiple server instances, back the in-memory room
  presence map in `sockets/index.js` with Redis and the
  `socket.io-redis` adapter so rooms stay in sync across instances.
