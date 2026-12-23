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
