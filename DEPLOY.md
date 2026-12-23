# e-Tanya: DEV dan Pre-production

| Stage | Pautan | Branch | Cara naik |
|---|---|---|---|
| DEV | https://dutbk20ugufmd.cloudfront.net/login.html | `dev` | Automatik bila push ke `dev` |
| Pre-production | https://d17lip49s9vx5q.cloudfront.net/login.html | `main` | Manual oleh Raimi (upload S3) |

## Team: cara ubah dan naik ke DEV

```
git clone https://github.com/ai-team-plsb/e-tanya.git
cd e-tanya
git checkout dev
# ubah fail ...
git add .
git commit -m "apa yang diubah"
git push origin dev
```

Lepas push, GitHub Actions (tab **Actions**, workflow **Deploy DEV**) upload ke DEV dalam lebih kurang 1 minit.
CloudFront ambil 1 hingga 3 minit lagi. Buka pautan DEV dan tekan Ctrl+Shift+R.

## Naikkan DEV ke Pre-production (Raimi sahaja)

1. Buka Pull Request `dev` -> `main` di GitHub, semak, kemudian merge.
2. Upload ke S3 pre-production:

```
git checkout main
git pull
aws s3 sync . s3://etanya-site-497511975569 --exclude "*" --include "*.html" --include "css/*" --include "js/*" --include "img/*" --include "data/*" --include "*.svg" --include "*.webp" --include "*.jpg" --include "*.jpeg" --include "*.png" --profile parlimen
aws cloudfront create-invalidation --distribution-id E3APT64AO5RZM9 --paths "/*" --profile parlimen
```

## Apa yang dikongsi antara DEV dan Pre-production

DEV dan Pre-production guna backend yang **sama**: Lambda log masuk, Cognito, agent Quick E-Tanya dan MCP.
Jadi akaun MP dan soalan yang dihantar dari DEV masuk ke data yang sama.
Yang berasingan cuma fail laman (HTML, CSS, JS, gambar).

## Sumber AWS

| Benda | DEV | Pre-production |
|---|---|---|
| S3 | `etanya-site-dev-497511975569` | `etanya-site-497511975569` |
| CloudFront | `E164TM30Y718PD` | `E3APT64AO5RZM9` |
| Role GitHub | `etanya-dev-deploy` (boleh tulis DEV sahaja) | tiada |
