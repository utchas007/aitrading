import type { SignalReview } from "@/lib/engine/signal-review";

const timestamp = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
  timeZoneName: "short",
});

const disposition = {
  buy: "text-emerald-300",
  sell: "text-rose-300",
  hold: "text-amber-300",
};

export function SignalReviewPanel({ reviews, pauseReason, autoExecute }: {
  reviews: SignalReview[];
  pauseReason: string | null;
  autoExecute?: boolean;
}) {
  return (
    <section aria-label="Signal reviews" className="min-w-0 rounded-xl border border-slate-800 bg-slate-950 p-5 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Signal reviews</h2>
        {autoExecute !== undefined && (
          <span className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300">
            {autoExecute ? "Auto-execution enabled" : "Signal only"}
          </span>
        )}
      </div>
      {pauseReason && <p className="mt-2 text-sm text-amber-300">{pauseReason}</p>}
      <div className="mt-4 max-h-[32rem] space-y-2 overflow-y-auto">
        {reviews.map(review => {
          const blocker = review.checks.find(check => !check.passed);
          return (
            <details key={`${review.symbol}-${review.reviewedAt}`} className="rounded-lg border border-slate-800 bg-slate-900">
              <summary className="cursor-pointer px-4 py-3">
                <span className="ml-1 font-semibold">{review.symbol}</span>
                <span className={`ml-3 text-sm font-semibold uppercase ${disposition[review.action]}`}>{review.action}</span>
                <span className="ml-3 text-sm text-slate-300">Strength {review.confidence}/100</span>
                <time className="ml-3 text-xs text-slate-400" dateTime={review.reviewedAt}>{timestamp.format(new Date(review.reviewedAt))}</time>
                {blocker && <span className="mt-1 block text-sm text-slate-300">{blocker.detail}</span>}
              </summary>
              <div className="space-y-4 border-t border-slate-800 px-4 py-3 text-sm">
                {review.candidate !== review.action && <p>Candidate {review.candidate.toUpperCase()}</p>}
                <dl className="space-y-2">
                  {review.checks.map(check => (
                    <div key={check.label}>
                      <dt className="text-slate-200">
                        {check.label}
                        <span className={`ml-2 text-xs ${check.passed ? "text-emerald-300" : "text-amber-300"}`}>{check.passed ? "Pass" : "Blocked"}</span>
                      </dt>
                      <dd className="break-words text-slate-400">{check.detail}</dd>
                    </div>
                  ))}
                </dl>
                {review.sources.length > 0 && (
                  <div>
                    <h3 className="font-medium">Official events</h3>
                    <ul className="mt-2 space-y-2">
                      {review.sources.map(event => (
                        <li key={`${event.url}-${event.publishedAt}`}>
                          <a href={event.url} target="_blank" rel="noopener noreferrer" className="text-sky-300 underline underline-offset-2">
                            {event.title}
                          </a>
                          <p className="text-xs text-slate-400">
                            {event.source} · Published {timestamp.format(new Date(event.publishedAt))} · First seen {timestamp.format(new Date(event.firstSeenAt))}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}
