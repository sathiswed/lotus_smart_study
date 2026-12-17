"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError, json } from "@/lib/api";
import { authenticatedLanding, useAuth } from "@/components/AuthProvider";
import { Notice, Spinner } from "@/components/Ui";

type RegistrationOptions = { enabled: boolean; classes: number[]; subjects: string[] };

const teacherTypes = [
  ["school_teacher", "School Teacher"],
  ["tuition_teacher", "Tuition Teacher"],
  ["independent_tutor", "Independent Tutor"],
] as const;

const registrationEndpoint = "/auth/register/teacher";

export default function TeacherRegistrationPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const submitting = useRef(false);
  const [options, setOptions] = useState<RegistrationOptions>();
  const [teacherType, setTeacherType] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (user) router.replace(authenticatedLanding(user));
  }, [router, user]);

  useEffect(() => {
    if (loading || user) return;
    const request = new AbortController();
    api<RegistrationOptions>(registrationEndpoint, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setOptions(result); })
      .catch(caught => {
        if (!request.signal.aborted) setError(caught instanceof ApiError ? caught.message : "Registration options could not be loaded. Refresh to try again.");
      });
    return () => request.abort();
  }, [loading, user]);

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => router.replace("/?registered=1"), 1800);
    return () => window.clearTimeout(timer);
  }, [router, success]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !options?.enabled || !options.subjects.length) return;
    setError("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const read = (name: string) => String(data.get(name) ?? "");
    const fullName = read("full_name").trim();
    const email = read("email").trim();
    const mobile = read("mobile").trim().replace(/[\s().-]/g, "");
    const institutionName = read("institution_name").trim();
    const location = read("location").trim();
    const classes = data.getAll("classes_handled").map(Number);
    const subjects = data.getAll("subjects_handled").map(String);
    const password = read("password");
    const confirmation = read("password_confirmation");

    if (!fullName || !location) return setError("Enter your full name and location.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setError("Enter a valid email address.");
    if (!/^\+?[0-9]{7,15}$/.test(mobile)) return setError("Enter a mobile number with 7 to 15 digits.");
    if (!teacherType || (teacherType !== "independent_tutor" && !institutionName)) {
      return setError("Choose how you teach and enter your institution name if required.");
    }
    if (!classes.length || !subjects.length) return setError("Select at least one class and one subject.");
    if (password.length < 12 || password.length > 256 || /\s/.test(password) ||
        !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) ||
        !/[^A-Za-z0-9\s]/.test(password)) {
      return setError("Use 12 to 256 characters with uppercase and lowercase letters, a number, and a symbol. Omit spaces.");
    }
    if (password !== confirmation) return setError("Passwords do not match.");

    submitting.current = true;
    setBusy(true);
    try {
      const result = await api<{ message: string }>(registrationEndpoint, {
        method: "POST",
        body: json({
          full_name: fullName,
          email,
          mobile,
          teacher_type: teacherType,
          institution_name: institutionName || null,
          location,
          classes_handled: classes,
          subjects_handled: subjects,
          password,
          password_confirmation: confirmation,
        }),
      });
      form.reset();
      setSuccess(result.message || "Your teacher account is ready.");
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "registration_disabled") {
        setOptions(current => current && { ...current, enabled: false });
      }
      setError(caught instanceof ApiError ? caught.message : "Registration could not be completed. Please try again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-card registration-card" aria-labelledby="registration-title">
        <div className="login-brand registration-brand">
          <Image src="/lotus_logo_new.png" alt="Lotus Smart Study - Learn, Think, Grow" width={300} height={200} className="login-logo" priority />
        </div>
        <div className="login-content">
          <h1 id="registration-title">Register as Teacher</h1>
          {success ? (
            <>
              <Notice kind="success">{success}</Notice>
              <Link href="/?registered=1" className="button">Sign in now</Link>
            </>
          ) : (
            <>
              {error && <Notice kind="error">{error}</Notice>}
              {(loading || user || (!options && !error)) && <Spinner label="Loading registration…" />}
              {options && !options.enabled && <Notice>Teacher registration is currently unavailable.</Notice>}
              {options?.enabled && !options.subjects.length && <Notice>Registration is unavailable until subjects are configured.</Notice>}
              {!loading && !user && options?.enabled && options.subjects.length > 0 && (
                <form className="stack login-form registration-form" onSubmit={submit}>
                  <fieldset disabled={busy} className="stack">
                    <legend>Personal information</legend>
                    <div className="registration-fields">
                      <label>Full name<input name="full_name" autoComplete="name" required maxLength={200} /></label>
                      <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={320} /></label>
                      <label>Mobile number<input name="mobile" type="tel" autoComplete="tel" required maxLength={32} /></label>
                      <label>Location<input name="location" autoComplete="address-level2" required maxLength={255} /></label>
                    </div>
                  </fieldset>
                  <fieldset disabled={busy} className="stack">
                    <legend>Professional information</legend>
                    <div className="registration-fields">
                      <label>Teacher type
                        <select name="teacher_type" required value={teacherType} onChange={event => setTeacherType(event.target.value)}>
                          <option value="">Select teacher type</option>
                          {teacherTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                        </select>
                      </label>
                      <label>Institution name{teacherType === "independent_tutor" ? " (optional)" : ""}
                        <input name="institution_name" autoComplete="organization" required={teacherType !== "independent_tutor"} maxLength={255} />
                      </label>
                    </div>
                    <fieldset>
                      <legend>Classes handled</legend>
                      <div className="registration-options">
                        {options.classes.map(level => <label className="option" key={level}><input type="checkbox" name="classes_handled" value={level} />Class {level}</label>)}
                      </div>
                    </fieldset>
                    <fieldset>
                      <legend>Subjects handled</legend>
                      <div className="registration-options">
                        {options.subjects.map(subject => <label className="option" key={subject}><input type="checkbox" name="subjects_handled" value={subject} />{subject}</label>)}
                      </div>
                    </fieldset>
                  </fieldset>
                  <fieldset disabled={busy} className="stack">
                    <legend>Account credentials</legend>
                    <p className="muted registration-password-rule" id="registration-password-rule">Use 12 to 256 characters with uppercase and lowercase letters, a number, and a symbol. Omit spaces.</p>
                    <div className="registration-fields">
                      <label>Password<input id="teacher-registration-password" name="password" type={showPasswords ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={256} aria-describedby="registration-password-rule" /></label>
                      <label>Confirm password<input id="teacher-registration-confirmation" name="password_confirmation" type={showPasswords ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={256} /></label>
                    </div>
                    <button className="secondary registration-password-toggle" type="button" onClick={() => setShowPasswords(value => !value)} aria-controls="teacher-registration-password teacher-registration-confirmation">
                      {showPasswords ? "Hide passwords" : "Show passwords"}
                    </button>
                  </fieldset>
                  <button type="submit" disabled={busy}>{busy ? "Creating account…" : "Create teacher account"}</button>
                </form>
              )}
              <p className="registration-sign-in">Already have an account? <Link href="/">Sign in</Link></p>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
