> [!NOTE]
> **New:** connect your AI assistant (Claude, ChatGPT) to your budget → [budget.ondrejkutil.com/ai](https://budget.ondrejkutil.com/ai)

# Budgeting Dashboard

[![Live Demo](https://img.shields.io/badge/Live%20App-Click%20Here-brightgreen?style=for-the-badge)](https://budget.ondrejkutil.com)

A personal finance app: transactions, budgets, savings funds, investments and shared costs in one place, with monthly and yearly analytics.

![Overview page](./docs/img/overview.png)

| Monthly analytics | Investments |
|---|---|
| ![Monthly analytics page](./docs/img/monthly-analytics.png) | ![Investments performance page](./docs/img/investments.png) |

**AI connector (MCP):** ask Claude or ChatGPT about your own budget.

<img src="./docs/img/ai-connector.png" alt="Example conversation with the AI connector" width="560">

*Screenshots use sample data.*

## Tech Stack

### **Frontend**

![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)

- **React** - UI Library
- **Vite** - Build tool
- **TailwindCSS** - Utility-first CSS framework
- **Recharts** - Composable charting library for React components

### **Backend**

![Python](https://img.shields.io/badge/python-3670A0?style=for-the-badge&logo=python&logoColor=ffdd54)
![FastAPI](https://img.shields.io/badge/FastAPI-005571?style=for-the-badge&logo=fastapi)
![Pydantic](https://img.shields.io/badge/Pydantic-E92063?style=for-the-badge&logo=pydantic&logoColor=white)

- **FastAPI** - High-performance async API framework
- **Pydantic** - Data validation and serialization
- **PyJWT** - JSON Web Token implementation
- **Polars** - Blazingly fast DataFrames

### **Database & Infrastructure**

![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/postgresql-%23316192.svg?style=for-the-badge&logo=postgresql&logoColor=white)

- **Supabase** - PostgreSQL database with auth handling

## CI/CD Pipeline

This project uses a CI/CD workflow built with **GitHub Actions** and **Render**:

- **CI (GitHub Actions):** on every push/PR to `main`, the pipeline runs backend lint, type-checking and tests, builds the backend image, and runs frontend lint/type-check/build. On `main` it then applies new database migrations.
- **CD (Render):** both services are described in [`render.yaml`](./render.yaml). Render deploys `main` **only after every check passes**, and only the service whose files changed.

---

### **Development Process**

To accelerate development, the first version of the UI was scaffolded using Lovable.
From there, the application was iteratively redesigned, extended, and connected to a custom backend API, including authentication, analytics endpoints, and state handling.

The final implementation reflects deliberate architectural and UX decisions beyond the initial scaffold.

Crucially, the entire backend and database development was performed manually, ensuring a robust and custom-tailored solution.

## Project Structure

```bash
budgeting_dashboard/
├── src/
│   ├── backend/                    # FastAPI backend
│   │   ├── backend_server.py       # Main application (middleware + routers)
│   │   ├── Dockerfile              # Container build
│   │   ├── auth/                   # API-key + JWT authentication
│   │   ├── routers/                # API endpoints (one file per domain)
│   │   ├── schemas/                # Pydantic models
│   │   ├── helper/                 # Utilities + calculations/
│   │   ├── data/                   # Supabase client factory
│   │   └── tests/                  # Automated tests
│   └── frontend/                   # React + Vite frontend
│       └── src/
│           ├── main.tsx            # Application entry point
│           ├── pages/              # Route components
│           ├── components/         # UI components (ui/, layout/, …)
│           ├── contexts/           # Auth / User / Privacy
│           └── lib/api/            # API client, endpoints, types
├── supabase/                       # Database as code
│   ├── migrations/                 # Versioned schema migrations
│   └── functions/                  # Edge Functions
├── scripts/                        # Scheduled jobs run on a Raspberry Pi (FX refresh, T212 sync, …)
├── docs/                           # backend / frontend / database docs
└── README.md
```

## Documentation

- **[docs/backend](./docs/backend/README.md)** — auth, rate limiting, routers, schemas, DB access.
- **[docs/frontend](./docs/frontend/README.md)** — state, API client, routing, patterns.
- **[docs/database](./docs/database/README.md)** — data model + the Supabase migration workflow.
- **[docs/scripts](./docs/scripts/README.md)** — scheduled jobs on the Raspberry Pi and the `bd` CLI.
- Live API reference: Swagger at `/docs`, ReDoc at `/redoc` on the running backend.
- **Changelog** — [`src/frontend/src/content/changelog.ts`](./src/frontend/src/content/changelog.ts), shown in the app at `/changelog` (What's new). A PR that changes what users see adds its bullets there. `node src/frontend/scripts/release-notes.mjs <version>` prints a release as Markdown for the GitHub Release.

## Also included

- **OAuth Authentication** - Sign in with GitHub
- **AI Voice Transaction Ingestion** - An n8n workflow uses Groq for transcription and GPT-4o for transaction logic, fetches user context, and automatically categorizes and creates transactions in the database from phone/watch voice input

## License

This project is licensed under the **MIT License** - see the [LICENSE](./LICENSE.md) file for details.
