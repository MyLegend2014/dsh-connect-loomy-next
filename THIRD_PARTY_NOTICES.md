# Third-Party Notices

`dsh-connect-loomy-next` was developed by modeling its architecture and conventions on
[`dsh-connect-trae`](https://github.com/dingminhua/dsh-connect-trae), and borrows
protocol / utility ideas from open-source Loomy integrations.

## dsh-connect-trae

MIT License — Copyright (c) 2026 LaoDing (`dingminhua`)
https://github.com/dingminhua/dsh-connect-trae

Architecture modeled: Host/Client dual-bundle layout (`lib/index.js` + `window.__ModuleLoader__` client
entry), `settings.section` settings page registration, loopback shim pattern with per-process secret.

## dsh-connect-workbuddy

MIT License — Copyright (c) 2026 LaoDing (`dingminhua`)
https://github.com/dingminhua/dsh-connect-workbuddy

Reference for current DSH `0.3.x` settings namespace conventions (`settings.configure({ auto: true })`,
Loader entry id as `settingsNs`) and `PiAiAdapter` profile fields.

## dsh-loomy-connect

MIT License — Copyright (c) 2026 gdrpzym
https://github.com/gdrpzym/dsh-loomy-connect

Reference for Loomy LevelDB `localStorage` record extraction (`src/leveldb.ts`).

## dsh-connect-desktop

MIT License — Copyright (c) 2026 dsh-connect-loomy contributors
https://github.com/diudiu62/dsh-connect-desktop

Reference for Loomy platform API envelope conventions (`token:` header vs `Authorization: Bearer`,
`100002` session-expired envelope, `/points/records` balance buckets).

---

MIT License text (applies to each upstream project listed above):

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
