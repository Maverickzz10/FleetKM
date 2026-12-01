# AGENTS.md — Vehicle KM Management System

This file contains the authoritative **Working Rules**, **Decisions**, and **Step Roadmap** for the Vehicle KM Management System. Read and follow these rules on every turn.

---

## WORKING RULES

- `docs/overview.txt` is the specification. The **DECISIONS** below override it where they differ.
- Build only the current step requested by the user. Do not add features from later steps or build ahead without an explicit prompt.
- Use current stable versions. Keep the agreed **React + Vite + TypeScript + Express + Drizzle ORM + PostgreSQL (Cloud SQL)** workspace stack (overriding the Next.js / Prisma / Better Auth / Supabase draft references in `docs/overview.txt`). Do not use Prisma Accelerate.
- Use TypeScript strict mode. Validate all input on the server with Zod.
- Keep business rules in a service layer. API route handlers only check the login/session, permissions, and Zod input, call a service, and return the result.
- Check permissions and record ownership on the server for every action.
- Never put secrets in code or Git. Maintain `.env.example`.
- Automated tests must use a separate test database and must refuse to run against any other (development or production) database.
- Ask before deleting data, changing a decision, or adding a paid service.
- If the specification is unclear or contradicts itself, ask. Do not guess.
- At the end of each build step: run lint, type check, automated tests, and build; summarize the changes; list anything the user must do manually; explain how to try it; and stop.

---

## DECISIONS

1. **Awaiting Reading Status**: Add trip status `AWAITING_READING` for `"I don't have the reading"`. It blocks the vehicle (unique active/awaiting-reading per vehicle) but does not block the driver, and accepts no fuel or reserve entries.
2. **Estimated Closures**: A closure by an admin, or a later closure of an `AWAITING_READING` trip by its driver, is marked `is_estimated = true` unless that person confirms the reading is from the actual end of the trip.
3. **Cancellation Guard**: A trip with fuel or reserve entries cannot be cancelled.
4. **Unrecorded Reserve Points**: An unrecorded reserve point is left out. Mileage is measured between known reserve points, counting all fuel filled between them.
5. **Configurable Thresholds**: A trip is considered incomplete after **12 hours**. A trip distance or unlogged gap over **500 km** requires confirmation. Both values are configurable in settings.
6. **Reminders**: Reminders are **in-app only** for now.
7. **Dates & Timezones**: Reports use the **trip start date**. Store all timestamps in **UTC**; display and group them in **`Asia/Kolkata`**.
8. **Hosting & Use**:
   - **Hosting**: AI Studio / Google Cloud Run with Cloud SQL (PostgreSQL) — Developer edition free scale-to-zero tier.
   - **Use**: Personal or family fleet.
9. **Odometer Units**: Odometer readings are **whole kilometres** (integers).
10. **Authentication**: Users sign in with a **username** (which may be a phone number) and **password**. No SMS codes and no public sign-up.
11. **Service Reminders (Version 1)**: Until maintenance records are built in a later release, service reminders use an optional `next_service_km` and `next_service_date` stored on each vehicle.
12. **Late Reserve Entry**: A driver may enter a reserve reading late, within the same active trip, by ticking `"Entering this late"`. It may be lower than fuel readings already recorded in that trip, but not lower than the trip's starting KM or an earlier reserve reading. Flag it as a late entry.

---

## VISUAL DIRECTION (VERSION 1)

- **High-contrast utilitarian fleet interface**: Clean light daylight surfaces (`#F8FAFC` / `#FFFFFF`), `#0F172A` primary ink, semantic status colors paired with explicit text labels, `Plus Jakarta Sans` + `DM Sans` + `JetBrains Mono` (`tabular-nums` for all odometers, distances, and timestamps), single-elevation cards, unboxed metadata with `·` separators, desktop sidebar + dense tables, and phone-first thumb-zone navigation (`>= 44x44px` touch targets, fixed chrome `<= 15%` viewport height).

---

## VERSION 1 STEP PLAN (EXECUTE ONLY ON USER PROMPT)

- **Step 1**: Foundation, Cloud SQL (PostgreSQL) + Drizzle setup, username/password auth (`scrypt` + server-verified sessions), Admin/Driver RBAC, configurable settings (`12h`, `500km`), responsive shell, and isolated test DB harness.
- **Step 2**: Vehicle management (CRUD, expiry dates, optional next service KM/date, status, printable QR code) & Driver management (accounts, password reset, licence expiry, status) + availability list.
- **Step 3**: Core trip start/end/cancel, `AWAITING_READING` flow, unlogged gap detection, 500 km confirmation guard, and QR code deep-linking (`/vehicles/:id/trip`).
- **Step 4**: Incomplete trips, atomic next-driver takeover with odometer photo upload, admin closure with reason, original-driver confirmation/dispute flow, admin correction approval + cascading adjustment, and immutable `audit_logs`.
- **Step 5**: Trip history, `Asia/Kolkata` trip-start-date reports (`Confirmed` vs `Estimated` vs `Unlogged/Unassigned`), CSV export, in-app reminders, and PWA installability.
