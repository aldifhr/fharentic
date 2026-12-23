# Fharentic v1 — build report (23 Dec 2026)

Project baru ramping, web dulu (tanpa desktop/Electron), untuk kerja QA manual

- automation Aldi. Folder lokal: `~/workspace/fharentic` (sempat `fhara-app`,
  di-rename sebelum isi banyak). Repo tujuan `aldifhr/fharentic` masih kosong dan
  **belum di-push** — push sekali oleh parent sesudah verifikasi.

## Stack & struktur

- Web: React 19 + Vite 7 + TypeScript, CSS biasa dengan design tokens
  (CSS variables), ikon lucide-react. Tanpa Tailwind/UI kit.
- Server: Node TypeScript (`node:http` + tsx), API JSON, data file JSON lokal
  `data/db.json` (gitignored, seed otomatis), serve `dist/` saat production.
- Satu `package.json`: `dev` (web 5173 + api 8787), `build`, `start` (8787),
  `typecheck`. `shared/types.ts` dipakai web + server.

## Yang berfungsi

- Layout bahasa desain Momentic dari spec: sidebar 255px kertas hangat
  `#F3F3EE`, panel `#FBFBF8`, kartu putih hairline `#E2E2D8` radius 12 tanpa
  shadow, aksen lime teks hitam, body 14px, top bar breadcrumb 56px,
  sub-nav Settings dengan "Back to app", drawer di layar sempit.
- Home: sambutan, checklist setup bisa dicentang + tersimpan, right rail,
  session terakhir.
- New session: segmented platform Web/iOS/Android/macOS, composer radius 12
  tombol kirim hitam melingkar, pill pemilih provider/model, suggestion cards
  mengisi composer, kirim = session baru via API.
- Sessions: tab filter status + hitungan, kartu session, skeleton loading,
  empty state.
- Session detail 3 kolom: charter bisa diedit, timeline langkah collapsible
  berstatus + timestamp, test cases pass/fail/blocked/untested, temuan
  severity + repro + expected/actual + evidence (tambah manual bisa),
  quarantine/resolve/reopen, composer follow-up (menambah langkah baru),
  panel kanan Report/Details (stat, Open report, Export Markdown, notes,
  field script Playwright).
- Report: stat cards, tabel temuan, ringkasan, test cases, follow-up,
  ekspor Markdown (`/api/sessions/:id/report.md`) siap tempel ke Jira.
- Runs (tabel dari session) + Run groups empty state, Quarantine tab
  quarantined/open/resolved, Rules search + CRUD + toggle, Knowledge grup
  Product/Engineering + tambah entri, Settings/Profile tersimpan.
- Command palette Ctrl+K: grup Navigation/Actions/Sessions, panah/enter/esc.
- Seed 3 session contoh berlabel "example" dengan temuan realistis.

## LLM providers (Settings > Providers)

- Abstraction di server: SimulatedProvider (default, berlabel jujur),
  Custom OpenAI-compatible, CLI OpenCode/Codex/Claude.
- Custom: tambah/edit/hapus, pilih aktif + model, Test connection sungguhan
  (GET `{baseUrl}/models`). Bila API key terisi, perencanaan langkah memanggil
  `POST {baseUrl}/chat/completions` sungguhan; error ditangani jujur dengan
  fallback ke plan simulasi + catatan di session. Eksekusi run tetap simulasi.
- CLI: entri konfigurasi perintah + model, deteksi terpasang/tidak via
  `which`, Test connection mengecek perintah ada. Eksekusi penuh menyusul —
  UI melabeli statusnya apa adanya, tidak pura-pura jalan.
- API key: disimpan server-side di `data/db.json` (gitignored), tidak pernah
  dikirim balik utuh ke browser (hanya `apiKeySet` + masked di UI), tidak di
  seed/repo/log. Terverifikasi di smoke: respons providers tidak memuat key.

## Verifikasi (bukti)

- `npm install`: 72 package, sukses.
- `npm run typecheck`: lolos bersih.
- `npm run build`: sukses, 1.673 modul, JS 271 kB (gzip 82,8 kB),
  CSS 17,1 kB (gzip 4,0 kB).
