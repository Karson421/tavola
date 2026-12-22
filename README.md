# Tavöla

**Please [click here to try Tavöla online](https://tavola-20-89-97-249.sslip.io/).**

To see what I built, [read the Tavöla case study](https://karson421.github.io/portfolio/work/tavola/). You can also [visit my portfolio website](https://karson421.github.io/portfolio/) or [view my CV online](https://karson421.github.io/portfolio/profile.html).

Turn a fridge photo into a recipe, plan meals for the week and track what you need to buy.

**React Native · Expo · TypeScript · ASP.NET Core 10 · PostgreSQL**

| Discover recipes | Schedule dinner |
| --- | --- |
| ![Discover recipes](docs/tavola.webp) | ![Schedule dinner](docs/plan.webp) |

## My contribution

I worked on language selection, multilingual recipe fallback and profile integration in the university team. For this demo I tackled a different problem. A visitor opening the planner months later should see a useful week, and a returning visitor should keep their edits.

The [session code](backend/VisitorSession.cs) identifies the guest. The [planner](backend/LocalPreview.cs) tracks the last week it filled, so an empty week can mean “I deleted these meals”. [Regression tests](backend/tests/API.Tests/KitchenTests.cs) cover a six-month absence and the change to daylight saving time.

## Try it

Choose **Explore the demo**, open a recipe and schedule it. Check the weekly plan, then mark an item as bought in the shopping list.

Each new web guest gets a separate seven-day session. On entry the demo checks the Auckland calendar and fills unplanned weeks from two weeks ago through two weeks ahead. New guests also see three example cooking records. Reloading keeps your changes. Sample cooking records do not count towards the popularity ranking.

## How the demo plan stays current

With `Larder__SeedCatalogue=true`, the web app calls `/api/guest-session` on startup. [VisitorSession](backend/VisitorSession.cs) isolates browser guests from authenticated accounts. [LocalPreview](backend/LocalPreview.cs) uses Monday in `Pacific/Auckland` and converts each meal time separately to UTC.

- A new visitor starts with 60 meals across five weeks. Each week has seven dinners, two breakfasts and three lunches. Past slots appear as Done. Three separate sample cooking records populate recent history.
- [DemoPlans](backend/Models/DemoPlan.cs) records the last week processed for each guest. Returning guests receive newly reached weeks only. A week with existing meals is skipped, and deleting a previously filled week keeps it empty. No scheduled job is required.
- The local development preview checks its shared guest at startup. Production uses a separate seven-day guest cookie. Expiration starts a new guest on the next visit. It does not delete the old database rows.

Run `dotnet test backend/tests/API.Tests/Overcooked.API.Tests.csproj` from the repository root. [KitchenTests](backend/tests/API.Tests/KitchenTests.cs) covers returning visitors, a six-month gap, daylight saving and year boundaries.

## Run locally

Verified from a fresh clone on macOS arm64 with Node.js 26.13.1 and npm 11.20.0, plus .NET SDK 10.0.101.

Use Git, Node.js with npm and a POSIX shell (macOS, Linux or WSL). Run these commands in a new directory. Keep existing private environment files when updating an older checkout.

```sh
git clone https://github.com/Karson421/tavola.git
cd tavola
```

Install the .NET 10 SDK, Docker with a running daemon and OpenSSL. Check `docker info` first. Docker pulls PostgreSQL 16 on first use. No model key is needed to browse, schedule meals or run the tests.

**Terminal 1 · API** — from the repository root

```sh
dotnet test backend/tests/API.Tests/Overcooked.API.Tests.csproj
sh backend/local-demo.sh
```

Check [health](http://localhost:5050/healthz) and [catalogue status](http://localhost:5050/api/preview/status). Expect a non-empty recipe catalogue. PostgreSQL listens on loopback port 55432. Keep the ignored `backend/.env.larder-db` password with its Docker volume. If a previous checkout owns the default volume, stop its database first and use a unique name for this checkout on every run, for example `LARDER_PREVIEW_NAME=tavola-review sh backend/local-demo.sh`.

**Terminal 2 · Expo web** — from the same repository root

```sh
cd frontend
npm ci
cp .env.example .env
EXPO_OFFLINE=1 npm run web -- --localhost --port 8086
```

Open [localhost:8086](http://localhost:8086) and choose **Explore the demo**. Schedule dinner, then check Week plan. The bundled catalogue works even if the API is offline, so verify the status endpoint separately. The [example environment](frontend/.env.example) targets port 5050 on this computer. A physical phone needs a reachable host.

Stop both terminals with Ctrl+C and run `docker stop larder-preview-db` (or `docker stop tavola-review-db` for the named example). This preserves the volume. The local guest is shared. Keep the preview on loopback.

## Configuration and scope

The kitchen assistant reads model credentials on the server. Leave `EXPO_PUBLIC_GEMINI_API_KEY` empty for public builds. Older Gemini screens require a separate server integration before public use. Google sign-in also requires client IDs. No credentials or production API URL are included. Local environment files, database files, dependencies, generated native projects and build output are excluded. Confirm permissions for bundled recipe images, fonts, video and other team materials before public release. This repository has no open-source license.

### Chat scope and daily limits

[KitchenScope](backend/KitchenScope.cs) checks the latest user text, including text attached to a photo. Recognised off-topic requests, unsafe or inedible ingredients, prompt-injection attempts and repetitive prompts receive a helpful reply over the normal event stream before quota reservation. The reply matches the category, names concrete capabilities with examples (recipe ideas from ingredients, techniques, swaps and allergies, weekly menus, grocery lists) and varies its wording by conversation turn instead of repeating one fixed sentence. Short follow-ups and photo-only requests still reach the model. The model instructions welcome light jokes and playful food questions, and use `TAVOLA_REDIRECT` only when the model itself decides to decline. The rules are heuristic, so a request outside the intended scope can still consume quota.

The cooking endpoint reserves attempts before contacting the provider. Per UTC day, `Demo__Quick=25` short questions and `Demo__Recipe=5` recipe, long or photo requests per IP share a `Demo__Total=200` site ceiling. Classification uses request text and image presence. Output caps are 400 and 2600 tokens. Failures after reservation count. Configure `EXPO_PUBLIC_DEMO_EMAIL` to change the contact link. Resetting local data does not restore server usage.

Before hosting, configure a private persistent `Demo__Storage` directory, trusted proxy handling and provider billing controls. Use one process with this file counter. Multiple replicas require shared atomic storage. This limit covers kitchen chat only. It does not secure anonymous database endpoints.

## OpenCode inference

Set the server environment variable `OPENCODE_API_KEY` and restart the API. In Development the backend also accepts a private, single-line file at `~/.config/portfolio/larder.key`. Never put this key in source control or a browser bundle. The server sends requests to `https://opencode.ai/inference/openai/v1/chat/completions` with `model=deepseek-v4.1-flash`. Override the model ID with `OPENCODE_MODEL`. When Gemini is enabled and eligible, the server can try two Gemini models before falling back to OpenCode. OpenCode takes precedence over OpenAI for that fallback. Once text has been streamed to the client, the server does not switch providers mid-answer. Only submit content you are comfortable sending to the service.

### Recipe photography

DeepSeek handles recipe text. The first two recipes in a response automatically request an illustrative AI cover through OpenCode Muse Image 2.0. Only dish names and ingredient names are submitted to that model. Set Covers__Daily (default 20) and Covers__PerIp (default 6) to limit new attempts per UTC day. Set either to zero to serve cached images only. Use persistent private storage for Covers__Storage. Local cache and quotas assume a single process. Before public release, require authenticated access to cover generation.

### Local AI testing

The loopback-only local-demo.sh launcher enables unlimited local development requests for chat, recipes and covers. Provider billing and provider rate limits still apply. Set `Larder__LocalUnlimited=false` to test visitor quotas. Keep this flag off for shared servers, proxies and tunnels. Production always enforces the application quotas.

## Deployment note

The locked dependency tree produced npm audit warnings during clean installation. Review the findings in each npm directory before deployment. The steps above are for local evaluation.

## Project history

This showcase grew out of `CS778-LY-2025-Consulting-Challenge/Overcooked`, a private university team project. The public copy has separate Git history. The contribution summary reflects project notes and some original components were later revised by teammates.
