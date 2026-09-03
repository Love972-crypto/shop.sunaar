"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  AdminApiError,
  type AdminLoginChallenge,
  type AdminSession,
  beginAdminLogin,
  createAdminProduct,
  logoutAdmin,
  readAdminSession,
  uploadAdminProductMedia,
  verifyAdminTwoFactor,
} from "../lib/admin-api";
import CatalogueWorkspace from "./catalogue-workspace";
import InventoryWorkspace from "./inventory-workspace";
import OrdersWorkspace from "./orders-workspace";
import ReturnsWorkspace from "./returns-workspace";

type ConsolePhase = "checking" | "anonymous" | "authenticated";
type ConsoleView = "overview" | "catalogue" | "inventory" | "orders" | "returns";

const modules = [
  { code: "01", title: "Catalogue", copy: "Jewellery, collections, options and campaign media", state: "Local demo" },
  { code: "02", title: "Inventory", copy: "Synthetic stock, reservations and audited adjustments", state: "Local demo" },
  { code: "03", title: "Orders", copy: "Mock payments, packing and shipment timelines", state: "Local demo" },
  { code: "04", title: "Returns", copy: "Simulated QC, refunds, notifications and recovery", state: "Local demo" },
] as const;

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function messageFor(error: unknown): string {
  if (!(error instanceof AdminApiError)) return "Something went wrong. Please try again.";
  if (error.code === "INVALID_CREDENTIALS") return "Email or password is incorrect.";
  if (error.code === "ADMIN_LOCKED") return "Access is temporarily locked after repeated failed attempts.";
  if (error.status === 429) return "Too many sign-in attempts. Wait one minute, then retry.";
  if (error.code === "INVALID_TOTP" || error.code === "INVALID_LOGIN_CHALLENGE") {
    return "The security code was not accepted. Start sign-in again for a fresh challenge.";
  }
  if (error.status === 401) return "Your secure session has expired. Sign in again.";
  return error.message;
}

function authenticationEmail(value: string): string {
  const normalised = value.trim().toLowerCase();
  return normalised === "owner@sunaar.local" ? "owner@sunaar.local" : normalised;
}

function displayEmail(value: string): string {
  return value === "owner@sunaar.local" ? "owner@sunaar.local" : value;
}

