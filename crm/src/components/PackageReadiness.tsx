import './PackageReadiness.css';
import type { packageAssessment } from '../../../shared/quotePackages';

/** Uses the same assessment as proposal publication; never grants authorization. */
export default function PackageReadiness({ assessment, editing = false }: {
  assessment: ReturnType<typeof packageAssessment>; editing?: boolean;
}) {
  return <div className={`package-readiness${assessment.complete ? ' is-ready' : ''}`} aria-live="polite">
    <strong>{assessment.complete ? editing ? 'Ready for your package review' : 'Ready to prepare proposal' : 'Complete before proposing'}</strong>
    {!!assessment.problems.length && <ul>{assessment.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
    {editing && !assessment.complete && <p>You can save this option as a draft and finish it later.</p>}
    {!!assessment.internalFlags.length && <p className="package-internal-flag">Commission setup pending · Internal follow-up. This does not block a complete proposal.</p>}
  </div>;
}