- Run sungguhan `npm start` di port **8787**, smoke API:
  - `GET /api/health` → ok, 3 session seed.
  - `GET /api/providers` → 4 provider; deteksi CLI di VM ini: codex terpasang,
    opencode & claude tidak. Key tidak muncul di respons.
  - `POST /api/sessions` (checkout prompt) → running, 6 langkah, 4 test case;
    ±11 detik kemudian completed, 6/6 langkah done, 2 temuan,
    test case pass/fail/pass/pass.
  - `GET /api/sessions/:id/report.md` → Markdown benar (charter, summary,
    test cases, findings).
  - Tambah custom provider + Test connection ke alamat tak terjangkau →
    gagal jujur "Could not reach…"; provider smoke dihapus lagi.
  - Test CLI codex → ok, "found on this machine. Execution wiring is next."
  - Follow-up message → session running lagi, langkah 6→8.
  - `GET /` → HTML build termuat; rules 4, knowledge 4.
- Data smoke dibersihkan (`data/db.json` dihapus) supaya run pertama Aldi
  mulai dari seed bersih.
- **Terverifikasi visual 23 Des 2026 siang** (headless Chromium di VM):
  Home, New session, dan Settings > Providers dilihat langsung di desktop
  1440px, 0 error konsol. Di HP 390px ketemu overflow horizontal 80px
  (grid Home melebar ikut min-content); diperbaiki dengan
  `minmax(0, 1fr)` + `min-width: 0`, build ulang lolos, overflow jadi 0.
  Screenshot: `~/workspace/proactivity/fharentic-visual-2026-12-23/`.
- OpenCode 1.19.6 terpasang sebagai paket lokal
  `~/workspace/tools/opencode/` (tidak di PATH), jadi deteksi provider
  Fharentic membacanya "not found" — isi field command dengan path penuh
  binary-nya, atau pasang OpenCode ke PATH.

## Referensi pola (dipelajari, tidak disalin mentah)

- Spec desain Momentic (`~/workspace/fhara-fresh/MOMENTIC-DESIGN-SPEC.md`):
  seluruh bahasa visual + pola composer/timeline/palette.
- fhra lokal / fhara-fresh: pola session timeline, composer dengan pill
  provider/model, provider abstraction (CLI providers + custom endpoint).
- t3code / synara / orca: disebut sebagai referensi arah arsitektur agent;
  kompleksitas monorepo mereka sengaja tidak ditarik ke v1 ramping ini.
  Tidak ada kode yang disalin dari ketiganya.

## Batas v1 yang jujur

- Run = simulasi bertahap (timer), bukan AI/browser/Playwright sungguhan;
  label "Simulated" ada di top bar, composer, dan tiap session.
- CLI providers baru terdeteksi, belum mengeksekusi.
- Tanpa auth, single user, data satu file JSON — untuk lokal saja.
- Attach/mic di composer masih tombol visual; evidence berupa link/catatan.

## Langkah berikutnya yang disarankan

1. Runner Playwright sungguhan memakai field script per session.
2. Eksekusi CLI providers (spawn opencode/codex/claude, stream langkah).
3. Screenshot evidence + upload, lalu auth bila mau dipakai di luar lokal.
4. Desktop sesudah web stabil, sesuai keputusan Aldi.

---

## Update 23 Dec 2026 sore — monorepo + Effect + SQLite + Vitest/Biome/Knip

Arahan Aldi: arsitektur `apps/server` + `apps/web`, React + effect.website,
SQLite, lalu Vitest, Biome, Knip — semua digabung sebelum push sekali.

### Struktur & stack baru

- npm workspaces: `apps/web` (React 19 + Vite, proxy `/api` → :8787),
  `apps/server` (Effect 4.2.1 persis: `effect`, `@effect/platform-node`,
  `@effect/sql-sqlite-node` — semua dipin exact), `packages/shared`
  (`@fharentic/shared/types` dipakai web + server; dipilih `packages/`
  supaya types bersama jadi workspace package beneran, bukan folder lepas).
- Server: HttpRouter `effect/http`, layanan Context/Layer (Store, RunEngine,
  ProviderRegistry + satu Layer per provider: Simulated, Custom
  OpenAI-compatible, OpenCode, Codex, Claude), error bertipe `ApiError`,
  validasi request/response Effect Schema. Run tetap simulasi berlabel jujur;
  CLI baru deteksi (nama PATH atau path absolut via `access(X_OK)` —
  dipertahankan dari perbaikan sebelumnya), belum eksekusi.
