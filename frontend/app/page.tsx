"use client";

import { FormEvent, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { User } from "@/lib/types";
import { authenticatedLanding, useAuth } from "@/components/AuthProvider";
import { Notice } from "@/components/Ui";

export default function LoginPage() {
  const [loginIdentifier,setLoginIdentifier]=useState(""); const [password,setPassword]=useState(""); const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
  const {user,refresh,loading}=useAuth(); const router=useRouter();
  const [registrationEnabled, setRegistrationEnabled] = useState<boolean | null>(null);
  const [registrationError, setRegistrationError] = useState("");
  const [registrationLoading, setRegistrationLoading] = useState(true);
  const [registrationRetry, setRegistrationRetry] = useState(0);
  const [registered, setRegistered] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    setRegistrationLoading(true);
    setRegistrationError("");
    setRegistrationEnabled(null);
    setRegistered(new URLSearchParams(window.location.search).get("registered") === "1");
    api<{ enabled: boolean }>("/auth/register/teacher", { signal: request.signal })
      .then(result => {
        if (request.signal.aborted) return;
        if (typeof result?.enabled !== "boolean") throw new Error("Invalid registration availability response");
        setRegistrationEnabled(result.enabled);
      })
      .catch(() => {
        if (!request.signal.aborted) setRegistrationError("Unable to check teacher registration availability. Please retry. You can still try signing in.");
      })
      .finally(() => { if (!request.signal.aborted) setRegistrationLoading(false); });
    return () => request.abort();
  }, [registrationRetry]);
  useEffect(()=>{ if(!loading && user) router.replace(authenticatedLanding(user)); },[user,loading,router]);
  async function submit(event:FormEvent){ event.preventDefault(); setBusy(true); setError(""); try { const result=await api<{user:User}>("/auth/login",{method:"POST",body:JSON.stringify({login_identifier:loginIdentifier,password})}); await refresh(); router.replace(authenticatedLanding(result.user)); } catch(error){ setError(error instanceof Error?error.message:"Unable to sign in"); } finally {setBusy(false);} }
  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-brand">
          <Image src="/lotus_logo_new.png" alt="Lotus Smart Study - Learn, Think, Grow" width={300} height={200} className="login-logo" priority />
        </div>
        <div className="login-content">
          <p className="eyebrow">Textbook-grounded assessment</p>
          <h1>Welcome back</h1>
          <p className="muted">Sign in to your Lotus Smart Study workspace.</p>
          {registered && <Notice kind="success">Your teacher account is ready. Sign in with your email and password.</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
          <form onSubmit={submit} className="stack login-form">
            <label>Email or login ID<input autoComplete="username" required value={loginIdentifier} onChange={event => setLoginIdentifier(event.target.value)} placeholder="Enter your email or login ID" /></label>
            <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter your password" /></label>
            <button disabled={busy}>{busy ? "Signing in..." : "Sign in securely"}</button>
          </form>
          {registrationEnabled && <Link className="button secondary teacher-register-link" href="/register/teacher">Register as Teacher</Link>}
          {registrationLoading && <p className="muted" role="status">Checking teacher registration availability...</p>}
          {!registrationLoading && registrationEnabled === false && <Notice>New teacher registration is currently closed.</Notice>}
          {registrationError && <>
            <Notice kind="error">{registrationError}</Notice>
            <button type="button" className="secondary teacher-register-link" disabled={registrationLoading} onClick={() => { setRegistrationLoading(true); setRegistrationRetry(value => value + 1); }}>Retry registration availability</button>
          </>}
          <p className="login-footnote">Teacher-controlled assessments | Secure student access</p>
        </div>
      </section>
    </main>
  );
}
