/** The Project home link shows Oya’s published compliance status independently of project settings. */
import { Clock3, ShieldCheck } from 'lucide-react';
import { SOC_2_LABEL, TRUST_CENTER_URL } from '@/lib/site';
import styles from './project-trust.module.css';

/** One keyboard stop opens the Trust Center for both visible statuses. */
export function ProjectTrust() {
  return (
    <a href={TRUST_CENTER_URL} className={styles.link}>
      <span className={styles.title}>Oya Trust Center</span>{' '}
      <span className={styles.claim}>
        <ShieldCheck className={styles.hipaaIcon} aria-hidden="true" />
        <span>HIPAA compliant</span>
      </span>{' '}
      <span className={styles.claim}>
        <Clock3 className={styles.socIcon} aria-hidden="true" />
        <span>{SOC_2_LABEL}</span>
      </span>
    </a>
  );
}