- SQLite pilihan: `@effect/sql-sqlite-node` (Effect SQL di atas
  `node:sqlite` bawaan Node ≥22.5) — tanpa native build, sejalan Effect,
  versi sejajar 4.2.1. `better-sqlite3` tidak dipakai karena butuh kompilasi
  native dan keluar dari model Effect SQL. DB lokal
  `apps/server/data/fharentic.db` (gitignored, `DATABASE_PATH` untuk override),
  migrasi idempoten saat start. Tabel: sessions, steps, test_cases, findings,
  messages, providers, rules, knowledge, settings, checklist, meta;
  quarantine turunan status finding (+ view SQL `quarantine`). Impor sekali
  dari `data/db.json` lama bila ada, selain itu seed. API key hanya di DB
  lokal, tidak pernah di respons/repo.
- Kontrak API ke web persis sama (endpoint + bentuk JSON v1); web tidak
  berubah fitur/UI selain import types + ekstraksi logika murni ke
  `apps/web/src/lib.ts` (checklist, format waktu/durasi, statistik report)
  supaya bisa dites.

### Gerbang kualitas

- Vitest 5.1.2 (projects root: server node + web jsdom): 5 berkas tes,
  22 tes lolos — store SQLite CRUD + restart + impor legacy, kontrak API
  utama, lapisan provider (pemilihan, bentuk error, commandExists),
  logika web + komponen Home (Testing Library, toggle checklist via API).
- Biome 2.6.12: awal 88 error + 15 warning + 4 info (mayoritas format);
  akhir `biome check` bersih 38 berkas. Perbaikan nyata termasuk
  `type="button"` semua tombol non-submit, a11y scrim/palette/skeleton,
  hapus `!important`. Pengecualian sempit dicatat: `noDescendingSpecificity`
  mati hanya untuk `apps/web/src/styles.css` (stylesheet lama, urutan
  selector disengaja), tiga `biome-ignore` beralasan (role group inline,
  backdrop palette, `any` di helper tes API).
- Knip 6.57.0: awal 12 export + 2 tipe tak terpakai; akhir bersih.
  Yang mati di-unexport/dihapus (bukan stub fase berikut).

### Verifikasi 23 Dec 2026 sore

- Install bersih dari root (`npm ci`, 171 package), typecheck 3 workspace,
  build (web Vite + server tsc), Vitest 22/22, Biome, Knip — semua lolos.
- Smoke API sungguhan 31/31 cek (health, sessions CRUD+aksi, test-cases,
  findings, report.md, providers CRUD+active+test termasuk path absolut
  `/bin/true`, settings, checklist, rules, knowledge, quarantine, 404,
  static web) di DB sementara hasil impor `db.json` lama; restart server →
  data tetap (5/5 cek persistence). Mode dev (Vite 5173 + proxy) jalan.
- Screenshot Home desktop 1440 + HP 390 headless Chromium: 0 error konsol,
  0 overflow horizontal.
  `~/workspace/proactivity/fharentic-monorepo-2026-12-23/`.
- Batas: smoke memakai DB sementara (data Aldi tidak disentuh); CLI provider
  belum dieksekusi; working set di memori + persist transaksional per
  perubahan (single-user lokal).

### Perbaikan audit sisi server (23 Dec 2026)

