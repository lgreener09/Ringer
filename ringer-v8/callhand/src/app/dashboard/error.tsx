"use client";

export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <section className="card stack" role="alert">
      <h2>We couldn’t load this page</h2>
      <p>Your latest records may be missing. Reload the page before submitting changes again.</p>
      <div className="row">
        <button className="btn" type="button" onClick={reset}>Try again</button>
        <a className="btn secondary" href="/dashboard">Back to overview</a>
      </div>
    </section>
  );
}
