/** The landing story starts with a familiar portal task and explains reuse before deployment terminology. */
import { SOC_2_LABEL, TRUST_CENTER_URL } from '@/lib/site';
import Link from 'next/link';
import { preload } from 'react-dom';
import { HERO_POSTER, HIPAA_LABEL, foundersCall } from './content';
import { Clock3, ShieldCheck } from 'lucide-react';
import { Arrow } from './arrow';
import { RecordedDemo } from './recorded-demo';
import styles from './hero.module.css';
import { Reveal } from '@/components/ui/reveal';

/** The two actions: a demo first, since regulated buyers evaluate before they build, then the console. */
export function Actions({ place }: { /** Where the buttons sit, for analytics. */ place: string }) {
  return (
    <div className="btn-row">
      <a
        className="btn btn--primary"
        href={foundersCall}
        data-track="cta_clicked"
        data-track-label={`${place}_founders`}
      >
        Book a demo
        <Arrow />
      </a>
      <Link
        className="btn btn--secondary"
        href="/dashboard"
        data-track="cta_clicked"
        data-track-label={`${place}_start`}
      >
        Start building
      </Link>
    </div>
  );
}

/** Both statuses share a destination, and each icon stays beside the text that explains it. */
function TrustBadge() {
  return (
    <a className={styles.trustLine} href={TRUST_CENTER_URL}>
      <span className={styles.trustClaim}>
        <ShieldCheck aria-hidden="true" />
        <span>{HIPAA_LABEL}</span>
      </span>{' '}
      <span className={styles.trustClaim}>
        <Clock3 aria-hidden="true" />
        <span>{SOC_2_LABEL}</span>
      </span>
    </a>
  );
}

/** An editorial story and luminous product stage share one opening composition. */
export function Hero() {
  // On a phone the recording's poster is the largest thing in the first screen; without the hint it queues behind scripts.
  preload(HERO_POSTER, { as: 'image', fetchPriority: 'high' });
  return (
    <section className={`hero ${styles.hero}`} id="hero" aria-labelledby="hero-h">
      <div className={`wrap ${styles.composition}`}>
        <div className={styles.content}>
          <Reveal preset="intro">
            <p className={styles.eyebrow}>For healthtech and RCM technology teams</p>
            <h1 id="hero-h" className={styles.title}>
              <span>Oya completes one payer portal case.</span>{' '}
              <span className={styles.accent}>You keep the steps as code.</span>
            </h1>
          </Reveal>
          <Reveal preset="intro" order={1} className={styles.copy}>
            <p className={styles.lead}>
              Start with a prior authorization, eligibility check or claim-status lookup, and Oya saves the successful
              steps as a playbook you can replay with new inputs.
            </p>
            <Actions place="hero" />
            <TrustBadge />
          </Reveal>
        </div>
        <Reveal preset="artwork" order={1} className={styles.media}>
          <RecordedDemo />
        </Reveal>
      </div>
    </section>
  );
}