Semua temuan server di `AUDIT-2026-12-23.md` diperbaiki (web/scripts/CI jalur
terpisah): bind `127.0.0.1` eksplisit + guard CSRF/DNS-rebinding (mutasi wajib
`content-type: application/json`, Origin/Host loopback) + guard SSRF provider
kustom (hanya http/https publik; loopback/private/link-local/metadata dan
hostname yang resolve ke sana ditolak saat simpan/test/plan, redirect manual
divalidasi ulang, auth dilepas saat redirect lintas origin; provider lokal
butuh opt-in `FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS=1`; error test/plan
generik tanpa status internal). RunEngine: fiber dibersihkan di semua jalur
keluar, tick gagal menandai session `failed`, follow-up sesudah tick terakhir
dijalankan lagi. Store: `mutate` transaksional (clone → persist diff per
entitas → swap hanya saat sukses, terserialisasi semaphore), UUID penuh,
impor legacy divalidasi Schema penuh (rusak/duplikat → log berpath + seed,
bukan crash; override `DATABASE_PATH` tidak mengimpor `db.json` root).
serveStatic 404 untuk direktori/aset hilang, fallback SPA hanya path tanpa
ekstensi, defect jadi 500 JSON. Batas body 1 MB (413), panjang string per
field, checklist hanya 5 kunci boolean, enum Literals ketat, providerId tak
dikenal 404, `commandExists` stat isFile+X_OK + `which --`. GET providers
tidak memutasi, DELETE rule tak ada 404, log error generik tanpa parameter
SQL, seed tanpa email pribadi, report.md di-escape, PORT divalidasi 1-65535,
`schema_version` dibaca + framework migrasi (v2: `sessions.idx`), FK aktif,
flag `initialized` mencegah seed ulang, dependensi server dipin exact.

Bukti: tes server 46/46 (5 berkas, termasuk `audit.test.ts` dan
`run-engine.test.ts` baru), `npm test` root 67/67 saat dijalankan, typecheck
3 workspace lolos, Biome `apps/server packages` bersih, Knip bersih. Smoke
server DB sementara: `ss` menunjukkan `LISTEN 127.0.0.1:18787`, CSRF
text/plain 415, Origin/Host asing 403, provider SSRF 400, `/assets` dan aset
hilang 404, rute SPA 200, `PORT=abc` gagal dengan pesan jelas. Batas yang
diakui: cek DNS sebelum fetch menyisakan jendela TOCTOU rebinding sempit
(fetch resolve ulang); range dokumentasi/benchmarking tidak diblokir karena
resolver fake-IP memberi alamat 198.18/15 untuk hostname publik biasa.

---

## Update 23 Dec 2026 malam — run NYATA Playwright + Activity/Console/Network/video (server+shared)

Arahan Aldi: "tambah juga ada Activity, Console, Network, terus ada hasil
preview videonya juga steps problem" + "lengkap seperti momentic clone".
Sisi server+shared dikerjakan di jalur ini; desain web (`apps/web`) jalur
terpisah dan tidak diubah di sini. Kontrak data persis yang disepakati:
`Session.targetUrl/runMode/video{url,durationSec}/consoleLogs/networkLogs`,
`Step.offsetMs/problem`; Activity diturunkan UI dari
steps+messages+console/network.

### Yang dibangun

- `playwright-core` 1.66.1 dipin exact di `apps/server`. Chromium ditemukan
  via `CHROMIUM_PATH` → cache `~/.cache/ms-playwright/chromium*` (di VM ini
  `chromium_headless_shell-1259`, terbukti `recordVideo` jalan di headless
  shell — tidak perlu unduh Chromium penuh) → channel `chrome`. Tanpa
  Chromium, run URL gagal jujur dengan error launch di summary.
- Brief berisi URL http/https → run nyata (`runMode: "real"`,
  `simulated: false`): Chromium 1280x720, `recordVideo` ke
  `apps/server/data/videos/<sessionId>.webm` (gitignored, endpoint
  `GET /api/sessions/:id/video` dengan guard Host/Origin yang sama +
  Range/206/416 untuk seek, traversal ditolak), tangkap console
  (termasuk pageerror) dan network method/url/status/durasi/offset
  (maks 500 entri, URL dipotong + query sensitif disamarkan, tanpa
  header/body/cookie), screenshot akhir ke `data/screenshots/`.
- Eksplorasi terprogram jujur bila provider LLM tidak siap: Open `<host>`,
  inventaris elemen interaktif, Type into field aman saja (email contoh
  `qa@example.com`, search teks contoh; password hanya bila brief memberi
  kredensial eksplisit dan selalu tersamar di log), Click tombol/link
  aman non-destruktif same-origin (daftar blokir:
  delete/pay/checkout/order/logout/submit/dll), Check that main content,
  Check that no console/network errors, Scroll, Take a screenshot.
  Maks ~12 langkah, timeout aksi 5 dtk, total run dibatasi 90 dtk.
  Tiap langkah: status, `offsetMs`, result observasi nyata,
  `problem=true` bila gagal atau ada bukti console error / network 4xx-5xx
  di jendela langkah itu.