export default function AdminConsole() {
  const [phase, setPhase] = useState<ConsolePhase>("checking");
  const [activeView, setActiveView] = useState<ConsoleView>("overview");
  const [session, setSession] = useState<AdminSession | null>(null);
  const [challenge, setChallenge] = useState<AdminLoginChallenge | null>(null);
  const [email, setEmail] = useState("owner@sunaar.local");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const checkSession = useCallback(async () => {
    try {
      const current = await readAdminSession();
      setSession(current);
      setPhase("authenticated");
    } catch (sessionError) {
      if (sessionError instanceof AdminApiError && sessionError.status === 401) {
        setSession(null);
        setPhase("anonymous");
        return;
      }
      setSession(null);
      setPhase("anonymous");
      setError(messageFor(sessionError));
    }
  }, []);

  useEffect(() => {
    const task = window.setTimeout(() => void checkSession(), 0);
    return () => window.clearTimeout(task);
  }, [checkSession]);

  useEffect(() => {
    if (!challenge) return;
    const task = window.setTimeout(() => codeRef.current?.focus(), 0);
    return () => window.clearTimeout(task);
  }, [challenge]);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const submittedPassword = password;
    setPassword("");
    try {
      const nextChallenge = await beginAdminLogin(authenticationEmail(email), submittedPassword);
      setChallenge(nextChallenge);
      setCode("");
    } catch (loginError) {
      setError(messageFor(loginError));
    } finally {
      setBusy(false);
    }
  }

  async function submitTwoFactor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      const verified = await verifyAdminTwoFactor(challenge.challengeToken, code);
      setSession(verified);
      setChallenge(null);
      setCode("");
      setPhase("authenticated");
    } catch (verifyError) {
      setChallenge(null);
      setCode("");
      setError(messageFor(verifyError));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError(null);
    try {
      await logoutAdmin();
    } catch (logoutError) {
      if (!(logoutError instanceof AdminApiError) || logoutError.status !== 401) {
        setError(messageFor(logoutError));
        setBusy(false);
        return;
      }
    }
    setSession(null);
    setActiveView("overview");
    setChallenge(null);
    setPassword("");
    setCode("");
    setPhase("anonymous");
    setBusy(false);
  }

  if (phase === "checking") {
    return (
      <main className="auth-shell is-checking">
        <div className="console-loader" role="status" aria-live="polite">
          <span className="loader-mark" aria-hidden="true">S</span>
          <p>Verifying secure session</p>
        </div>
      </main>
    );
  }

  if (phase === "anonymous" || !session) {
    return (
      <main className="auth-shell">
        <section className="auth-art" aria-label="Sunaar Demo Commerce Console">
          <div className="auth-grain" aria-hidden="true" />
          <div className="auth-orbit orbit-one" aria-hidden="true" />
          <div className="auth-orbit orbit-two" aria-hidden="true" />
          <p className="auth-wordmark">Sunaar</p>
          <div className="auth-art-copy">
            <p className="eyebrow">PRIVATE LOCAL DEMO / 01</p>
            <h1>Control,<br />cut to light.</h1>
            <p>Catalogue, synthetic stock and every simulated commerce state—held behind one secure local layer.</p>
          </div>
          <p className="auth-caption">JEWELLERY, CRAFTED TO ENDURE · AUTHORIZED TEAM ONLY</p>
        </section>

        <section className="auth-panel" aria-labelledby="access-title">
          <div className="auth-panel-top">
            <span>SECURE CONSOLE</span>
            <Link href="/status">System status <span aria-hidden="true">↗</span></Link>
          </div>
          <div className="auth-form-wrap">
            <p className="eyebrow">{challenge ? "STEP 02 / IDENTITY" : "STEP 01 / CREDENTIALS"}</p>
            <h2 id="access-title">{challenge ? "Verification." : "Demo console access."}</h2>
            <p className="auth-intro">
              {challenge
                ? `Enter the current code from the authenticator registered for ${email}.`
                : "Sign in with the private owner account. A time-based security code is required next."}
            </p>

            {error ? <p className="form-error" role="alert">{error}</p> : null}

            {challenge ? (
              <form onSubmit={submitTwoFactor} className="auth-form">
                <label htmlFor="admin-code">6-digit code</label>
                <input
                  ref={codeRef}
                  id="admin-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  minLength={6}
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
                  placeholder="000000"
                  required
                />
                <small>Challenge expires {formatDate(challenge.expiresAt)}</small>
                <button type="submit" className="auth-submit" disabled={busy || code.length !== 6}>
                  <span>{busy ? "Verifying…" : "Open console"}</span>
                  <span aria-hidden="true">→</span>
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setChallenge(null);
                    setCode("");
                    setError(null);
                  }}
                  disabled={busy}
                >
                  Use different credentials
                </button>
              </form>
            ) : (
              <form onSubmit={submitCredentials} className="auth-form">
                <label htmlFor="admin-email">Work email</label>
                <input
                  id="admin-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
                <label htmlFor="admin-password">Password</label>
                <input
                  id="admin-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  minLength={12}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button type="submit" className="auth-submit" disabled={busy}>
                  <span>{busy ? "Checking…" : "Continue securely"}</span>
                  <span aria-hidden="true">→</span>
                </button>
              </form>
            )}
          </div>
          <div className="auth-assurance">
            <span><i aria-hidden="true" /> Signed HttpOnly session</span>
            <span><i aria-hidden="true" /> TOTP protected</span>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="console-shell">
      <aside className="console-sidebar">
        <div>
          <p className="wordmark">Sunaar</p>
          <p className="sidebar-label">DEMO COMMERCE CONSOLE</p>
        </div>
        <nav aria-label="Admin modules">
          <button
            className={activeView === "overview" ? "is-active" : undefined}
            type="button"
            aria-pressed={activeView === "overview"}
            onClick={() => setActiveView("overview")}
          ><span>Overview</span><i>01</i></button>
          {modules.map((module, index) => (
            <button
              className={activeView === module.title.toLowerCase() ? "is-active" : undefined}
              type="button"
              key={module.title}
              aria-pressed={activeView === module.title.toLowerCase()}
              aria-label={["Catalogue", "Inventory", "Orders", "Returns"].includes(module.title) ? `Open ${module.title}` : `${module.title}, opens on ${module.state}`}
              onClick={() => {
                if (module.title === "Catalogue") setActiveView("catalogue");
                if (module.title === "Inventory") setActiveView("inventory");
                if (module.title === "Orders") setActiveView("orders");
                if (module.title === "Returns") setActiveView("returns");
              }}
              disabled={!["Catalogue", "Inventory", "Orders", "Returns"].includes(module.title)}
            >
              <span>{module.title}</span><i>0{index + 2}</i>
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <Link href="/status"><span className="pulse-dot" aria-hidden="true" />System status</Link>
          <p>PRIVATE / LOCAL DEMO</p>
        </div>
      </aside>

      <section className="console-main" id="overview">
        <header className="console-topbar">
          <div>
            <p className="topbar-kicker">OPERATIONS / {activeView.toUpperCase()}</p>
            <p>{new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "2-digit", month: "long" }).format(new Date())}</p>
          </div>
          <div className="account-menu">
            <span className="secure-pill"><i aria-hidden="true" />2FA SECURED</span>
            <div>
              <strong>{session.user.displayName}</strong>
              <small>{session.user.roles.join(" · ")}</small>
            </div>
            <button type="button" onClick={() => void signOut()} disabled={busy}>Secure logout</button>
          </div>
        </header>

        {error ? <p className="form-error dashboard-error" role="alert">{error}</p> : null}

        {activeView === "catalogue" ? (
          <CatalogueWorkspace
            onBack={() => setActiveView("overview")}
            onCreateProduct={createAdminProduct}
            onUploadProductImage={(file) => uploadAdminProductMedia(file)}
            onSessionExpired={() => {
              setSession(null);
              setActiveView("overview");
              setPhase("anonymous");
              setError("Your secure session has expired. Sign in again.");
            }}
          />
        ) : activeView === "inventory" ? (
          <InventoryWorkspace
            onBack={() => setActiveView("overview")}
            onSessionExpired={() => {
              setSession(null);
              setActiveView("overview");
              setPhase("anonymous");
              setError("Your secure session has expired. Sign in again.");
            }}
          />
        ) : activeView === "orders" ? (
          <OrdersWorkspace
            onBack={() => setActiveView("overview")}
            onSessionExpired={() => {
              setSession(null);
              setActiveView("overview");
              setPhase("anonymous");
              setError("Your secure session has expired. Sign in again.");
            }}
          />
        ) : activeView === "returns" ? (
          <ReturnsWorkspace
            onBack={() => setActiveView("overview")}
            onSessionExpired={() => {
              setSession(null);
              setActiveView("overview");
              setPhase("anonymous");
              setError("Your secure session has expired. Sign in again.");
            }}
          />
        ) : (
          <>
        <section className="dashboard-hero">
          <div>
            <p className="eyebrow">GOOD TO SEE YOU / OWNER</p>
            <h1>Every promise,<br />in view.</h1>
          </div>
          <div className="session-proof">
            <span className="session-proof-index">01</span>
            <p>Authenticated control layer</p>
            <strong>{session.user.permissions.length}</strong>
            <small>ACTIVE PERMISSIONS</small>
          </div>
        </section>

        <section className="security-strip" aria-label="Session security">
          <div><span>IDENTITY</span><strong>{displayEmail(session.user.email)}</strong></div>
          <div><span>ROLE</span><strong>{session.user.roles.join(", ")}</strong></div>
          <div><span>IDLE WINDOW</span><strong>Until {formatDate(session.idleExpiresAt)}</strong></div>
          <div><span>ABSOLUTE EXPIRY</span><strong>{formatDate(session.expiresAt)}</strong></div>
        </section>

        <section className="module-grid" aria-label="Operations modules">
          {modules.map((module) => (
            <article id={module.title.toLowerCase()} key={module.title}>
              <div className="module-top"><span>{module.code} / MODULE</span><em>{module.state}</em></div>
              <div>
                <h2>{module.title}</h2>
                <p>{module.copy}</p>
              </div>
              {["Catalogue", "Inventory", "Orders", "Returns"].includes(module.title) ? (
                <button
                  className="module-launch"
                  type="button"
                  onClick={() => setActiveView(module.title.toLowerCase() as ConsoleView)}
                >
                  Open {module.title} <span aria-hidden="true">↗</span>
                </button>
              ) : <span className="module-arrow" aria-hidden="true">↗</span>}
            </article>
          ))}
        </section>

        <footer className="console-footer">
          <span>SESSION {session.id.slice(-8).toUpperCase()}</span>
          <span>SECURE SERVICE LAYER / AUDITED CHANGES</span>
          <Link href="/status">View system pulse →</Link>
        </footer>
          </>
        )}
      </section>
    </main>
  );
}
