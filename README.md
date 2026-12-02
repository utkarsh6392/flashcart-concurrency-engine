# FlashCart — High-Concurrency Flash Sale & Ticketing Engine

![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20_Alpine-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-1.27_Alpine-009639?style=flat-square&logo=nginx&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7_Alpine-DC382D?style=flat-square&logo=redis&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16_Alpine-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prometheus](https://img.shields.io/badge/Prometheus-v2.55-E6522C?style=flat-square&logo=prometheus&logoColor=white)
![Grafana](https://img.shields.io/badge/Grafana-v11.3-F46800?style=flat-square&logo=grafana&logoColor=white)

FlashCart is a production-hardened, multi-container Docker architecture built to prevent inventory overselling during high-concurrency flash-sale traffic bursts. It pairs Nginx round-robin load balancing with horizontally scaled stateless Node.js API replicas, atomic Redis Lua inventory locking, durable PostgreSQL persistence, automated `pg_dump` backups, and pre-provisioned Prometheus and Grafana observability.

---

## System Architecture

```text
                             Host Machine (Windows / macOS / Linux)
                  +---------------------------------------------------------+
                  |  :8080                   :9090                   :3000  |
                  +----|-----------------------|-----------------------|----+
                       |                       |                       |
   ====================|=======================|=======================|====================
   Private Bridge Network: flashcart-net       |                       |
                       v                       v                       v
             +-------------------+    +-----------------+     +-----------------+
             |  flashcart-nginx  |    |   prometheus    |<----|     grafana     |
             |  (Non-root nginx) |    |   (scrapes 5s)  |     | (pre-built UI)  |
             |  Static UI + LB   |    +--------+--------+     +-----------------+
             +----+---------+----+             |
                  |         |        /metrics  |  /metrics
       round-robin|         |         +--------+--------+
                  v         v         v                 v
        +-----------------+  +-----------------+
        | flashcart-api-1 |  | flashcart-api-2 |
        | (Non-root node) |  | (Non-root node) |
        +----+-------+----+  +----+-------+----+
             |       |            |       |
             +-------+-----+------+-------+
                     |     |
    Atomic Lua DECR  |     |  Confirmed Order Writes (CTE)
                     v     v
       +------------------+ +------------------+      pg_dump (scheduled)     +------------------+
       | flashcart-redis  | |   flashcart-db   |<-----------------------------| flashcart-backup |
       | (redis:7-alpine) | | (postgres:16-alp)|                              |  (alpine sidecar)|
       +------------------+ +--------+---------+                              +--------+---------+
                                     |                                                 |
                                     v                                                 v
                            [postgres_data vol]                                [./backups bind]
```

### Container Inventory

| Service | Container Name | Image / Base | Host Port | Role |
| --- | --- | --- | --- | --- |
| `nginx` | `flashcart-nginx` | `nginx:1.27-alpine` | `8080:80` | Static UI hosting + round-robin API load balancer |
| `backend-1` | `flashcart-api-1` | `node:20-alpine` | Internal only | Stateless Express API replica #1 + `/metrics` |
| `backend-2` | `flashcart-api-2` | `node:20-alpine` | Internal only | Stateless Express API replica #2 + `/metrics` |
| `redis` | `flashcart-redis` | `redis:7-alpine` | Internal only | Atomic Lua stock lock & high-speed inventory cache |
| `database` | `flashcart-db` | `postgres:16-alpine` | Internal only | Durable item catalog & confirmed orders ledger |
| `backup` | `flashcart-backup` | `alpine:3.20` | Internal only | Scheduled `pg_dump` sidecar with rolling retention |
| `prometheus` | `flashcart-prometheus` | `prom/prometheus:v2.55.1` | `9090:9090` | Time-series metrics scraper (`5s` interval) |
| `grafana` | `flashcart-grafana` | `grafana/grafana:11.3.0` | `3000:3000` | Pre-provisioned live telemetry dashboard |

---

## Project Structure

```text
flashcart-concurrency-engine/
├── compose.yaml                         # Orchestrates all services, network, volumes, limits & healthchecks
├── .env.example                         # Environment variable template
├── .gitignore                           # Excludes .env, local SQL dumps, and node_modules
├── .dockerignore                        # Keeps Docker build contexts minimal
├── README.md
├── nginx/
│   ├── Dockerfile                       # Hardened Alpine Nginx running as non-root user (nginx)
│   ├── nginx.conf                       # Core worker, gzip, and /tmp runtime paths
│   └── default.conf                     # Round-robin upstream to backend-1 & backend-2 + static SPA routing
├── backend/
│   ├── Dockerfile                       # Hardened Node.js 20 Alpine running as non-root user (node)
│   ├── package.json                     # Express, pg, ioredis, prom-client
│   └── src/
│       ├── server.js                    # API routes, node identity header, Prometheus instrumentation
│       ├── redis.js                     # Atomic Lua check-and-decrement script + compensating release
│       ├── db.js                        # PostgreSQL connection pool, CTE order persistence & reset
│       └── metrics.js                   # Custom Prometheus counters and latency histograms
├── frontend/
│   ├── index.html                       # Editorial telemetry UI, inventory grid, spike tester & order ledger
│   ├── styles.css                       # High-contrast monochrome Swiss-inspired stylesheet
│   └── app.js                           # Parallel 100-user spike runner & live telemetry polling
├── db/
│   └── init.sql                         # Schema DDL, indexes, and 3 pre-seeded flash-sale items
├── backup/
│   ├── Dockerfile                       # Lightweight Alpine container with postgresql16-client
│   └── backup.sh                        # Atomic timestamped pg_dump loop with automatic retention pruning
├── monitoring/
│   ├── prometheus/
│   │   └── prometheus.yml               # Scrape configuration for backend-1 and backend-2
│   └── grafana/
│       ├── dashboards/
│       │   └── flashcart-dashboard.json # Pre-built dashboard (RPS, Confirmed vs 409, p50/p95 latency, cache)
│       └── provisioning/
│           ├── datasources/
│           │   └── prometheus.yml       # Auto-provisioned Prometheus datasource
│           └── dashboards/
│               └── dashboard.yml        # Auto-provisioned dashboard provider
└── backups/
    └── .gitkeep                         # Bind-mounted target directory for automated .sql dumps
```

---

## Key Architectural Decisions

1. **Atomic Redis Lua Script Over Database Row Locks**
   - Under 100+ simultaneous checkout requests for 5–15 units, PostgreSQL row-level locks (`SELECT ... FOR UPDATE`) serialize connections and inflate tail latency.
   - FlashCart executes a single atomic Lua script (`GET -> verify > 0 -> DECR`) inside Redis's single-threaded event loop, guaranteeing **0 oversold units** with sub-10ms decision latency.
   - Only requests that win an atomic Redis slot write to PostgreSQL. If the database write fails, a compensating `INCR` returns the unit to Redis.

2. **Production Container Hardening**
   - **Network Isolation:** Only Nginx (`8080`), Prometheus (`9090`), and Grafana (`3000`) publish host ports. API replicas, Redis, PostgreSQL, and the backup sidecar operate exclusively inside the private `flashcart-net` bridge network.
   - **Non-Root Execution:** Both Node.js replicas run as UID `1000` (`node`), and Nginx runs as UID `101` (`nginx`) with `cap_net_bind_service` scoped strictly to the binary.
   - **Bounded Resources & Resilience:** Every service specifies explicit CPU and memory caps (`deploy.resources.limits`) and `restart: unless-stopped`.
   - **Deterministic Startup Ordering:** API replicas and the backup sidecar wait for live `pg_isready` and `redis-cli ping` healthchecks (`condition: service_healthy`) before accepting traffic.

3. **Zero-Config Observability & Automated Backups**
   - Both API nodes expose `/metrics` for Prometheus, tracking per-node request rate, confirmed orders vs. `409 Sold Out` rejections, Redis cache hits/misses, and p50/p95 latencies.
   - Grafana boots directly into the pre-provisioned FlashCart dashboard with no manual datasource setup required.
   - The `flashcart-backup` sidecar writes atomic timestamped `.sql` backups to `./backups` every 5 minutes (configurable) and retains the 10 most recent dumps.

---

## Prerequisites

- **Docker Engine & Docker Compose v2** (Docker Desktop on Windows/macOS, or Docker Engine + `docker-compose-plugin` on Linux)
- **Git**
- Available local ports: `8080` (App), `9090` (Prometheus), `3000` (Grafana)

---

## Quick Start (Run on Your Machine)

### 1. Clone the Repository

```bash
git clone [https://github.com/](https://github.com/)<YOUR-USERNAME>/flashcart-concurrency-engine.git
cd flashcart-concurrency-engine
```

### 2. Create Environment File

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

**macOS / Linux:**
```bash
cp .env.example .env
```

### 3. Build and Start the Full Stack

```bash
docker compose up --build -d
```

### 4. Confirm All Containers Are Healthy

```bash
docker compose ps
```

Wait 10–15 seconds until `flashcart-db`, `flashcart-redis`, `flashcart-api-1`, and `flashcart-api-2` report **healthy** and all other services report **Up**.

---

## Accessing Services & Running the Demo

| Interface | URL | Credentials / Notes |
| --- | --- | --- |
| **FlashCart Web UI** | `http://localhost:8080` | Reverse-proxied via Nginx |
| **Prometheus** | `http://localhost:9090` | Open `Status -> Targets` to verify both API nodes are `UP` |
| **Grafana Dashboard** | `http://localhost:3000` | Opens directly to FlashCart dashboard (`admin` / `flashcart` to edit) |

### Step-by-Step Demo Walkthrough

1. Open `http://localhost:8080` and verify the top telemetry bar shows **Redis: Connected**, **PostgreSQL: Connected**, and the active handling node (`flashcart-api-1` or `flashcart-api-2`).
2. Click **Refresh State** a few times to observe Nginx round-robin switching between `flashcart-api-1` and `flashcart-api-2`.
3. Under **Concurrency Stress-Test**, select any pre-seeded item (*iPhone 16 Pro — 10 units*, *Coldplay VIP Pass — 15 units*, or *PS5 Pro Limited — 5 units*) and click **Run 100-User Spike**.
4. Verify the results ledger:
   - **Confirmed Orders** equals the exact available stock.
   - **Oversold Units** is strictly `0`.
   - Remaining requests return **409 Sold Out**.
   - **Nginx Upstream Distribution** displays the live request split between `flashcart-api-1` and `flashcart-api-2`.
5. Open `http://localhost:3000` to inspect live Requests/sec, Confirmed vs. Sold-Out rates, p50/p95 latency curves, and Redis cache operations in Grafana.
6. Click **Reset Inventory** in the UI to restore stock and clear PostgreSQL orders for another test run.

---

## API Reference

All routes are served through Nginx at `http://localhost:8080` and include the `X-Served-By` response header identifying the handling backend replica.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns PostgreSQL & Redis connectivity, latency, and handling node hostname |
| `GET` | `/api/items` | Lists flash-sale items with live stock read from Redis (hydrates on cache miss) |
| `POST` | `/api/buy/:itemId` | Atomically reserves 1 unit via Redis Lua script and persists confirmed order (`201`) or returns `409` if sold out |
| `GET` | `/api/orders?limit=100` | Returns recent confirmed orders committed to PostgreSQL |
| `POST` | `/api/reset` | Truncates orders and restores initial stock in both PostgreSQL and Redis |

---

## Production Hardening Verification Commands

**1. Verify Non-Root Container Users (`node` and `nginx`):**
```bash
docker exec flashcart-api-1 id
docker exec flashcart-api-2 id
docker exec flashcart-nginx id
```

**2. Verify Network Isolation (Only Nginx, Prometheus, Grafana Bind Host Ports):**
```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

**3. Verify Round-Robin Load Balancing:**
```powershell
# PowerShell
1..6 | ForEach-Object { (Invoke-RestMethod http://localhost:8080/api/health).node }
```
```bash
# macOS / Linux
for i in {1..6}; do curl -s http://localhost:8080/api/health | grep -o '"node":"[^"]*"'; done
```

**4. Verify Resource Limits & Automated PostgreSQL Backups:**
```bash
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"
docker logs flashcart-backup --tail 10
```

**5. Verify Data Persistence Across Container Restarts:**
```bash
docker compose down
docker compose up -d
curl -s http://localhost:8080/api/orders
```

---

## Stopping & Cleanup

```bash
# Stop containers while preserving PostgreSQL, Prometheus, and Grafana volumes
docker compose down

# Stop containers AND remove all named volumes for a completely clean slate
docker compose down -v
```

---

## Troubleshooting

- **Port already in use (`8080`, `9090`, or `3000`):** Update the left-hand host port mapping in `compose.yaml` (for example, `"8081:80"` for Nginx) and re-run `docker compose up -d`.
- **Changes to frontend/Nginx config not reflected:** Rebuild without cache using `docker compose build --no-cache nginx && docker compose up -d --force-recreate nginx`.
- **Inspect live logs for all services:** Run `docker compose logs -f`.