- Provider custom siap (apiKey terisi): langkah rencana LLM dieksekusi
  Playwright dengan pemetaan aksi aman; rencana yang memuat klik
  destruktif, navigasi lintas origin, atau ketik password tanpa kredensial
  eksplisit ditolak utuh dan fallback ke eksplorasi terprogram berlabel
  di summary. CLI provider tetap deteksi saja (label jujur diperbarui).
- Brief tanpa URL: tetap simulasi berlabel (`runMode: "simulated"`,
  video null, console/network kosong) — tidak ada bukti karangan.
- Findings hanya dari bukti nyata (console error, network 5xx/4xx penting,
  halaman gagal load, check gagal); test cases pass/fail/blocked dari
  hasil nyata + `linkedFindingIds`; summary menyebut mode + jumlah
  langkah/console/network.
- Keamanan: hanya URL dari brief; `file://`, kredensial di URL, dan
  metadata (169.254.169.254, metadata.google.internal) ditolak 400;
  localhost/private boleh hanya karena Aldi eksplisit memberi URL itu di
  brief (dicatat di README); redirect/klik ke metadata/file diblokir
  mid-run; tidak ada submit pembayaran/hapus; video/log lokal gitignored.
- Store schema_version 4 (migrasi idempoten dari v3): kolom
  `sessions.target_url/run_mode/video_path/video_duration`,
  `steps.offset_ms/problem`, tabel `console_logs`/`network_logs`;
  persist diff per entitas, legacy tetap jalan. Video di luar DB,
  `videoPath` internal tidak pernah keluar API.
- RunEngine: fiber cleanup/failed/race yang sudah ada dipertahankan;
  run nyata async tidak memblokir request dan progresnya distream ke
  session; follow-up message menjalankan run lagi — video baru menimpa
  file yang sama dan steps/console/network diganti run terakhir
  (messages/findings menyimpan riwayat, findings didedupe per judul).

### Bukti smoke nyata (tes Vitest, fixture HTML lokal)

Fixture `http://127.0.0.1:<port>/` (form login + `console.error` +
`fetch /api/boom` → 500 + tombol Delete + link About), brief
"Explore the login form at <url> and check for errors":

- 8 langkah: `Open 127.0.0.1:<port>`, `Type into Email`, `Click Sign In`,
  `Click About`, `Check that the main content is visible`,
  `Check that no console or network errors occurred`,
  `Scroll through the page`, `Take a screenshot` — tombol Delete tidak
  diklik, password tidak diisi (tanpa kredensial di brief).
- Console 3 entri (termasuk `fixture console error`), network 3 request
  (termasuk `GET /api/boom` → 500), findings 2 dari bukti itu, langkah
  problem tertandai, semua langkah punya `offsetMs` + result.
- Video WebM terhasilkan dan terunduh dari endpoint (contoh run:
  73.717 byte, durasi 6 dtk; ukuran bervariasi per run), Range
  `bytes=0-99` → 206 + `content-range` benar, range di luar file → 416,
  id traversal → 404. Follow-up "Run it again" menjalankan run nyata
  kedua dan menimpa video; planned steps LLM aman terbukti dieksekusi
  di browser nyata (tes terpisah). Bila Chromium absen (CI tanpa cache),
  smoke di-skip dengan alasan eksplisit; di VM ini jalan.

### Gerbang

- Vitest server: 74/74 lolos (58 lama + 16 baru di
  `apps/server/test/real-run.test.ts`: ekstraksi URL, perencanaan aksi
  aman/blokir destruktif, penanda problem, migrasi v3→v4, endpoint video
  range/traversal, smoke nyata + follow-up + planned steps + simulasi
  tanpa URL).
- Typecheck 3 workspace lolos. Biome `apps/server packages` (+ README/
  BUILD-REPORT/package.json) bersih. Knip: tidak ada temuan server/shared;
  tersisa 8 export + 3 tipe tak terpakai semuanya di `apps/web`
  (jalur desain terpisah, dilaporkan apa adanya, tidak diubah di sini).
- Batas jujur: durasi video = durasi run terukur; hanya run terakhir yang
  disimpan per session; eksplorasi terprogram sengaja konservatif
  (alur dalam butuh rencana LLM atau QA manual). Belum di-push.
