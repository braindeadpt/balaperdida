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

Duas vias, ambas no mesmo projeto Pages (as Functions `/api/*` ficam onde estão):

**Automático, a partir do GitHub.** Cada push para `main` corre `.github/workflows/deploy.yml` e publica. Para isso, o repositório precisa de dois secrets (Settings → Secrets and variables → Actions):

| Secret | Valor |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | token com `Account · Cloudflare Pages · Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | `e65be73ad7e96b3bc122f4632d0aabd9` |

**Manual**, do computador:

```bash
npx wrangler pages deploy . --project-name balaperdida
```

Isto substitui o conteúdo estático. **Não** substitui as Functions, que não estão aqui.

> Não apagues o projeto Pages `balaperdida` para "começar de novo": as Functions `/api/*` vivem lá dentro e não existe cópia do código delas. Perder o projeto é perder contas e ranking.

## Multijogador (TURN)

Em 4G/5G a ligação directa entre telemóveis falha com NAT simétrico ou CGNAT. O cliente procura credenciais TURN por esta ordem:

1. `<meta name="bp-turn" content='{"urls":"turn:…","username":"…","credential":"…"}'>` no `<head>` — a linha está lá, comentada, pronta a preencher;
2. `GET /api/turn` → `{"urls":"…","username":"…","credential":"…"}` — a via correcta, com credenciais curtas geradas no servidor;
3. nenhuma — fica só STUN (`stun.cloudflare.com` e `stun.l.google.com`) e o online pode não ligar fora de Wi-Fi.

Sem credenciais próprias não há TURN: o serviço usado aqui é o Turnix (plano gratuito) e liga-o a segunda via; para outro fornecedor com credenciais fixas, ver a secção seguinte.

## Progresso do jogador

O perfil (nível, XP, moedas, skins, estatísticas) é escrito em `localStorage` (`bpProf`) a cada alteração e enviado ao servidor quando há sessão. Se o `PUT /api/me` falhar, fica a marca `bpPend`, aparece um aviso e o envio é repetido com backoff — 2 s, 4 s, 8 s… até 60 s — mais uma tentativa no arranque seguinte. Fechar o separador já não perde a partida.

## Avisos

- Sem build, sem testes, sem linter: as alterações fazem-se à mão neste ficheiro.
- O progresso é guardado no dispositivo e sincronizado; sem ligação, fica em fila e chega quando a rede voltar.
- `three` 0.147 é de dezembro de 2022.

## Cuidado: as Functions vivem dentro de cada deployment

O `/api/*` (login, perfil, ranking) não é um serviço à parte: são Pages Functions
que existem **dentro de cada deployment** do projeto `balaperdida`, ligadas ao
namespace KV `DB` (`50cf4e4f0d9342e38263835336ce9c8a`). O código delas não está
neste repositório, portanto um deploy daqui substitui o deployment inteiro e o
`/api/*` passa a devolver o HTML do SPA. Aconteceu a 2026-12-01 e foi revertido.

Reverter: dashboard → Workers & Pages → `balaperdida` → Deployments → ⋯ →
**Rollback**, ou

```bash
curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/<ACC>/pages/projects/balaperdida/deployments/<ID>/rollback"
```

O workflow inclui um passo de guarda que aborta o deploy quando não existe
`functions/` nem `_worker.js` no repositório.

## TURN (credenciais reais)

`GET /api/turn` devolve credenciais TURN prontas para o `RTCPeerConnection`:
`{urls, username, credential}`, com todas as URLs TURN das mesmas credenciais —
UDP e TCP na 3478 e TLS na 443, que é o que atravessa redes restritivas.

A região é escolhida pelo IP do jogador (`cf-connecting-ip`), por isso a cache é
**por zona desse IP** — `turn:cred:v4:188.250` (/16 em IPv4), `turn:cred:v6:…`
(/48 em IPv6) ou `turn:cred:sem-ip`. Uma chave única servia a região de quem
chegasse primeiro a todos os jogadores; assim cada zona guarda a região que o
fornecedor escolheu para ela, e a região já conhecida volta a ser pedida como
preferida quando a credencial expira. Cada entrada dura até 5 minutos antes de
expirar.

Fornecedor: **Turnix** — plano gratuito, sem cartão. Variáveis de ambiente do
projeto Pages (produção e preview):

| Variável | Onde se obtém |
| --- | --- |
| `TURNIX_API_TOKEN` | turnix.io → projeto → **API Tokens** → Create new API Token |
| `TURN_TTL` *(opcional)* | segundos de validade da credencial (por omissão 3600) |
| `TURN_REGION` *(opcional)* | região preferida; o plano free só serve regiões *trial* |

### Reserva com credenciais fixas

`TURN_URLS`, `TURN_USERNAME` e `TURN_CREDENTIAL` são a rede de segurança: entram
sempre que `TURNIX_API_TOKEN` não esteja definido, o fornecedor devolva erro, ou a
quota do plano grátis rebente (`429`). Nesses casos `/api/turn` responde na mesma
`200` com as credenciais fixas, e o cliente não nota diferença.

| Variável | Exemplo |
| --- | --- |
| `TURN_URLS` | `turn:host:3478?transport=udp,turns:host:5349` |
| `TURN_USERNAME`, `TURN_CREDENTIAL` | do fornecedor |

Estão preenchidas com uma credencial de longa duração do próprio Turnix (região
`eu-central`, TTL de 1 ano, expira em 2027-12-02), criada assim:

```bash
curl -X POST https://turnix.io/api/v1/credentials/ice \
  -H "Authorization: Bearer $TURNIX_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"ttl":31536000,"fixed_region":"eu-central"}'
```

Para renovar antes de expirar, ou para trocar por outro fornecedor na reserva,
repetir o pedido e gravar as três variáveis com `wrangler pages secret put NOME
--project-name balaperdida` (e `--env preview` para o preview); é preciso um novo
deploy para valer.

Só sem nenhuma das duas configurações é que `/api/turn` responde `503 {"err":"turn
não configurado"}`. Se o fornecedor falhar e não houver reserva, `502`; se a quota
acabar sem reserva, `503 {"err":"turn limite de tráfego atingido"}`. Em todos os
casos o cliente segue com STUN apenas (o jogo funciona, só não atravessa NAT
simétrico nem CGNAT). `TURN_API_URL` existe só para testes locais.

Descartados por exigirem cartão: Cloudflare Realtime TURN e o plano gratuito do
Metered. O código já não os lê.
