# Next.js

**Guidance only. Not tested in a real Next.js app.** The route code is the same one that was tested with standard `Request` and `Response` objects.

App Router, `app/api/scores/[[...path]]/route.js`:

```js
import { createScoreRoutes } from '@/lib/kit/score-routes.js';
import { guard } from '@/lib/guard.js';

const handle = createScoreRoutes(guard, { base: '/api/scores', ip: 'x-forwarded-for', getPlayer });
export const GET = (request) => handle(request);
export const POST = (request) => handle(request);
```

- In Next.js 15 and newer, `GET` is not cached by default. In 13 and 14 also add `export const dynamic = 'force-dynamic'`, or the list can get stuck. Do not add it when Cache Components is turned on: it is not supported there.
- Leave out `getPlayer` when the game has no accounts. With accounts, read the session there with the project's own login library and return `{ id, name }`.
- If the project has a `basePath` or rewrites, check the address the route really sees.
- **Storage:** on Vercel and similar hosts, memory and files do not last and are not shared. `memoryStore`, `jsonStore` and `sqliteStore` are wrong there. Use the project's database. For Supabase see [supabase.md](supabase.md). For anything else write a store with the same functions as `memoryStore` and prove it with `attack/check-store.mjs`.
- Remove the old route **and** any Server Action that saves a score: a Server Action is a public address too.
- Anything named `NEXT_PUBLIC_` is sent to every visitor.
- Testing: run `npm run build` once if needed, then use `run: { command: 'npx next dev -p 4390 -H 127.0.0.1' }`. If Next.js does not accept the linked `node_modules` in the copy, start it yourself on a test database and use `cleanup`.
