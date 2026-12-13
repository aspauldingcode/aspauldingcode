import { resume } from '@/content/resume';
import { HIRE_HREF } from '@/lib/hireIntent';

const name = resume.basics.name;

/** Shared by the homepage overlay and directly opened projects/previews. */
export default function MobileDetailHeader() {
  return (
    <nav className="mobile-detail-header no-print" aria-label="Portfolio">
      <div className="mobile-detail-header-row">
        <a className="hire-bar-name" href="/" aria-label={`Back to ${name}`}>{name}</a>
        <a className="hire-me" href={HIRE_HREF}>Hire me</a>
      </div>
    </nav>
  );
}
