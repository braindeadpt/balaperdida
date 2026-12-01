# balaperdida

FPS 3D tático para browser: 5 rondas, CT vs TR, modo bomba, bots, skins, loja, desafios diários e multijogador P2P por código de sala.

## Origem deste repositório

O código foi extraído do site publicado em <https://balaperdida.pages.dev> em 2026-12-01, porque não existia repositório nem cópia local. É a versão **que está no ar**, sem build: o ficheiro é o mesmo que o browser recebe.

> **Falta o backend.** O projeto é Cloudflare Pages com Functions (`/api/login`, `/api/me`, `/api/register`, `/api/top`). As Functions não são recuperáveis pela API da Cloudflare nem pelo site publicado. Sem esse código não há contas, ranking nem gravação de perfil em produção.

## Estrutura

Tudo vive num único `index.html` (5 657 linhas, ~381 KB):

| Linhas | Conteúdo |
| --- | --- |
| 1–877 | HTML, CSS, HUD, painéis (cacifo, loja, desafios, novidades) |
| 877–5534 | Motor do jogo: mapas, unidades, bots, armas, bomba, 3D, rede, sincronização |
| 5534–5657 | PWA (manifesto, ícone, registo do service worker) |

Dependências externas carregadas por CDN, sem cópia local: `three@0.147.0` e `peerjs@1.5.4`.

## Correr localmente

```bash
python3 -m http.server 8080   # ou: npx serve .
```

Abre <http://localhost:8080>. Fora de `*.pages.dev`, o cliente aponta a API para `https://balaperdida.pages.dev`, por isso contas e ranking continuam a funcionar; o jogo em si corre 100% no browser.

## Publicar

```bash
npx wrangler pages deploy . --project-name balaperdida
```

Isto substitui o conteúdo estático. **Não** substitui as Functions, que não estão aqui.

## Avisos

- Sem build, sem testes, sem linter: as alterações fazem-se à mão neste ficheiro.
- O estado de conta é gravado no servidor; sem ligação, o progresso da sessão não é guardado e perde-se ao recarregar.
- `three` 0.147 é de dezembro de 2022.
