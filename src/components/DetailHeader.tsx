import { resume } from '@/content/resume';
import { HIRE_HREF } from '@/lib/hireIntent';

const name = resume.basics.name;

/** Shared by the homepage overlay and directly opened projects/previews. */
export default function DetailHeader() {
  return (
    <nav className="detail-header no-print" aria-label="Portfolio">
      <div className="detail-header-row">
        <a className="hire-bar-name" href="/" aria-label={`Back to ${name}`}>{name}</a>
        <a className="hire-me" href={HIRE_HREF}>Hire me</a>
      </div>
    </nav>
  );
}
