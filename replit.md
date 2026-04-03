# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Artifacts

### Cron Visualizer (`artifacts/cron-visualizer`)
- **Type**: React + Vite (frontend-only, no backend)
- **Preview path**: `/`
- **Description**: A web application that parses crontab input and displays a graphical timeline of scheduled executions.
- **Key features**:
  - Crontab parser supporting standard 5-field expressions and `@macro` shortcuts
  - Timeline visualization with colored dots per job per execution
  - Configurable time range (1h, 6h, 12h, 24h, 3 days, 7 days)
  - Configurable start offset (now, +1h, +6h, +12h, +24h, +48h)
  - Tooltips on hover showing exact execution time and command
  - Execution count per job displayed in the legend
- **Key files**:
  - `src/lib/cron-parser.ts` — Cron expression parser and execution calculator
  - `src/pages/home.tsx` — Main UI with timeline and controls

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
